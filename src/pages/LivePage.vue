<script setup lang="ts">
// 直播：两路同步播放器（主画面 + 数据流），对应 f1-live-streaming 的双画面思路。
// 延迟用「把当前播放点往回调」实现：每 800ms 检查一次直播边缘，落后目标就 seek 回去。
import Hls from "hls.js";
import mpegts from "mpegts.js";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import LiveSourcePicker from "./LiveSourcePicker.vue";
import LiveRoomLibrary from "./LiveRoomLibrary.vue";
import LiveChatPanel from './LiveChatPanel.vue';
import { platformRoom } from '../lib/live-platforms.js';
import LiveDanmaku from "./LiveDanmaku.vue";
import LiveCircuit from './LiveCircuit.vue';
import type { DanmakuMessage } from "../lib/live-danmaku-timeline";
import type { LiveSource } from "./LiveSourcePicker.vue";
import { parseChannelPlaylist, type LiveChannel } from "../lib/live-playlist";

type Side = "a" | "b";
type Layout = "split" | "solo-a" | "solo-b";
type Status = "idle" | "connecting" | "choosing" | "playing" | "paused" | "error";

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "solo-a", label: "主画面" },
  { id: "split", label: "双路" },
  { id: "solo-b", label: "副画面" },
];

const STATUS_TEXT: Record<Status, string> = {
  idle: "未连接",
  connecting: "连接中",
  choosing: "选择频道",
  playing: "直播中",
  paused: "已暂停",
  error: "断开",
};

const STORE_KEY = "overpitted.live";
const SIDES: Side[] = ["a", "b"];
const SIDE_LABELS = { a: "主画面", b: "副画面" };

const layout = ref<Layout>("solo-a");
const ratio = ref(62);
const stageEl = ref<HTMLElement>();
const screensEl = ref<HTMLElement>();
const syncOpen = ref(false);
const syncActive = ref(false);
const isFullscreen = ref(false);
const chatOpen = ref(false);
const chatPanel = ref<InstanceType<typeof LiveChatPanel>>();
const controlSide = ref<Side>('a');
const miniMode = ref(false);
const overlayMode = computed(() => isFullscreen.value || miniMode.value);
const fullscreenControlsVisible = ref(true);
const fullscreenUiHidden = computed(() => overlayMode.value && !fullscreenControlsVisible.value);
const videoA = ref<HTMLVideoElement>();
const videoB = ref<HTMLVideoElement>();
const libraryOpen = ref(false);
const roomLibrary = ref<InstanceType<typeof LiveRoomLibrary>>();
const favoriteCount = ref(0);
const studioNotice = ref('');
const danmakuOpen = ref(false);
const danmakuConnection = ref(0);
const danmakuEnabled = ref(false);
const danmakuSource = ref<Side>('a');
const danmakuOffset = ref(0);
const DANMAKU_CONTROLS = [
  { key: 'area', label: '显示区域', min: 25, max: 100, step: 25, fallback: 50 },
  { key: 'fontSize', label: '字体大小', min: 14, max: 40, step: 1, fallback: 24 },
  { key: 'speed', label: '速度', min: 0.5, max: 2, step: 0.25, fallback: 1 },
  { key: 'opacity', label: '不透明度', min: 10, max: 100, step: 10, fallback: 100 },
] as const;
type DanmakuControl = typeof DANMAKU_CONTROLS[number];
const danmakuAppearance = reactive({ area: 50, fontSize: 24, speed: 1, opacity: 100 });
function normalizeDanmakuValue(control: DanmakuControl, value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return control.fallback;
  return Math.round(Math.min(control.max, Math.max(control.min, value)) / control.step) * control.step;
}
function setDanmakuValue(control: DanmakuControl, event: Event) {
  danmakuAppearance[control.key] = normalizeDanmakuValue(control, Number((event.target as HTMLInputElement).value));
}
function danmakuValueLabel(key: DanmakuControl['key']) {
  const value = danmakuAppearance[key];
  if (key === 'area') return value === 100 ? '全屏' : `顶部 ${value}%`;
  if (key === 'fontSize') return `${value} px`;
  if (key === 'speed') return `${value}×`;
  return `${value}%`;
}
function resetDanmakuAppearance() {
  for (const control of DANMAKU_CONTROLS) danmakuAppearance[control.key] = control.fallback;
}
const danmakuState = ref('弹幕已关闭');
const danmakuTime = ref(Date.now());
const recentComments = ref<DanmakuMessage[]>([]);
const qualityOptions = reactive<Record<Side, { id: string; label: string; available?: boolean }[]>>({ a: [], b: [] });
const selectedQuality = reactive({ a: 'auto', b: 'auto' });
const roomNames = reactive({ a: '', b: '' });
const mediaWaiting = reactive({ a: false, b: false });
const danmakuPaused = computed(() => sides[danmakuSource.value].status !== 'playing' || mediaWaiting[danmakuSource.value]);

const sides = reactive({
  a: { url: "https://www.qie.tv/10193696", delay: 0, volume: 100, status: "idle" as Status, note: "" },
  b: { url: "https://live.bilibili.com/23954427", delay: 0, volume: 100, status: "idle" as Status, note: "" },
});
const dataKind = ref<"stream" | "web">("stream");
const roomFor = (side: Side) => side === 'b' && dataKind.value === 'web' ? null : platformRoom(sides[side].url);
const chatRoom = computed(() => roomFor(danmakuSource.value));
const canFloat = computed(() => !!chatRoom.value && (!chatRoom.value.native || chatRoom.value.id === 'douyu'));
const quickChat = computed(() => isFullscreen.value && !chatOpen.value && !!chatRoom.value && !chatRoom.value.native);
const chatSources = computed(() => SIDES.map(side => {
  const room = roomFor(side);
  const format = room && ['bilibili', 'douyu', 'tencent', 'kuaishou'].includes(room.id) ? 'ico' : 'png';
  const icon = room ? `/live/platforms/${room.id}.${format}` : '';
  const number = room && (!room.native || room.id === 'huya' || room.id === 'douyu') ? new URL(room.url).pathname.slice(1) : '';
  const isDefault = (room?.id === 'qie' && number === '10193696') || (room?.id === 'bilibili' && number === '23954427');
  const name = roomNames[side] || (isDefault ? '胡闹P房' : room?.name || SIDE_LABELS[side]);
  return { side, url: room?.url || '', platform: room?.name, icon, name, number, label: number ? `${name} · ${number}` : name };
}));
const panels = { libraryOpen, danmakuOpen, syncOpen, chatOpen };
function togglePanel(key?: keyof typeof panels) {
  const open = key && !panels[key].value;
  for (const panel of Object.values(panels)) panel.value = false;
  if (key && open) panels[key].value = true;
  if (overlayMode.value) { revealFullscreenControls(); scheduleControlsHide(); }
}
function focusChat() {
  togglePanel();
  if (!quickChat.value) chatOpen.value = true;
  void nextTick(() => chatPanel.value?.focusEditor());
}
const audibleVolumes = reactive({ a: 100, b: 100 });
const bounded = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
// 在创建播放器和注册持久化监听之前恢复，0% 也必须原样保留。
try {
  const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null");
  if (saved && [2, 3, 4].includes(saved.version)) {
    if (typeof saved.a === "string" && saved.a) sides.a.url = saved.a;
    if (typeof saved.b === "string" && saved.b) sides.b.url = saved.b;
    if (saved.bKind === "web" && !platformRoom(sides.b.url)) dataKind.value = "web";
    for (const side of SIDES) {
      sides[side].volume = bounded(saved.volumes?.[side], 100, 0, 100);
      audibleVolumes[side] = bounded(saved.audibleVolumes?.[side], sides[side].volume || 100, 1, 100);
    }
    if (LAYOUTS.some(l => l.id === saved.layout)) layout.value = saved.layout;
    ratio.value = bounded(saved.ratio, 62, 18, 82);
    danmakuEnabled.value = saved.danmaku?.enabled === true;
    danmakuSource.value = saved.danmaku?.source === 'b' ? 'b' : 'a';
    danmakuOffset.value = bounded(saved.danmaku?.offset, 0, -30, 60);
    for (const control of DANMAKU_CONTROLS) danmakuAppearance[control.key] = normalizeDanmakuValue(control, saved.danmaku?.[control.key]);
    for (const side of SIDES) if (typeof saved.quality?.[side] === 'string') selectedQuality[side] = saved.quality[side];
  }
} catch { /* 损坏或不可用的本地存储不影响播放。 */ }
const webUrl = ref("");
controlSide.value = layout.value === 'solo-b' ? 'b' : 'a';
const webKey = ref(0);
const generation = { a: 0, b: 0 };
const pending: Record<Side, AbortController | null> = { a: null, b: null };
const channels = reactive<Record<Side, LiveChannel[]>>({ a: [], b: [] });
const selectedChannels = reactive({ a: "", b: "" });
const playlistReferers = { a: "", b: "" };
function selectSource(side: Side, source: LiveSource) {
  teardown(side);
  channels[side] = [];
  selectedChannels[side] = "";
  playlistReferers[side] = "";
  sides[side].url = source.url;
  roomNames[side] = source.name;
  qualityOptions[side] = [];
  selectedQuality[side] = 'auto';
  if (side === "b") dataKind.value = platformRoom(source.url) ? 'stream' : source.kind;
}
function switchSource(side: Side, source: LiveSource) {
  controlSide.value = side;
  selectSource(side, source);
  if (roomFor(side)) danmakuSource.value = side;
  if (soloSide.value && soloSide.value !== side) layout.value = side === 'a' ? 'solo-a' : 'solo-b';
  void attach(side);
}
function selectFavorite(source: { side: Side; url: string; name: string }) {
  libraryOpen.value = false;
  switchSource(source.side, { name: source.name, url: source.url, kind: 'stream' });
}
function favoriteRoom(side: Side) {
  roomLibrary.value?.addRoom({ url: sides[side].url, name: roomNames[side] || undefined });
  if (!libraryOpen.value) togglePanel('libraryOpen');
}
function recordComments(messages: DanmakuMessage[]) {
  if (!messages.length) { recentComments.value = []; return; }
  recentComments.value = [...new Map([...recentComments.value, ...messages].map(message => [message.id, message])).values()].slice(-200);
}
function openDataPage() {
  teardown("b");
  try {
    const url = new URL(sides.b.url);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    webUrl.value = url.href;
    webKey.value++;
  } catch {
    sides.b.status = "error";
    sides.b.note = "请输入 http 或 https 网页链接";
  }
}

const hasStreamProxy = typeof location !== "undefined" &&
  (location.protocol.startsWith("http") || location.protocol === "ovp:");
/** 桌面版 ovp:// 与 dev / preview 共用本地直播代理，保留来源页 Referer。 */
const proxied = (u: string, ref = "") =>
  hasStreamProxy ? `/f1/hls?url=${encodeURIComponent(u)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}` : u;

let hlsA: Hls | null = null;
let hlsB: Hls | null = null;
let flvA: mpegts.Player | null = null;
let flvB: mpegts.Player | null = null;
let ticker = 0;

const videoOf = (s: Side) => (s === "a" ? videoA.value : videoB.value);
const hlsOf = (s: Side) => (s === "a" ? hlsA : hlsB);
const flvOf = (s: Side) => (s === "a" ? flvA : flvB);
const setFlv = (s: Side, v: mpegts.Player | null) => {
  if (s === "a") flvA = v;
  else flvB = v;
};
const setHls = (s: Side, v: Hls | null) => {
  if (s === "a") hlsA = v;
  else hlsB = v;
};

function teardown(side: Side) {
  generation[side]++;
  pending[side]?.abort();
  pending[side] = null;
  if (side === "b") webUrl.value = "";
  const hls = hlsOf(side);
  if (hls) {
    hls.destroy();
    setHls(side, null);
  }
  const flv = flvOf(side);
  if (flv) {
    try {
      flv.pause();
      flv.unload();
      flv.detachMediaElement();
      flv.destroy();
    } catch {
      /* ignore */
    }
    setFlv(side, null);
  }
  const v = videoOf(side);
  if (v) {
    v.removeAttribute("src");
    v.load();
  }
  sides[side].status = "idle";
  sides[side].note = "";
}

const isFlv = (u: string) => /\.flv(\?|$)/i.test(u);

/** 先自己把地址拉一次，把「不是 m3u8 / 需要登录 / 代理报错」这类原因说清楚。 */
async function checkStream(url: string, referer: string, signal: AbortSignal): Promise<{ error?: string; channels?: LiveChannel[] }> {
  if (!/^https?:\/\//i.test(url)) {
    return { error: "请输入 m3u / m3u8 / flv，或 B 站、企鹅、央视的直播间链接。" };
  }
  // flv 直接交给 mpegts.js：企鹅这类地址常常只能用一次，先探一下反而会让播放拿到 403。
  if (isFlv(url) || /\.(mp4|webm|ogv)(\?|$)/i.test(url)) return {};
  try {
    const res = await fetch(proxied(url, referer), { cache: "no-store", signal });
    const text = await res.text();
    if (!res.ok) {
      try {
        const body = JSON.parse(text) as { error?: string };
        return { error: body.error ?? `HTTP ${res.status}` };
      } catch {
        return { error: `HTTP ${res.status}` };
      }
    }
    const entries = parseChannelPlaylist(text, url);
    if (entries !== null) return entries.length ? { channels: entries } : { error: "播放列表中没有可播放的 HTTP/HTTPS 频道" };
    if (/^#EXTM3U/m.test(text.trim())) return {};
    if (/<html|<!doctype/i.test(text)) return { error: "返回的是网页而不是播放列表：这个地址可能要先登录，或页面上没有直出的流。" };
    return { error: `返回内容不是播放列表（${res.headers.get("content-type") || "未知类型"}）` };
  } catch (e) {
    return { error: `拉取失败：${String((e as Error)?.message ?? e)}` };
  }
}

/** 把网页地址解析成 m3u8/flv：B 站房间号、直播间链接、普通页面都交给服务端。 */
async function resolveUrl(raw: string, fresh: boolean, signal: AbortSignal, side: Side): Promise<{ url: string; referer: string }> {
  const direct = /\.m3u8?(\?|$)/i.test(raw) || /\.(mp4|webm|ogv|flv)(\?|$)/i.test(raw);
  if (direct) return { url: raw, referer: "" };
  if (!/^https?:\/\//i.test(raw) && !/^\d{2,}$/.test(raw)) return { url: raw, referer: "" };
  const platformQuality = selectedQuality[side].startsWith('hls:') ? 'auto' : selectedQuality[side];
  const res = await fetch(`/f1/resolve?url=${encodeURIComponent(raw)}&quality=${encodeURIComponent(platformQuality)}${fresh ? "&fresh=1" : ""}`, { signal });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; referer?: string; qualities?: {id:string;label:string;available?:boolean}[]; currentQuality?: string; room?: { title?: string; anchor?: string } };
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (body.qualities) qualityOptions[side] = body.qualities.filter(q => q.id !== 'auto');
  if (body.room) roomNames[side] = body.room.title || body.room.anchor || roomNames[side];
  if (!res.ok || !body.url) throw new Error(body.error ?? `解析失败（HTTP ${res.status}）`);
  return { url: body.url, referer: body.referer ?? "" };
}

async function attach(side: Side, opts: { fresh?: boolean; retried?: boolean; keepPaused?: boolean } = {}) {
  if (side === "b" && dataKind.value === "web") {
    openDataPage();
    return;
  }
  const raw = selectedChannels[side] || sides[side].url.trim();
  const v = videoOf(side);
  if (!v) return;
  teardown(side);
  const current = generation[side];
  const controller = new AbortController();
  pending[side] = controller;
  const stale = () => generation[side] !== current;
  if (!raw) {
    sides[side].note = "先填一个地址";
    return;
  }
  sides[side].status = "connecting";
  sides[side].note = "正在解析地址…";

  let url = raw;
  let referer = "";
  try {
    const resolved = await resolveUrl(raw, !!opts.fresh, controller.signal, side);
    if (stale()) return;
    url = resolved.url;
    referer = resolved.referer || (selectedChannels[side] ? playlistReferers[side] : "");
  } catch (e) {
    if (stale()) return;
    sides[side].status = "error";
    sides[side].note = String((e as Error)?.message ?? e);
    return;
  }

  sides[side].note = "正在检查播放列表…";
  const checked = await checkStream(url, referer, controller.signal);
  if (stale()) return;
  if (checked.error) {
    sides[side].status = "error";
    sides[side].note = checked.error;
    return;
  }
  if (checked.channels) {
    channels[side] = checked.channels;
    selectedChannels[side] = "";
    playlistReferers[side] = referer;
    sides[side].status = "choosing";
    sides[side].note = `已读取 ${checked.channels.length} 个频道，请在下方选择频道`;
    return;
  }
  sides[side].note = "";

  const src = proxied(url, referer);
  const play = () => {
    v.volume = sides[side].volume / 100;
    v.muted = sides[side].volume === 0;
    if (opts.keepPaused) { sides[side].status = 'paused'; return; }
    void v.play().then(
      () => { if (!stale()) sides[side].status = "playing"; },
      () => { if (!stale()) sides[side].status = "paused"; },
    );
  };
  if (/\.(mp4|webm|ogv)(\?|$)/i.test(url)) {
    v.src = src;
    play();
    return;
  }

  // HTTP-FLV（企鹅、B 站部分房间）用 mpegts.js，它自己会追直播边缘。
  if (isFlv(url)) {
    if (!mpegts.isSupported()) {
      sides[side].status = "error";
      sides[side].note = "这个浏览器不支持 FLV 播放";
      return;
    }
    const player = mpegts.createPlayer({ type: "flv", isLive: true, url: src });
    setFlv(side, player);
    player.on(mpegts.Events.ERROR, (type: string, detail: string) => {
      if (stale()) return;
      // 企鹅/央视频的地址十几分钟就过期，失败一次就清缓存重新截流。
      if (!opts.retried) {
        sides[side].note = "地址可能过期，重新解析…";
        void attach(side, { fresh: true, retried: true });
        return;
      }
      sides[side].status = "error";
      sides[side].note = `${type}: ${detail}`;
    });
    player.attachMediaElement(v);
    player.load();
    play();
    return;
  }

  if (!Hls.isSupported()) {
    v.src = src;
    play();
    return;
  }

  const hls = new Hls({ lowLatencyMode: true, backBufferLength: 30, maxBufferLength: 30 });
  setHls(side, hls);
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    if (stale()) return;
    if (hls.levels.length > 1) {
      qualityOptions[side] = hls.levels.map((level, index) => ({ id: `hls:${index}`, label: level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps`, available: true }));
      const chosen = selectedQuality[side].startsWith('hls:') ? Number(selectedQuality[side].slice(4)) : -1;
      if (chosen >= 0 && chosen < hls.levels.length) hls.currentLevel = chosen;
      else if (selectedQuality[side].startsWith('hls:')) selectedQuality[side] = 'auto';
    } else if (qualityOptions[side].some(q => q.id.startsWith('hls:'))) {
      qualityOptions[side] = [];
      if (selectedQuality[side].startsWith('hls:')) selectedQuality[side] = 'auto';
    }
    play();
  });
  hls.on(Hls.Events.ERROR, (_evt, data) => {
    if (stale()) return;
    if (!data.fatal) return;
    if (!opts.retried) {
      sides[side].note = "播放列表可能过期，重新解析…";
      void attach(side, { fresh: true, retried: true });
      return;
    }
    sides[side].status = "error";
    sides[side].note = data.details === "manifestParsingError" ? "播放列表解析失败：地址不是 m3u8 或内容被改写" : (data.details ?? "无法加载这个流");
  });
  hls.loadSource(src);
  hls.attachMedia(v);
}

/** 把播放点钉在「直播边缘 - 延迟」上（只对 HLS 生效，FLV 由 mpegts.js 自己追）。 */
function tick() {
  const commentSide = danmakuSource.value;
  const commentVideo = videoOf(commentSide);
  if (commentVideo && !danmakuPaused.value) {
    const hls = hlsOf(commentSide);
    let latency = hls?.latency ?? 0;
    if (!Number.isFinite(latency) || latency <= 0) {
      latency = commentVideo.buffered.length ? Math.max(0, commentVideo.buffered.end(commentVideo.buffered.length - 1) - commentVideo.currentTime) : 0;
    }
    const playingDate = hls?.playingDate;
    danmakuTime.value = (playingDate && Number.isFinite(playingDate.getTime()) ? playingDate.getTime() : Date.now() - latency * 1000) - danmakuOffset.value * 1000;
  }
  if (!syncActive.value) return;
  for (const side of ["a", "b"] as Side[]) {
    const v = videoOf(side);
    const hls = hlsOf(side);
    if (!v || !hls || v.paused) continue;
    const live = hls.liveSyncPosition ?? (Number.isFinite(v.duration) ? v.duration - 2 : NaN);
    if (!Number.isFinite(live) || live <= 0) continue;
    const target = Math.max(0, live - sides[side].delay);
    if (Math.abs(v.currentTime - target) > 1.5) v.currentTime = target;
  }
}

function setVolume(side: Side, volume: number) {
  const value = bounded(volume, sides[side].volume, 0, 100);
  if (value > 0) audibleVolumes[side] = value;
  sides[side].volume = value;
  const v = videoOf(side);
  if (!v) return;
  v.volume = value / 100;
  v.muted = value === 0;
}
const onVolume = (side: Side, e: Event) => setVolume(side, Number((e.target as HTMLInputElement).value));
const toggleMute = (side: Side) => setVolume(side, sides[side].volume === 0 ? audibleVolumes[side] : 0);

const nudge = (side: Side, by: number) => {
  sides[side].delay = Math.min(30, Math.max(0, Math.round((sides[side].delay + by) * 10) / 10));
};
const resetDelays = () => {
  sides.a.delay = 0;
  sides.b.delay = 0;
};

const netDiff = computed(() => Math.round((sides.b.delay - sides.a.delay) * 10) / 10);
const fillPct = (v: number) => `${Math.min(100, (v / 30) * 100)}%`;

const persist = () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      version: 4, a: sides.a.url, b: sides.b.url, bKind: dataKind.value,
      volumes: { a: sides.a.volume, b: sides.b.volume },
      audibleVolumes: { ...audibleVolumes }, layout: layout.value, ratio: ratio.value,
      quality: { ...selectedQuality },
      danmaku: { enabled: danmakuEnabled.value, source: danmakuSource.value, offset: danmakuOffset.value, ...danmakuAppearance },
    }));
  } catch {
    /* ignore */
  }
};
watch(() => [sides.a.url, sides.b.url, dataKind.value, sides.a.volume, sides.b.volume,
  audibleVolumes.a, audibleVolumes.b, layout.value, ratio.value,
  selectedQuality.a, selectedQuality.b, danmakuEnabled.value, danmakuSource.value, danmakuOffset.value,
  danmakuAppearance.area, danmakuAppearance.fontSize, danmakuAppearance.speed, danmakuAppearance.opacity], persist, { flush: "sync" });
watch(() => chatRoom.value?.url, () => { recentComments.value = []; }, { flush: 'sync' });
watch(layout, mode => {
  if (mode === 'split') return;
  const side = mode === 'solo-a' ? 'a' : 'b';
  controlSide.value = side;
  if (roomFor(side)) danmakuSource.value = side;
});
function changeQuality(side: Side, event: Event) {
  const quality = (event.target as HTMLSelectElement).value;
  selectedQuality[side] = quality;
  const hls = hlsOf(side);
  if (hls && (quality.startsWith('hls:') || (quality === 'auto' && qualityOptions[side].some(q => q.id.startsWith('hls:'))))) {
    hls.currentLevel = quality === 'auto' ? -1 : Number(quality.slice(4));
  } else if (['playing', 'paused', 'connecting', 'error'].includes(sides[side].status)) void attach(side, { fresh: true, keepPaused: sides[side].status === 'paused' });
}
async function toggleMini() {
  studioNotice.value = '';
  togglePanel();
  try {
    if (window.ovp?.miniPlayer) {
      if (document.fullscreenElement) await document.exitFullscreen();
      miniMode.value = await window.ovp.miniPlayer.set(!miniMode.value);
      revealFullscreenControls(); pointerOverControls = false; scheduleControlsHide();
    } else {
      const video = videoOf(soloSide.value || 'a');
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (video && video.readyState >= 2 && document.pictureInPictureEnabled) await video.requestPictureInPicture();
      else studioNotice.value = '请先播放视频；当前浏览器需支持画中画';
    }
  } catch { studioNotice.value = '小窗暂时无法打开，请播放视频后重试'; }
}

const playBoth = () => {
  syncActive.value = true;
  void attach("a");
  void attach("b");
  persist();
};
const cancelSync = () => {
  syncActive.value = false;
  for (const side of SIDES) {
    if (sides[side].status === "connecting") teardown(side);
  }
};
const reloadSource = (side: Side) => {
  channels[side] = [];
  selectedChannels[side] = "";
  playlistReferers[side] = "";
  void attach(side, { fresh: true });
};
const selectChannel = (side: Side, event: Event) => {
  qualityOptions[side] = [];
  selectedQuality[side] = 'auto';
  selectedChannels[side] = (event.target as HTMLSelectElement).value;
  void attach(side);
};

// 示例源接口（/f1/demo）保留给调试用，界面上不再放按钮。
/** 只暂停/继续指定的一路，按钮状态跟随该路的媒体事件。 */
const togglePause = (side: Side) => {
  const v = videoOf(side);
  if (!v || !["playing", "paused"].includes(sides[side].status)) return;
  const current = generation[side];
  if (v.paused) void v.play().catch(() => { if (generation[side] === current) sides[side].status = "paused"; });
  else v.pause();
};
const playbackLabel = (side: Side) => sides[side].status === "playing" ? "暂停" : sides[side].status === "paused" ? "继续" : sides[side].status === "connecting" ? "取消" : sides[side].status === "choosing" ? "选频道" : "播放";
const togglePlayback = (side: Side) => {
  if (sides[side].status === "connecting") teardown(side);
  else if (["playing", "paused"].includes(sides[side].status)) togglePause(side);
  else void attach(side);
};
// 输入弹幕、选表情和登录期间，保留全屏控件。
let controlsTimer: number | undefined;
let pointerOverControls = false;
let controlPointerHeld = false;
let keyboardControls = false;
const clearControlsTimer = () => {
  window.clearTimeout(controlsTimer);
  controlsTimer = undefined;
};
const keyboardFocusInControls = () => keyboardControls &&
  stageEl.value?.contains(document.activeElement) &&
  !!document.activeElement?.closest(".toolbar, .control-dock");
function scheduleControlsHide() {
  if (!overlayMode.value || !fullscreenControlsVisible.value || controlsTimer !== undefined ||
    pointerOverControls || controlPointerHeld || keyboardFocusInControls()) return;
  controlsTimer = window.setTimeout(() => {
    controlsTimer = undefined;
    if (!overlayMode.value || pointerOverControls || controlPointerHeld || keyboardFocusInControls()) return;
    if (document.querySelector(".source-dialog[open]") || Object.values(panels).some(p => p.value) ||
      stageEl.value?.querySelector('.chat input:focus, .chat [role="dialog"], .chat .send:focus')) {
      scheduleControlsHide();
      return;
    }
    fullscreenControlsVisible.value = false;
  }, 5000);
}
function revealFullscreenControls() {
  fullscreenControlsVisible.value = true;
  clearControlsTimer();
}
function onFullscreenPointerMove(e: PointerEvent) {
  if (!overlayMode.value) return;
  keyboardControls = false;
  if (e.buttons === 0) controlPointerHeld = false;
  const bounds = stageEl.value!.getBoundingClientRect();
  const target = e.target as Element;
  pointerOverControls = e.clientY <= bounds.top + 48 || e.clientY >= bounds.bottom - 48 ||
    !!target.closest(".toolbar, .control-dock, .fullscreen-edge, .chat");
  revealFullscreenControls();
  if (!pointerOverControls) scheduleControlsHide();
}
function onFullscreenControlEnter() {
  if (!overlayMode.value) return;
  pointerOverControls = true;
  revealFullscreenControls();
}
function onFullscreenControlLeave() {
  pointerOverControls = false;
  scheduleControlsHide();
}
function onFullscreenPointerDown(e: PointerEvent) {
  if (!overlayMode.value) return;
  keyboardControls = false;
  if ((e.target as Element).closest("input[type=range], .divider")) {
    controlPointerHeld = true;
    revealFullscreenControls();
  }
}
function onFullscreenPointerUp(e: PointerEvent) {
  if (!controlPointerHeld) return;
  controlPointerHeld = false;
  // 拖动滑条时浏览器会捕获指针，不能用 pointerup 的 target 判断鼠标位置。
  const underPointer = document.elementFromPoint(e.clientX, e.clientY);
  pointerOverControls = !!underPointer?.closest(".toolbar, .control-dock, .fullscreen-edge");
  scheduleControlsHide();
}
function onFullscreenFocusIn() {
  if (overlayMode.value && keyboardControls) revealFullscreenControls();
}
const onFullscreenChange = () => {
  clearControlsTimer();
  isFullscreen.value = document.fullscreenElement === stageEl.value;
  if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  togglePanel();
  fullscreenControlsVisible.value = true;
  pointerOverControls = false;
  controlPointerHeld = false;
  keyboardControls = false;
  scheduleControlsHide();
};
const toggleStageFull = async () => {
  const el = stageEl.value;
  if (!el) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen();
  } catch {
    /* 浏览器拒绝时忽略 */
  }
};

/** 单路放大：与「只看主 / 只看数据」是同一个状态，按钮和快捷键都改它。 */
const soloSide = computed<Side | "">(() => (layout.value === "solo-a" ? "a" : layout.value === "solo-b" ? "b" : ""));
const primary = computed(() => soloSide.value || 'a');
const showCircuit = computed(() => SIDES.every(side => {
  if (soloSide.value && soloSide.value !== side) return true;
  return sides[side].status === 'idle' && !(side === 'b' && dataKind.value === 'web');
}));
const primaryRoom = computed(() => chatSources.value[primary.value === 'a' ? 0 : 1]);
function playFromScreen(side: Side) {
  controlSide.value = side;
  togglePanel();
  if (side === 'b' && dataKind.value === 'web') openDataPage();
  else if (sides[side].status !== 'choosing') togglePlayback(side);
}
const toggleSolo = (side: Side) => {
  layout.value = soloSide.value === side ? "split" : side === "a" ? "solo-a" : "solo-b";
};
const sideStatus = (side: Side) => {
  if (side === "b" && dataKind.value === "web") return "数据网页";
  return soloSide.value && soloSide.value !== side && sides[side].status === "playing" ? "仅播放声音" : STATUS_TEXT[sides[side].status];
};

// ---- 分隔条拖拽
let dragging = false;
function startDrag(e: PointerEvent) {
  if (e.button !== 0 || !screensEl.value) return;
  dragging = true;
  e.preventDefault();
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onDrag(e: PointerEvent) {
  if (!dragging || !screensEl.value) return;
  const bounds = screensEl.value.getBoundingClientRect();
  const pct = ((e.clientX - bounds.left) / bounds.width) * 100;
  ratio.value = Math.min(82, Math.max(18, Math.round(pct)));
}
function endDrag() {
  dragging = false;
}
function onDividerKey(e: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  ratio.value = e.key === "Home" ? 18 : e.key === "End" ? 82 :
    Math.min(82, Math.max(18, ratio.value + (e.key === "ArrowLeft" ? -2 : 2)));
}

const stageStyle = computed(() => {
  if (soloSide.value) return { gridTemplateColumns: "1fr" };
  return { gridTemplateColumns: `minmax(0, ${ratio.value}fr) 10px minmax(0, ${100 - ratio.value}fr)` };
});

const onKey = (e: KeyboardEvent) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (overlayMode.value && e.key === "Tab") {
    keyboardControls = true;
    const wasHidden = fullscreenUiHidden.value;
    revealFullscreenControls();
    if (wasHidden) {
      e.preventDefault();
      void nextTick(() => {
        const controls = stageEl.value?.querySelectorAll<HTMLElement>(".toolbar button, .control-dock button:not(:disabled), .control-dock select, .control-dock input, .control-dock a");
        if (controls?.length) controls[e.shiftKey ? controls.length - 1 : 0]?.focus();
      });
    }
    return;
  }
  const t = e.target as HTMLElement | null;
  if (e.key === 'Escape' && !t?.closest('dialog') && Object.values(panels).some(p => p.value)) {
    togglePanel();
    return;
  }
  if (e.isComposing || t?.closest("input, textarea, select, dialog, [contenteditable]")) return;
  if (isFullscreen.value && e.key === 'Enter' && !e.repeat && !t?.closest('button')) {
    e.preventDefault();
    focusChat();
    return;
  }
  if (e.code === 'Space' && !e.repeat && !t?.closest('button, [role=separator]')) {
    e.preventDefault();
    playFromScreen(controlSide.value);
    return;
  }
  if (e.key === "Escape") {
    if (miniMode.value) { void toggleMini(); return; }
    if (!isFullscreen.value && soloSide.value) layout.value = "split";
    return;
  }
  if (e.key.toLowerCase() === "f") {
    e.preventDefault();
    // F 放大主画面，Shift+F 放大数据流。
    toggleSolo(e.shiftKey ? "b" : "a");
  }
};

onMounted(async () => {
  // 支持 ?a=<地址>&b=<地址>&play=1 直接开播（分享 / 调试用）。
  const q = new URLSearchParams(location.search);
  if (q.get("a") && q.get('a') !== sides.a.url) selectSource('a', { name: '', url: q.get('a')!, kind: 'stream' });
  if (q.get("b")) {
    const kind = q.get('bKind') === 'web' && !platformRoom(q.get('b')!) ? 'web' : 'stream';
    if (q.get('b') !== sides.b.url || kind !== dataKind.value) selectSource('b', { name: '', url: q.get('b')!, kind });
  }
  await nextTick();
  if (q.get("play") === "1") playBoth();
  ticker = window.setInterval(tick, 800);
  window.addEventListener("keydown", onKey);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  window.addEventListener("pointerup", onFullscreenPointerUp);
  window.addEventListener("pointercancel", onFullscreenPointerUp);
});
onBeforeUnmount(() => {
  if (miniMode.value) void window.ovp?.miniPlayer?.set(false);
  window.clearInterval(ticker);
  window.removeEventListener("keydown", onKey);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  window.removeEventListener("pointerup", onFullscreenPointerUp);
  window.removeEventListener("pointercancel", onFullscreenPointerUp);
  clearControlsTimer();
  teardown("a");
  teardown("b");
});
</script>

<template>
  <Teleport to="body" :disabled="!miniMode">
  <section class="page" :class="{ 'mini-player': miniMode }">
    <header class="head">
      <div class="room-mark">
        <img v-if="primaryRoom.icon" :src="primaryRoom.icon" :alt="primaryRoom.platform" />
        <Icon v-else name="tv" :size="25" />
      </div>
      <div class="room-info">
        <div><h1 :title="primaryRoom.name">{{ primaryRoom.name }}</h1>
          <span class="room-status" :class="sides[primary].status"><i class="lamp" :class="sides[primary].status"></i>{{ sides[primary].status === 'idle' ? '待播放' : sideStatus(primary) }}</span>
        </div>
        <div class="room-detail">
          <span>{{ primaryRoom.platform || (primary === 'b' && dataKind === 'web' ? '数据网页' : '自定义来源') }}</span>
          <span v-if="primaryRoom.number">房间号 {{ primaryRoom.number }}</span>
        </div>
      </div>
      <div id="live-layout-slot"></div>
      <button class="library-toggle" :aria-expanded="libraryOpen" @click="togglePanel('libraryOpen')"><Icon name="star5" :size="16" />我的收藏<span v-if="favoriteCount">{{ favoriteCount }}</span></button>
    </header>
    <p v-if="studioNotice" class="studio-notice" role="status">{{ studioNotice }}</p>
    <div class="workspace">
    <div ref="stageEl" class="stage" :class="{ 'controls-hidden': fullscreenUiHidden, 'overlay-mode': overlayMode }"
      @pointermove="onFullscreenPointerMove" @pointerdown.capture="onFullscreenPointerDown"
      @pointerleave="onFullscreenControlLeave" @focusin="onFullscreenFocusIn" @focusout="scheduleControlsHide">
      <aside v-show="libraryOpen" class="library-rail">
        <button class="close-library" aria-label="关闭收藏" @click="togglePanel()"><Icon name="close" :size="18" /></button>
        <LiveRoomLibrary ref="roomLibrary" :active-urls="{ a: sides.a.url, b: sides.b.url }" @select="selectFavorite" @count="favoriteCount = $event" />
      </aside>
      <div class="viewing-area">
      <div class="player">
      <div class="toolbar" :inert="fullscreenUiHidden" :aria-hidden="fullscreenUiHidden || undefined"
        @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave">
        <Teleport to="#live-layout-slot" :disabled="overlayMode" defer>
        <div class="layouts" role="group" aria-label="画面布局">
          <button
            v-for="l in LAYOUTS" :key="l.id" type="button" class="layout-tab"
            :class="{ on: layout === l.id }" :aria-pressed="layout === l.id" @click="layout = l.id"
          >{{ l.label }}</button>
        </div>
        </Teleport>
        <div class="source-list">
          <div v-for="side in SIDES" :key="side" class="control-head" :data-side="side">
            <b>{{ side === 'a' ? '主' : '副' }}</b>
            <LiveSourcePicker :side="side" :url="sides[side].url" :kind="side === 'a' ? 'stream' : dataKind" @select="switchSource(side, $event)" />
            <button class="favorite-button" :class="{ saved: roomLibrary?.hasRoom(sides[side].url) }" :aria-label="'收藏' + SIDE_LABELS[side] + '直播间'" :title="'收藏' + SIDE_LABELS[side]" @click="favoriteRoom(side)"><Icon name="star5" :size="16" /></button>
          </div>
        </div>
        <div class="sync-actions">
          <button class="sync-toggle" :aria-expanded="syncOpen" aria-label="同步微调" title="同步微调" @click="togglePanel('syncOpen')"><Icon name="clock" :size="17" /><span>同步微调</span></button>
          <button class="sync-play-button" :aria-pressed="syncActive" @click="syncActive ? cancelSync() : playBoth()"><Icon :name="syncActive ? 'close' : 'play'" :size="16" />{{ syncActive ? '取消同步' : '同步播放' }}</button>
        </div>
      </div>
        <section v-if="syncOpen" class="sync-panel" aria-label="同步微调">
        <div class="sync-summary">
          <span>{{ syncActive ? "同步已开启" : "开启同步后可校准两路延迟" }} · 净差 {{ netDiff > 0 ? "+" : "" }}{{ netDiff }}s</span>
          <button type="button" class="ui-btn ghost small" @click="resetDelays">延迟归零</button>
        </div>
        <div class="control-grid">
          <section v-for="side in SIDES" :key="side" class="sync-controls">
            <div v-if="side === 'b' && dataKind === 'web'" class="control-status">数据网页不支持延迟微调</div>
            <template v-else>
              <div class="delay-head">
                <span class="delay">{{ SIDE_LABELS[side] }}延迟 <b>{{ sides[side].delay.toFixed(1) }}s</b></span>
                <div class="fine">
                  <button v-for="by in [-1, -0.1, 0.1, 1]" :key="by" type="button" class="ui-btn ghost small"
                    :aria-label="SIDE_LABELS[side] + '延迟' + (by > 0 ? '增加' : '减少') + Math.abs(by) + '秒'"
                    @click="nudge(side, by)">{{ by > 0 ? "+" : "" }}{{ by }}</button>
                </div>
              </div>
              <input class="ui-range delay-range" type="range" min="0" max="30" step="0.1" :aria-label="SIDE_LABELS[side] + '延迟'"
                :value="sides[side].delay" :style="{ '--fill': fillPct(sides[side].delay) }"
                @input="sides[side].delay = Number(($event.target as HTMLInputElement).value)" />
            </template>
          </section>
        </div>
        </section>
        <section v-if="danmakuOpen" class="danmaku-settings" aria-label="弹幕设置" @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave">
          <div class="danmaku-session">
            <button class="panel-close" aria-label="关闭弹幕设置" @click="togglePanel()"><Icon name="close" :size="16" /></button>
            <label class="danmaku-switch"><input v-model="danmakuEnabled" type="checkbox" />显示弹幕</label>
            <label>跟随<select v-model="danmakuSource" class="ui-input" aria-label="弹幕跟随来源"><option value="a">主画面直播间</option><option value="b">副画面直播间</option></select></label>
            <label>校准延迟<input v-model.number="danmakuOffset" type="number" class="ui-input" aria-label="弹幕校准延迟" min="-30" max="60" step="1" @change="danmakuOffset = bounded(danmakuOffset, 0, -30, 60)" />秒</label>
          </div>
          <div class="danmaku-appearance">
            <label v-for="control in DANMAKU_CONTROLS" :key="control.key" class="danmaku-slider">
              <span>{{ control.label }}<output :aria-label="'弹幕' + control.label + '数值'">{{ danmakuValueLabel(control.key) }}</output></span>
              <input type="range" class="ui-range" :aria-label="'弹幕' + control.label" :aria-valuetext="danmakuValueLabel(control.key)"
                :min="control.min" :max="control.max" :step="control.step" :value="danmakuAppearance[control.key]"
                :style="{ '--fill': ((danmakuAppearance[control.key] - control.min) / (control.max - control.min) * 100) + '%' }"
                @input="setDanmakuValue(control, $event)" />
            </label>
          </div>
          <div class="danmaku-session danmaku-status-row">
            <span class="danmaku-state" role="status">{{ danmakuState }}{{ danmakuEnabled && danmakuPaused ? ' · 等待播放' : '' }}</span>
            <button v-if="danmakuEnabled" type="button" class="ui-btn ghost small" @click="danmakuConnection++"><Icon name="refresh" :size="13" />重连弹幕</button>
            <button type="button" class="ui-btn ghost small danmaku-reset" aria-label="恢复弹幕显示默认设置" @click="resetDanmakuAppearance">恢复默认</button>
          </div>
          <div v-if="recentComments.length" class="comment-log" aria-label="最近弹幕"><p v-for="message in recentComments.slice(-4)" :key="message.id"><b>{{ message.user || '观众' }}</b>{{ message.text }}</p></div>
        </section>
      <div ref="screensEl" class="screens" :style="stageStyle" :class="{ 'on-grid': showCircuit, split: !soloSide }">
        <LiveCircuit v-if="showCircuit" />
        <LiveDanmaku :key="danmakuConnection" :room-url="chatRoom?.url || ''" :enabled="canFloat" :floating="danmakuEnabled"
          :area="danmakuAppearance.area" :font-size="danmakuAppearance.fontSize" :speed="danmakuAppearance.speed" :opacity="danmakuAppearance.opacity"
          :playback-time="danmakuTime" :paused="danmakuPaused" @state="danmakuState = $event" @messages="recordComments" />
        <div v-show="layout !== 'solo-b'" class="pane" data-side="a">
          <div v-if="!soloSide" class="pane-head">
            <span class="pane-title"><i class="lamp" :class="sides.a.status"></i>主画面</span>
            <small>{{ roomFor('a')?.name ?? STATUS_TEXT[sides.a.status] }}</small>
            <button v-if="showCircuit" type="button" class="zoom pane-play" title="播放主画面" aria-label="播放主画面" @click="playFromScreen('a')">
              <Icon name="play" :size="18" />
            </button>
            <button type="button" class="zoom" title="放大主画面" aria-label="放大主画面" @click="toggleSolo('a')">
              <Icon name="expand" :size="16" />
            </button>
          </div>
          <div class="screen" @dblclick.self="toggleStageFull">
            <video ref="videoA" playsinline @dblclick="toggleStageFull" :volume="sides.a.volume / 100" :muted="sides.a.volume === 0"
              @waiting="mediaWaiting.a = true" @playing="sides.a.status = 'playing'; mediaWaiting.a = false" @pause="sides.a.status === 'playing' && (sides.a.status = 'paused')" />
            <div v-if="sides.a.status !== 'playing' && sides.a.status !== 'paused' && (!showCircuit || soloSide)" class="veil">
              <small v-if="sides.a.note">{{ sides.a.note }}</small>
              <button class="center-play" :aria-label="playbackLabel('a') + '主画面'" :disabled="sides.a.status === 'choosing'" @click="playFromScreen('a')">
                <Icon :name="sides.a.status === 'connecting' ? 'close' : sides.a.status === 'error' ? 'refresh' : 'play'" :size="28" />
              </button>
            </div>
          </div>
        </div>

        <div v-if="!soloSide" class="divider" role="separator" tabindex="0" :inert="fullscreenUiHidden" aria-label="调整两路大小"
          aria-orientation="vertical" :aria-valuenow="ratio" :aria-valuemin="18" :aria-valuemax="82"
          :aria-valuetext="'主画面 ' + ratio + '%，副画面 ' + (100 - ratio) + '%'"
          title="拖动调整比例，双击还原；也可用左右方向键"
          @pointerdown="startDrag" @pointermove="onDrag" @pointerup="endDrag"
          @pointercancel="endDrag" @lostpointercapture="endDrag" @dblclick="ratio = 62" @keydown="onDividerKey"
        ><span></span></div>

        <div v-show="layout !== 'solo-a'" class="pane" data-side="b">
          <div v-if="!soloSide" class="pane-head">
            <span class="pane-title"><i class="lamp" :class="sides.b.status"></i>{{ dataKind === "web" ? "数据网页" : "副画面" }}</span>
            <small>{{ roomFor('b')?.name ?? (dataKind === 'web' ? '' : STATUS_TEXT[sides.b.status]) }}</small>
            <button v-if="showCircuit" type="button" class="zoom pane-play" title="播放副画面" aria-label="播放副画面" @click="playFromScreen('b')">
              <Icon name="play" :size="18" />
            </button>
            <button type="button" class="zoom" title="放大副画面" aria-label="放大副画面" @click="toggleSolo('b')">
              <Icon name="expand" :size="16" />
            </button>
          </div>
          <div class="screen" @dblclick.self="toggleStageFull">
            <video v-show="dataKind !== 'web'" ref="videoB" playsinline @dblclick="toggleStageFull" :volume="sides.b.volume / 100" :muted="sides.b.volume === 0"
              @waiting="mediaWaiting.b = true" @playing="sides.b.status = 'playing'; mediaWaiting.b = false" @pause="sides.b.status === 'playing' && (sides.b.status = 'paused')" />
            <iframe v-if="dataKind === 'web' && webUrl" :key="webKey" :src="webUrl" title="实时数据网页"
              sandbox="allow-scripts allow-same-origin allow-forms" allow="fullscreen" />
            <div v-if="dataKind === 'web' ? !webUrl : sides.b.status !== 'playing' && sides.b.status !== 'paused' && (!showCircuit || soloSide)" class="veil">
              <small v-if="sides.b.note">{{ sides.b.note }}</small>
              <button class="center-play" :aria-label="dataKind === 'web' ? '打开网页' : playbackLabel('b') + '副画面'" :disabled="sides.b.status === 'choosing'" @click="playFromScreen('b')">
                <Icon :name="sides.b.status === 'connecting' ? 'close' : sides.b.status === 'error' ? 'refresh' : 'play'" :size="28" />
              </button>
            </div>
          </div>
        </div>
      </div>


      <div id="live-control-dock" class="control-dock" :inert="fullscreenUiHidden" :aria-hidden="fullscreenUiHidden || undefined"
        @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave">
        <div class="control-target" role="group" aria-label="选择要控制的画面">
          <button v-for="side in SIDES" :key="side" :aria-pressed="controlSide === side" :title="SIDE_LABELS[side] + ' · ' + sideStatus(side)" :aria-label="'控制' + SIDE_LABELS[side]" @click="controlSide = side">
            <i v-if="sides[side].status === 'playing'" class="lamp playing"></i>{{ side === 'a' ? '主' : '副' }}
          </button>
        </div>
        <section v-for="side in SIDES" v-show="side === controlSide" :key="side" class="control-card" :data-side="side" :aria-label="SIDE_LABELS[side] + '控制'">
            <label v-if="channels[side].length" class="channel-row">
              <span>频道</span>
              <select class="ui-input channel-select" :aria-label="SIDE_LABELS[side] + '频道'" :value="selectedChannels[side]" @change="selectChannel(side, $event)">
                <option value="" disabled>选择频道（{{ channels[side].length }}）</option>
                <option v-for="channel in channels[side]" :key="channel.url" :value="channel.url">{{ channel.group ? channel.group + " · " : "" }}{{ channel.name }}</option>
              </select>
            </label>

            <div v-if="side === 'b' && dataKind === 'web'" class="web-controls">
              <button type="button" class="web-button" @click="openDataPage">
                <Icon :name="webUrl ? 'refresh' : 'play'" :size="15" />{{ webUrl ? "刷新网页" : "打开网页" }}
              </button>
              <small>音量和延迟请在网页内调整</small>
            </div>
            <template v-else>
              <div class="audio-row">
                <button type="button" class="playback-button" :title="playbackLabel(side) + SIDE_LABELS[side]" :disabled="sides[side].status === 'choosing'"
                  :aria-label="playbackLabel(side) + SIDE_LABELS[side]" @click="togglePlayback(side)">
                  <Icon :name="sides[side].status === 'playing' ? 'pause' : sides[side].status === 'connecting' ? 'close' : 'play'" :size="22" />
                  <span class="sr-only">{{ playbackLabel(side) }}</span>
                </button>
                <button type="button" class="reconnect-button" :aria-label="'重新连接' + SIDE_LABELS[side]" title="重新连接" @click="reloadSource(side)"><Icon name="refresh" :size="18" /></button>
                <button type="button" class="mute-button" :aria-pressed="sides[side].volume === 0"
                  :aria-label="(sides[side].volume === 0 ? '取消静音' : '静音') + SIDE_LABELS[side]"
                  :title="sides[side].volume === 0 ? '恢复音量' : '静音'" @click="toggleMute(side)">
                  <Icon :name="sides[side].volume === 0 ? 'mute' : 'sound'" :size="20" />
                </button>
                <input class="ui-range volume-range" type="range" min="0" max="100" step="1" :aria-label="SIDE_LABELS[side] + '音量'"
                  :aria-valuetext="sides[side].volume + '%'" :value="sides[side].volume"
                  :style="{ '--fill': sides[side].volume + '%' }" @input="onVolume(side, $event)" />
                <output class="volume-value" :aria-label="SIDE_LABELS[side] + '音量百分比'">{{ sides[side].volume }}%</output>
                <select class="quality-select" :aria-label="SIDE_LABELS[side] + '画质'" :title="qualityOptions[side].length ? '选择直播画质' : '连接后显示来源开放的画质档位'" :value="selectedQuality[side]" @change="changeQuality(side, $event)">
                  <option value="auto">自动画质</option><option v-for="quality in qualityOptions[side]" :key="quality.id" :value="quality.id" :disabled="quality.available === false">{{ quality.label }}{{ quality.available === false ? '（不可用）' : '' }}</option>
                  <option v-if="selectedQuality[side] !== 'auto' && !qualityOptions[side].some(q => q.id === selectedQuality[side])" :value="selectedQuality[side]">上次画质</option>
                </select>
              </div>
            </template>
        </section>
        <div class="actions">
          <button v-if="canFloat" class="danmaku-toggle" :aria-pressed="danmakuEnabled" :aria-label="danmakuEnabled ? '关闭画面弹幕' : '开启画面弹幕'" :title="danmakuEnabled ? '关闭画面弹幕' : '开启画面弹幕'" @click="danmakuEnabled = !danmakuEnabled">弹</button>
          <button class="danmaku-button" :aria-expanded="danmakuOpen" title="弹幕设置" aria-label="弹幕设置" @click="togglePanel('danmakuOpen')"><Icon name="gear" :size="19" /></button>
          <button v-if="isFullscreen" class="chat-toggle" :aria-expanded="chatOpen" @click="togglePanel('chatOpen')"><Icon name="chat" :size="18" />{{ chatOpen ? '收起聊天' : chatRoom?.embeddedChat ? '发弹幕' : '聊天室' }}</button>
          <button class="mini-button" :aria-pressed="miniMode" :title="miniMode ? '返回直播间' : '小窗播放'" :aria-label="miniMode ? '返回直播间' : '小窗播放'" @click="toggleMini"><Icon name="pip" :size="19" /><span v-if="miniMode">返回</span></button>
          <button v-if="!miniMode" class="fullscreen-button" :aria-label="isFullscreen ? '退出全屏' : '全屏'" :title="isFullscreen ? '退出全屏' : '全屏'" @click="toggleStageFull">
            <Icon :name="isFullscreen ? 'shrink' : 'expand'" :size="21" /><span class="sr-only">{{ isFullscreen ? '退出全屏' : '全屏' }}</span>
          </button>
        </div>
      </div>
      </div>
      <LiveChatPanel ref="chatPanel" v-show="!overlayMode || chatOpen || (quickChat && !fullscreenUiHidden && !danmakuOpen && !syncOpen && !libraryOpen)"
        v-model="danmakuSource" :sources="chatSources" :messages="recentComments" :status="danmakuState"
        :compact="quickChat" :drawer="isFullscreen && chatOpen" :suspended="miniMode" @toggle-chat="togglePanel('chatOpen')" @reconnect="danmakuConnection++" />
      </div>
      <!-- 独立边缘热区也能覆盖数据网页，跨域 iframe 内的鼠标事件不会冒泡。 -->
      <template v-if="overlayMode">
        <div class="fullscreen-edge top-edge" aria-hidden="true" @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave"></div>
        <div class="fullscreen-edge bottom-edge" aria-hidden="true" @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave"></div>
      </template>

    </div>
    </div>
  </section>
  </Teleport>
</template>

<style scoped>
.page { height: 100%; min-width: 0; display: flex; flex-direction: column; overflow: hidden; color: var(--ink); font-family: var(--font); }
.head, .room-info > div, .room-status, .toolbar, .layouts, .sync-actions, .control-head, .actions, .audio-row, .control-target, .control-dock, .web-controls { display:flex; align-items:center; }
.head { gap:14px; flex:none; padding:14px 20px 20px; }
.room-mark { width:48px; height:48px; flex:none; display:grid; place-items:center; background:#fff; border-radius:14px; box-shadow:0 2px 7px #1013220d,inset 0 0 0 1px #1013220a; color:#333640; }
.room-mark img { width:34px; height:34px; object-fit:cover; object-position:left; border-radius:8px; }
.room-mark img[src$="/qie.png"] { width:44px; height:44px; }
.room-info { min-width:0; flex:1; }
.room-info h1 { color:var(--ink); font-size:21px; line-height:1.3; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.room-info > div { gap:12px; color:var(--ink-3); font-size:12px; }
.room-detail { margin-top:4px; }
.room-detail span + span { border-left:1px solid var(--c-200); padding-left:12px; line-height:1; }
.room-status { gap:5px; white-space:nowrap; font-size:11px; }
.room-status.playing { color:var(--ok); }
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
.library-toggle, .toolbar button, .layout-tab, .control-dock button, .close-library, .panel-close, .center-play {
  display:inline-flex; align-items:center; justify-content:center; gap:6px; flex:none; padding:0 8px; height:32px;
  font:600 12px/1 var(--font); color:inherit; background:none; border:0; border-radius:7px; cursor:pointer; white-space:nowrap;
}
.library-toggle { padding:0 14px; height:38px; font-size:13px; border-radius:9px; background:var(--surface); border:1px solid var(--c-200); }
.library-toggle:hover, .library-toggle[aria-expanded=true], .close-library:hover, .panel-close:hover { color:var(--c-600); background:var(--c-50); }
.pane-head small { overflow:hidden; text-overflow:ellipsis; }
.workspace { position:relative; flex:1; min-height:0; display:flex; padding:0 20px 18px; }
.library-rail { position:absolute; top:0; right:0; bottom:0; z-index:8; width:min(330px,95%); box-shadow:0 8px 32px #0003; overflow:auto; border-left:1px solid var(--c-200); background:var(--surface); }
.library-rail :deep(.library-heading) { padding-right:36px; }
.close-library { position:absolute; right:8px; top:14px; }
.studio-notice { position:absolute; top:12px; right:160px; z-index:9; font-size:12px; color:var(--ink-2); padding:8px; background:var(--surface); }
.danmaku-settings,.sync-panel { position:absolute; z-index:6; width:min(570px,calc(100% - 20px)); overflow:auto; padding:16px; background:var(--surface); border:1px solid var(--c-200); border-radius:12px; box-shadow:0 6px 24px #0003; font-size:12px; }
.danmaku-settings { right:10px; bottom:60px; max-height:calc(100% - 70px); display:flex; flex-direction:column; gap:14px; }
.panel-close { order:1; margin-left:auto; }
.sync-panel { right:10px; top:56px; max-height:calc(100% - 66px); }
.danmaku-session { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.danmaku-settings label { display: inline-flex; align-items: center; gap: 7px; }
.danmaku-settings .ui-input { height: 28px; width: auto; font-size: 11px; }
.danmaku-settings input[type=number] { width: 64px; }
.danmaku-appearance { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 20px; padding: 4px 0; }
.danmaku-settings .danmaku-slider { display: flex; flex-direction: column; align-items: stretch; min-width: 0; gap: 8px; }
.danmaku-slider > span { display: flex; justify-content: space-between; gap: 6px; }
.danmaku-slider output { color: var(--ink-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.danmaku-slider input { width: 100%; min-width: 0; }
.danmaku-settings small { font-size: 11px; color: var(--ink-3); }
.danmaku-reset { margin-left: auto; }
.danmaku-status-row { gap: 6px 10px; }
.danmaku-state { color: var(--ink-3); font-size: 11px; }
.comment-log { flex: none; max-height: 86px; overflow: auto; font-size: 11px; }
.comment-log p { padding: 2px 0; overflow-wrap: anywhere; }
.comment-log b { margin-right: 8px; color: var(--ink-3); }
.mini-player { position: fixed; inset: 0; z-index: 1000; background: #000; }
.mini-player .head, .mini-player .library-rail, .mini-player .studio-notice { display: none; }
.mini-player .workspace { padding: 0; }
.mini-player .toolbar { -webkit-app-region: drag; }
.mini-player .toolbar button, .mini-player .toolbar input, .mini-player .toolbar select, .mini-player .danmaku-settings { -webkit-app-region: no-drag; }
.stage { position:relative; flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; container:live-stage / inline-size; }
.toolbar { flex:none; gap:16px; padding:12px 16px; color:#f7f8fc; background:#16181f; }
.toolbar button:hover,.toolbar button[aria-expanded=true] { background:#ffffff1c; }
.layouts { flex:none; background:var(--c-100); border-radius:10px; padding:3px; }
.layouts .layout-tab { padding:0 16px; color:var(--ink-2); font-size:13px; }
.layouts .layout-tab:hover { color:var(--ink); }
.layouts .layout-tab.on { color:var(--c-600); background:var(--surface); box-shadow:0 1px 4px #0002; }
.source-list { flex:1; min-width:0; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.control-head { min-width:0; gap:4px; padding:0 4px 0 10px; background:#ffffff0c; border-radius:8px; }
.control-head:focus-within { box-shadow:inset 0 0 0 1px #ffffff70; }
.control-head b { color:#b3b7c2; font-size:12px; padding-right:9px; border-right:1px solid #ffffff26; }
.control-head :deep(.source-select) { color:inherit; min-width:0; width:0; flex:1; font-size:13px; height:34px; padding:0 4px; background:transparent; border:0; box-shadow:none; cursor:pointer; color-scheme:dark; text-overflow:ellipsis; }
.control-head :deep(option) { background:#202127; color:#fff; }
.control-head .favorite-button { color:#bdc0ca; padding:0 6px; height:28px; }
.control-head .saved { color:#ffcd59; }
.saved :deep(svg) { fill:currentColor; }
.sync-actions { gap:6px; }
.sync-actions .sync-play-button { background:#ffffff1a; padding:0 12px; height:34px; font-size:13px; }
.sync-actions .sync-play-button:hover,.sync-actions .sync-play-button[aria-pressed=true] { background:var(--c-500); color:var(--on-accent); }
.viewing-area { position:relative; display:flex; flex:1; min-height:0; gap:14px; }
.player { position:relative; display:flex; flex-direction:column; min-height:0; flex:1; min-width:0; container:live-player / inline-size; background:#000; overflow:hidden; }
.stage:not(.overlay-mode) .player { border-radius:14px; box-shadow:0 3px 12px #0b0f1a12; }
.screens { position: relative; flex: 1; min-width:0; min-height: 140px; display: grid; overflow: hidden; background: #111216; }
.pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: #0b0c0f; container:live-pane / inline-size; }
.pane-head { flex: none; display: flex; align-items: center; gap: 10px; min-height: 34px; padding: 0 10px; color: #d7d7db; background: #17181c; }
.pane-title { display: flex; align-items: center; gap: 7px; white-space: nowrap; font-size: 12px; font-weight: 700; }
.pane-head small { font-size: 11px; color: #999ba5; white-space: nowrap; }
.zoom { margin-left: auto; width: 28px; height: 28px; display: grid; place-items: center; flex: none; border: 0; border-radius: 5px; color: #bbbcc5; background: transparent; cursor: pointer; }
.zoom:hover { color: #fff; background: #ffffff1a; }
.lamp { width: 6px; height: 6px; border-radius: 50%; background: #757781; flex: none; }
.lamp.playing { background: var(--ok); }
.lamp.connecting { background: var(--warn); }
.lamp.error { background: var(--bad); }
.divider { display: grid; place-items: center; background: #222329; cursor: col-resize; touch-action: none; }
.divider span { width: 2px; height: 28px; border-radius: 2px; background: #70717c; pointer-events: none; }
.divider:hover, .divider:focus-visible { background: #41434d; }
.screen { position: relative; flex: 1; min-height: 0; background: #000; overflow: hidden; }
.screen video { width: 100%; height: 100%; object-fit: contain; background: #000; display: block; }
.screen iframe { display: block; width: 100%; height: 100%; border: 0; background: #fff; }
.on-grid .pane,.on-grid .screen { background:none; }
.on-grid video { visibility:hidden; }
.stage:not(.overlay-mode) .on-grid.split > .circuit { top:34px; }
.on-grid .divider { position:relative; }
.on-grid .divider:not(:hover,:focus-visible) { background:#ffffff08; }
.on-grid .divider span { background:#adb3c0; }
.veil { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; padding:12px; background:#10141d; color:white; overflow:auto; }
.on-grid .veil { background:none; top:44%; padding:0; }
.center-play { width:clamp(42px,8cqw,68px); height:clamp(42px,8cqw,68px); border-radius:50%; background:#f5f7fa; color:#141824; box-shadow:0 0 0 7px #ffffff0c,0 4px 18px #0005; transition:background .16s,color .16s; }
.center-play:hover { background:var(--c-500); color:white; }
.on-grid .center-play {
  --edge: polygon(0 8px,4px 8px,4px 4px,8px 4px,8px 0,calc(100% - 8px) 0,calc(100% - 8px) 4px,calc(100% - 4px) 4px,calc(100% - 4px) 8px,100% 8px,100% calc(100% - 8px),calc(100% - 4px) calc(100% - 8px),calc(100% - 4px) calc(100% - 4px),calc(100% - 8px) calc(100% - 4px),calc(100% - 8px) 100%,8px 100%,8px calc(100% - 4px),4px calc(100% - 4px),4px calc(100% - 8px),0 calc(100% - 8px));
  position:relative; width:clamp(62px,10cqw,90px); height:clamp(40px,6.5cqw,58px);
  border-radius:0; background:#b2f9ff; clip-path:var(--edge); box-shadow:inset 0 -5px #5190c0;
}
.on-grid .center-play :deep(svg) { display:none; }
.on-grid .center-play::before {
  content:''; width:20px; height:24px; margin:0 0 4px 4px; background:#192441;
  clip-path:polygon(0 0,25% 0,25% 14%,50% 14%,50% 28%,75% 28%,75% 42%,100% 42%,100% 58%,75% 58%,75% 72%,50% 72%,50% 86%,25% 86%,25% 100%,0 100%);
}
.on-grid .center-play:is(:hover,:focus-visible) { background:white; }
.on-grid .center-play:active { transform:translateY(3px); }
.center-play :deep(svg),.playback-button :deep(svg),.pane-play :deep(svg) { fill:currentColor; }
.center-play:disabled,.control-dock button:disabled { opacity:.5; cursor:default; }
.veil small { font-size:13px; line-height:1.6; max-width:44ch; overflow-wrap:anywhere; text-align:center; color:#c9ced9; }
.pane-head .pane-play { margin-left:auto; color:white; }
.pane-play + .zoom { margin-left:0; }
.control-dock { flex:none; position:relative; z-index:3; height:56px; padding:0 16px; gap:12px; background:#16181f; color:#f8f8fa; }
.control-dock button { min-width:32px; padding:0 6px; }
.control-dock button:hover,.control-dock button[aria-expanded=true],.quality-select:hover { background:#ffffff1c; }
.control-target { border-radius:7px; background:#ffffff12; padding:2px; }
.control-target button { min-width:28px; height:25px; color:#aaaab2; gap:4px; border-radius:5px; }
.control-target button[aria-pressed=true] { color:white; background:#ffffff29; }
.control-card { min-width:0; flex:1; }
.audio-row,.actions,.web-controls { gap:6px; }
.quality-select { color:inherit; cursor:pointer; margin-left:auto; min-width:0; width:auto; max-width:110px; border:0; font:600 12px/1 var(--font); background:transparent; border-radius:6px; height:32px; padding:0 4px; }
.quality-select option { background:#202126; color:white; }
.volume-range { width:clamp(55px,10cqw,110px); min-width:36px; }
.volume-range::-webkit-slider-runnable-track { height:4px; background:linear-gradient(to right,#fff var(--fill),#ffffff42 var(--fill)); }
.volume-range::-webkit-slider-thumb { width:12px; height:12px; margin-top:-4px; background:white; box-shadow:none; }
.volume-value { color:#ddd; font:500 12px/1 var(--font); min-width:36px; font-variant-numeric:tabular-nums; }
.control-dock .danmaku-toggle { min-width:24px; height:21px; padding:0 3px; border:1.5px solid currentColor; border-radius:5px; color:#b2b3bb; }
.control-dock .danmaku-toggle[aria-pressed=true] { color:white; background:var(--c-500); border-color:var(--c-500); }
.channel-row { display:flex; align-items:center; gap:8px; position:absolute; bottom:calc(100% + 8px); left:10px; max-width:calc(100% - 20px); padding:6px 10px; border-radius:8px; background:#16171ce6; font-size:12px; }
.channel-select { flex:1; min-width:0; height:30px; font-size:12px; }
.web-controls small { font-size:11px; color:#aaa; }
.control-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.sync-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: -3px 0 8px; color: var(--ink-3); font-size: 11px; }
.sync-controls { display:grid; gap:2px; }

.delay-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 3px; }
.delay { font-size: 11px; color: var(--ink-3); white-space: nowrap; }
.delay b { color: var(--ink-2); font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
.fine { display: flex; gap: 2px; }
.fine .ui-btn { padding: 0 7px; height: 24px; font-size: 11px; }
.stage.overlay-mode { position: relative; margin: 0; border: 0; border-radius: 0; width: 100vw; height: 100vh; background: #000; }
.stage.overlay-mode .viewing-area { position: absolute; inset: 0; min-height: 0; }
.stage.overlay-mode .pane-head { display: none; }
.stage.overlay-mode .toolbar,.stage.overlay-mode .control-dock { z-index:3; transition:opacity 180ms ease, visibility 180ms; }
.stage.overlay-mode .toolbar { position:absolute; inset:0 0 auto; background:linear-gradient(#000b,transparent); padding-bottom:20px; }
.overlay-mode .layouts,.overlay-mode .control-head { background:#15161b9c; }
.overlay-mode .layouts .layout-tab { color:white; }
.overlay-mode .layouts .layout-tab.on { background:#ffffff38; }
.overlay-mode .source-list { max-width:680px; margin-inline:auto; }
.overlay-mode .sync-actions { margin-left:auto; }
.stage.overlay-mode .control-dock { position:absolute; bottom:0; left:0; right:0; background:linear-gradient(transparent,#000b); height:60px; padding:6px 20px 0; }
.stage.overlay-mode .danmaku-settings { max-height:calc(100% - 126px); }
.mini-player .toolbar .source-list,.mini-player .sync-actions { display:none; }
.mini-player .stage .toolbar { background:linear-gradient(#0008,transparent); padding:6px 12px; }
.mini-player .stage .danmaku-settings { max-height:calc(100% - 60px); bottom:54px; }
.mini-player .stage .control-dock { height:50px; padding:0 8px; }
.fullscreen-edge { position: absolute; left: 0; right: 0; height: 48px; z-index: 2; cursor: default; }
.top-edge { top: 0; }
.bottom-edge { bottom: 0; }
.stage.overlay-mode.controls-hidden { cursor: none; }
.stage.overlay-mode.controls-hidden .toolbar,
.stage.overlay-mode.controls-hidden .control-dock { opacity: 0; visibility: hidden; pointer-events: none; }
.stage.overlay-mode.controls-hidden .divider { background: #000; cursor: none; }
.stage.overlay-mode.controls-hidden .divider span { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .stage.overlay-mode .toolbar, .stage.overlay-mode .control-dock { transition: none; }
}
@container live-stage (max-width:960px) {
  .toolbar { gap:10px; padding:9px 10px; }
  .sync-toggle span { display:none; }
  .sync-actions,.source-list { gap:4px; }
  .layouts .layout-tab { padding:0 9px; }
}
@container live-stage (max-width:740px) {
  .overlay-mode .toolbar { flex-wrap:wrap; gap:6px; }
  .overlay-mode .source-list { order:3; flex-basis:100%; }
  .overlay-mode .sync-panel { top:95px; max-height:calc(100% - 105px); }
  .control-grid { grid-template-columns:1fr; }
}
@container live-player (max-width:660px) {
  .control-head { padding-left:7px; gap:2px; }
  .control-head b { padding-right:6px; }
  .control-head :deep(.source-select) { font-size:12px; padding:0 2px; }
  .control-head .favorite-button { padding:0 4px; }
  .sync-actions .sync-play-button { font-size:12px; padding:0 8px; }
  .control-dock,.stage.overlay-mode .control-dock { gap:5px; padding-inline:8px; }
  .audio-row,.actions { gap:3px; }
  .control-dock button { min-width:28px; padding:0 4px; }
  .quality-select { max-width:84px; padding:0; }
  .danmaku-appearance { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .web-controls small,.pane-head small { display:none; }
}
@container live-pane (max-width:175px) {
  .pane-title .lamp { display:none; }
  .pane-head .zoom { width:23px; }
  .pane-head small { display:none; }
  .pane-head { gap:2px; padding:0 3px; }
}
@container live-player (max-width:520px) {
  .volume-value,.mini-button span { display:none; }
  .volume-range { width:44px; }
  .audio-row,.actions { gap:1px; }
  .control-target button { min-width:22px; padding:0 3px; }
  .control-target .lamp { display:none; }
  .quality-select { width:60px; font-size:11px; }
  .pane-head { padding:0 6px; gap:4px; }
}
@media (max-width:760px) {
  .workspace { overflow:auto; }
  .stage:not(.overlay-mode) { min-height:720px; }
  .stage:not(.overlay-mode) .viewing-area { flex-direction:column; }
  .stage:not(.overlay-mode) :deep(.chat) { flex:0 0 320px; }
}
</style>
