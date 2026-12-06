export const LIVE_ROOM_LIBRARY_KEY = "overpitted.live.library";
export const MAX_FAVORITE_ROOMS = 40;

export type RoomPlatform = "bilibili" | "qie" | "direct" | "other";
export type RoomLiveState = "live" | "offline" | "unknown";
export type FavoriteRoom = { url: string; name: string; addedAt: number };
export type LiveRoomMetadata = {
  platform: RoomPlatform;
  roomId: string;
  url: string;
  title: string;
  anchor: string;
  live: RoomLiveState;
  qualities: { id: string; label: string; available: boolean }[];
  checkedAt: number;
  note?: string;
};
export type RoomLibrary = { version: 1; autoDetect: boolean; rooms: FavoriteRoom[] };
type LibraryStorage = Pick<Storage, "getItem" | "setItem">;

/** Room-page tracking parameters do not identify a different room; signed media URLs do. */
export function normalizeRoomUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw || raw.length > 4096) return null;
  try {
    const url = new URL(/^\d{2,}$/.test(raw) ? `https://live.bilibili.com/${raw}` : raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const room = /^\/(\d+)\/?$/.exec(url.pathname)?.[1];
    if (room && ["live.bilibili.com", "m.live.bilibili.com"].includes(url.hostname)) return `https://live.bilibili.com/${room}`;
    if (room && ["qie.tv", "www.qie.tv", "m.qie.tv"].includes(url.hostname)) return `https://www.qie.tv/${room}`;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

export function roomPlatform(url: string): RoomPlatform {
  const parsed = new URL(url);
  if (["live.bilibili.com", "m.live.bilibili.com"].includes(parsed.hostname)) return "bilibili";
  if (["qie.tv", "www.qie.tv", "m.qie.tv"].includes(parsed.hostname)) return "qie";
  return /\.(m3u8?|flv|mp4|webm|ogv)$/i.test(parsed.pathname) ? "direct" : "other";
}

export function defaultRoomName(url: string): string {
  const parsed = new URL(url);
  const platform = roomPlatform(url);
  const roomId = /^\/(\d+)\/?$/.exec(parsed.pathname)?.[1];
  if (platform === "bilibili" && roomId) return `B站 ${roomId}`;
  if (platform === "qie" && roomId) return `企鹅 ${roomId}`;
  return parsed.hostname;
}

export function readRoomLibrary(storage?: LibraryStorage): RoomLibrary {
  const defaults: RoomLibrary = { version: 1, autoDetect: true, rooms: [] };
  try {
    const parsed: unknown = JSON.parse((storage ?? localStorage).getItem(LIVE_ROOM_LIBRARY_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object") return defaults;
    const saved = parsed as Partial<RoomLibrary>;
    if (saved.version !== 1) return defaults;
    const rooms: FavoriteRoom[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(saved.rooms) ? saved.rooms : []) {
      if (!raw || typeof raw !== "object") continue;
      const url = normalizeRoomUrl(raw.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      rooms.push({ url, name: typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "", addedAt: typeof raw.addedAt === "number" && Number.isFinite(raw.addedAt) ? raw.addedAt : 0 });
      if (rooms.length === MAX_FAVORITE_ROOMS) break;
    }
    return { version: 1, autoDetect: typeof saved.autoDetect === "boolean" ? saved.autoDetect : true, rooms };
  } catch { return defaults; }
}

export function writeRoomLibrary(library: RoomLibrary, storage?: LibraryStorage): boolean {
  try {
    (storage ?? localStorage).setItem(LIVE_ROOM_LIBRARY_KEY, JSON.stringify(library));
    return true;
  } catch { return false; }
}

export function addFavoriteRoom(library: RoomLibrary, input: { url: string; name?: string }): { library: RoomLibrary; room?: FavoriteRoom; error?: string; added?: boolean } {
  const url = normalizeRoomUrl(input.url);
  if (!url) return { library, error: "请输入直播间 HTTP/HTTPS 链接或 B站房间号" };
  const existing = library.rooms.find(room => room.url === url);
  if (existing) return { library, room: existing, added: false };
  if (library.rooms.length >= MAX_FAVORITE_ROOMS) return { library, error: `最多收藏 ${MAX_FAVORITE_ROOMS} 个直播间` };
  const room = { url, name: (input.name ?? "").trim().slice(0, 80), addedAt: Date.now() };
  return { library: { ...library, rooms: [...library.rooms, room] }, room, added: true };
}

export function unknownRoom(room: FavoriteRoom, note = "暂时无法确认开播状态"): LiveRoomMetadata {
  return { platform: roomPlatform(room.url), roomId: "", url: room.url, title: "", anchor: "", live: "unknown", qualities: [], checkedAt: Date.now(), note };
}

/** Treat provider errors and malformed responses as unknown, never as an offline room. */
export function parseRoomMetadata(value: unknown, room: FavoriteRoom): LiveRoomMetadata {
  if (!value || typeof value !== "object") return unknownRoom(room, "未能读取直播间信息");
  const data = value as Record<string, unknown>;
  const string = (key: string) => typeof data[key] === "string" ? (data[key] as string).slice(0, 300) : "";
  const checkedAt = typeof data.checkedAt === "number" ? data.checkedAt : typeof data.checkedAt === "string" ? Date.parse(data.checkedAt) : NaN;
  const platform = ["bilibili", "qie", "direct", "other"].includes(string("platform")) ? data.platform as RoomPlatform : roomPlatform(room.url);
  const live = data.live === "live" || data.live === "offline" ? data.live : "unknown";
  const qualities = Array.isArray(data.qualities) ? data.qualities.flatMap((quality: unknown) => {
    if (!quality || typeof quality !== "object") return [];
    const q = quality as Record<string, unknown>;
    return (typeof q.id === "string" || typeof q.id === "number") && typeof q.label === "string"
      ? [{ id: String(q.id), label: q.label.slice(0, 80), available: q.available === true }] : [];
  }).slice(0, 30) : [];
  return { platform, roomId: string("roomId"), url: room.url, title: string("title"), anchor: string("anchor"), live, qualities,
    checkedAt: Number.isFinite(checkedAt) ? checkedAt : Date.now(), ...(string("note") ? { note: string("note") } : {}) };
}

/** Two requests at a time, with identity checks for responses arriving after cancellation. */
export class LiveRoomProbeQueue {
  private waiting = new Map<string, FavoriteRoom>();
  private active = new Map<string, AbortController>();
  private disposed = false;
  constructor(
    private readonly request: (room: FavoriteRoom, signal: AbortSignal) => Promise<LiveRoomMetadata>,
    private readonly onResult: (room: FavoriteRoom, result: LiveRoomMetadata) => void,
    private readonly onPending: (url: string, pending: boolean) => void = () => {},
  ) {}
  enqueue(rooms: FavoriteRoom[]): void {
    if (this.disposed) return;
    for (const room of rooms) if (!this.active.has(room.url)) this.waiting.set(room.url, room);
    this.pump();
  }
  remove(url: string): void {
    this.waiting.delete(url);
    const request = this.active.get(url);
    if (request) {
      request.abort(); this.active.delete(url); this.onPending(url, false);
    }
    this.pump();
  }
  cancel(): void {
    this.waiting.clear();
    for (const [url, request] of this.active) { request.abort(); this.onPending(url, false); }
    this.active.clear();
  }
  dispose(): void { this.disposed = true; this.cancel(); }
  private pump(): void {
    if (this.disposed) return;
    while (this.active.size < 2 && this.waiting.size) {
      const [url, room] = this.waiting.entries().next().value!;
      this.waiting.delete(url);
      const controller = new AbortController();
      this.active.set(url, controller); this.onPending(url, true);
      void this.run(room, controller);
    }
  }
  private async run(room: FavoriteRoom, controller: AbortController): Promise<void> {
    try {
      let result: LiveRoomMetadata;
      try { result = await this.request(room, controller.signal); }
      catch { result = unknownRoom(room, "检测失败，稍后重试"); }
      if (!controller.signal.aborted && this.active.get(room.url) === controller) this.onResult(room, result);
    } finally {
      if (this.active.get(room.url) === controller) {
        this.active.delete(room.url); this.onPending(room.url, false); this.pump();
      }
    }
  }
}
