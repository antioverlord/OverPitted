<script setup lang="ts">
// 直播：两路同步播放器（主画面 + 数据流），对应 f1-live-streaming 的双画面思路。
// 延迟用「把当前播放点往回调」实现：每 800ms 检查一次直播边缘，落后目标就 seek 回去。
import Hls from "hls.js";
import mpegts from "mpegts.js";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import LiveSourcePicker from "./LiveSourcePicker.vue";
import LiveRoomLibrary from "./LiveRoomLibrary.vue";
import LiveRoomView from './LiveRoomView.vue';
import { platformRoom } from '../lib/live-platforms.js';
import LiveDanmaku from "./LiveDanmaku.vue";
import type { DanmakuMessage } from "../lib/live-danmaku-timeline";
import type { LiveSource } from "./LiveSourcePicker.vue";
import { parseChannelPlaylist, type LiveChannel } from "../lib/live-playlist";

type Side = "a" | "b";
type Layout = "split" | "solo-a" | "solo-b";
type Status = "idle" | "connecting" | "choosing" | "playing" | "paused" | "error";

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "split", label: "主 + 数据" },
  { id: "solo-a", label: "只看主" },
  { id: "solo-b", label: "只看数据" },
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
const SIDE_LABELS = { a: "主画面", b: "数据流" };

const layout = ref<Layout>("split");
const ratio = ref(62);
const stageEl = ref<HTMLElement>();
const screensEl = ref<HTMLElement>();
const syncOpen = ref(false);
const syncActive = ref(false);
const isFullscreen = ref(false);
const miniMode = ref(false);
const overlayMode = computed(() => isFullscreen.value || miniMode.value);
const fullscreenControlsVisible = ref(true);
const fullscreenUiHidden = computed(() => overlayMode.value && !fullscreenControlsVisible.value);
const videoA = ref<HTMLVideoElement>();
const videoB = ref<HTMLVideoElement>();
const libraryOpen = ref(window.innerWidth >= 1400);
const roomLibrary = ref<InstanceType<typeof LiveRoomLibrary>>();
const favoriteCount = ref(0);
const studioNotice = ref('');
const danmakuOpen = ref(false);
const danmakuConnection = ref(0);
const danmakuEnabled = ref(false);
const danmakuSource = ref<Side>('b');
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
const roomOpen = reactive({ a: false, b: false });
const roomRevision = reactive({ a: 0, b: 0 });
const chatSide = ref<Side | null>(null);
const chatRoom = computed(() => chatSide.value && roomFor(chatSide.value));
const roomFor = (side: Side) => side === 'b' && dataKind.value === 'web' ? null : platformRoom(sides[side].url);
function showRoom(side: Side, mode: 'room' | 'chat') {
  const room = roomFor(side);
  if (!room) return;
  if (!window.ovp?.rooms) {
    window.open(mode === 'chat' ? room.chat : room.url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (mode === 'chat' && (!room.native || room.chat !== room.url)) {
    chatSide.value = chatSide.value === side ? null : side;
    if (!room.native || !chatSide.value) return;
  }
  if (mode === 'chat' && room.chat === room.url) {
    chatSide.value = null;
    layout.value = side === 'a' ? 'solo-a' : 'solo-b';
  }
  roomOpen[side] = true;
  if (layout.value === (side === 'a' ? 'solo-b' : 'solo-a')) layout.value = 'split';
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
    if (saved.bKind === "web") dataKind.value = "web";
    for (const side of SIDES) {
      sides[side].volume = bounded(saved.volumes?.[side], 100, 0, 100);
      audibleVolumes[side] = bounded(saved.audibleVolumes?.[side], sides[side].volume || 100, 1, 100);
    }
    if (LAYOUTS.some(l => l.id === saved.layout)) layout.value = saved.layout;
    ratio.value = bounded(saved.ratio, 62, 18, 82);
    if (typeof saved.libraryOpen === 'boolean') libraryOpen.value = saved.libraryOpen;
    danmakuEnabled.value = saved.danmaku?.enabled === true;
    danmakuSource.value = saved.danmaku?.source === 'a' ? 'a' : 'b';
    danmakuOffset.value = bounded(saved.danmaku?.offset, 0, -30, 60);
    for (const control of DANMAKU_CONTROLS) danmakuAppearance[control.key] = normalizeDanmakuValue(control, saved.danmaku?.[control.key]);
    for (const side of SIDES) if (typeof saved.quality?.[side] === 'string') selectedQuality[side] = saved.quality[side];
  }
} catch { /* 损坏或不可用的本地存储不影响播放。 */ }
const webUrl = ref("");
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
  if (side === "b") dataKind.value = source.kind;
}
function selectFavorite(source: { side: Side; url: string; name: string }) {
  selectSource(source.side, { name: source.name, url: source.url, kind: 'stream' });
  void attach(source.side);
}
function favoriteRoom(side: Side) {
  roomLibrary.value?.addRoom({ url: sides[side].url, name: roomNames[side] || undefined });
  libraryOpen.value = true;
}
function recordComments(messages: DanmakuMessage[]) {
  if (!messages.length) { recentComments.value = []; return; }
  recentComments.value = [...new Map([...recentComments.value, ...messages].map(message => [message.id, message])).values()].slice(-40);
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
  roomOpen[side] = false;
  if (chatSide.value === side) chatSide.value = null;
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
  if (roomFor(side)?.native) return showRoom(side, 'room');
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
      quality: { ...selectedQuality }, libraryOpen: libraryOpen.value,
      danmaku: { enabled: danmakuEnabled.value, source: danmakuSource.value, offset: danmakuOffset.value, ...danmakuAppearance },
    }));
  } catch {
    /* ignore */
  }
};
watch(() => [sides.a.url, sides.b.url, dataKind.value, sides.a.volume, sides.b.volume,
  audibleVolumes.a, audibleVolumes.b, layout.value, ratio.value, libraryOpen.value,
  selectedQuality.a, selectedQuality.b, danmakuEnabled.value, danmakuSource.value, danmakuOffset.value,
  danmakuAppearance.area, danmakuAppearance.fontSize, danmakuAppearance.speed, danmakuAppearance.opacity], persist, { flush: "sync" });
watch(danmakuSource, () => { recentComments.value = []; });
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
  syncActive.value = !SIDES.some(side => roomFor(side)?.native);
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
  if (roomFor(side)?.native) roomRevision[side]++;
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
// 全屏控件浮在视频上方；离开边缘或控件后开始计时，画面内移动不打断这 5 秒。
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
    if (document.querySelector(".source-dialog[open]")) {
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
    !!target.closest(".toolbar, .control-dock, .fullscreen-edge");
  if (pointerOverControls) revealFullscreenControls();
  else scheduleControlsHide();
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
  if (t?.closest("input, textarea, select, dialog")) return;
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
    const kind = q.get('bKind') === 'web' ? 'web' : 'stream';
    if (q.get('b') !== sides.b.url || kind !== dataKind.value) selectSource('b', { name: '', url: q.get('b')!, kind });
  }
  await nextTick();
  if (q.get("play") === "1" && !SIDES.some(side => roomFor(side)?.native)) playBoth();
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
    <header class="head ui-page-header">
      <span class="ui-page-eyebrow">PADDOCK · LIVE</span>
      <div class="head-row ui-page-title-row">
        <h1 class="ui-page-title">直播工作台</h1>
        <button type="button" class="ui-btn small library-toggle" :aria-expanded="libraryOpen" @click="libraryOpen = !libraryOpen"><Icon name="star5" :size="15" />直播间<span v-if="favoriteCount">{{ favoriteCount }}</span></button>
      </div>
    </header>
    <p v-if="studioNotice" class="studio-notice" role="status">{{ studioNotice }}</p>
    <div class="workspace">
    <aside v-show="libraryOpen" class="library-rail"><LiveRoomLibrary ref="roomLibrary" :active-urls="{ a: sides.a.url, b: sides.b.url }" @select="selectFavorite" @count="favoriteCount = $event" /></aside>
    <div ref="stageEl" class="stage" :class="{ 'controls-hidden': fullscreenUiHidden, 'overlay-mode': overlayMode }"
      @pointermove="onFullscreenPointerMove" @pointerdown.capture="onFullscreenPointerDown"
      @pointerleave="onFullscreenControlLeave" @focusin="onFullscreenFocusIn" @focusout="scheduleControlsHide">
      <div class="toolbar" :inert="fullscreenUiHidden" :aria-hidden="fullscreenUiHidden || undefined"
        @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave">
        <div class="layouts" role="group" aria-label="画面布局">
          <button
            v-for="l in LAYOUTS" :key="l.id" type="button" class="ui-chip"
            :class="{ on: layout === l.id }" :aria-pressed="layout === l.id" @click="layout = l.id"
          >{{ l.label }}</button>
        </div>
        <div class="actions">
          <button type="button" class="ui-btn ghost small danmaku-button" :aria-expanded="danmakuOpen" :class="{ active: danmakuEnabled }" @click="danmakuOpen = !danmakuOpen"><Icon name="chat" :size="15" />弹幕</button>
          <button type="button" class="ui-btn ghost small mini-button" :aria-pressed="miniMode" @click="toggleMini"><Icon name="pip" :size="15" />{{ miniMode ? '返回' : '小窗' }}</button>
          <button type="button" class="ui-btn ghost small sync-toggle" :aria-expanded="syncOpen" aria-controls="live-control-dock" @click="syncOpen = !syncOpen">
            <Icon name="clock" :size="15" />同步微调
          </button>
          <button type="button" class="ui-btn small fullscreen-button" @click="toggleStageFull">
            <Icon :name="isFullscreen ? 'shrink' : 'expand'" :size="15" />
            {{ isFullscreen ? "退出全屏" : "全屏" }}
          </button>
          <button type="button" class="ui-btn primary small sync-play-button" :aria-pressed="syncActive" @click="syncActive ? cancelSync() : playBoth()">
            <Icon :name="syncActive ? 'close' : 'play'" :size="15" />
            {{ syncActive ? "取消同步" : dataKind === "web" || SIDES.some(s => roomFor(s)?.native) ? "打开两路" : "开始同步" }}
          </button>
        </div>
        <section v-if="danmakuOpen" class="danmaku-settings" aria-label="弹幕设置">
          <div class="danmaku-session">
            <label class="danmaku-switch"><input v-model="danmakuEnabled" type="checkbox" />显示弹幕</label>
            <label>跟随<select v-model="danmakuSource" class="ui-input" aria-label="弹幕跟随来源"><option value="a">主画面直播间</option><option value="b">数据流直播间</option></select></label>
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
          <small>弹幕跟随所选视频的暂停与延迟。正数让弹幕更晚出现。</small>
          <div v-if="recentComments.length" class="comment-log" aria-label="最近弹幕"><p v-for="message in recentComments.slice(-4)" :key="message.id"><b>{{ message.user || '观众' }}</b>{{ message.text }}</p></div>
        </section>
      </div>

      <div class="viewing-area">
      <div ref="screensEl" class="screens" :style="stageStyle">
        <LiveDanmaku :key="danmakuConnection" :room-url="sides[danmakuSource].url" :enabled="danmakuEnabled && !roomFor(danmakuSource)?.native && !(danmakuSource === 'b' && dataKind === 'web')"
          :area="danmakuAppearance.area" :font-size="danmakuAppearance.fontSize" :speed="danmakuAppearance.speed" :opacity="danmakuAppearance.opacity"
          :playback-time="danmakuTime" :paused="danmakuPaused" @state="danmakuState = $event" @messages="recordComments" />
        <div v-show="layout !== 'solo-b'" class="pane" data-side="a">
          <div class="pane-head">
            <span class="pane-title"><i class="lamp" :class="sides.a.status"></i>主画面</span>
            <small>{{ roomFor('a')?.name ?? STATUS_TEXT[sides.a.status] }}</small>
            <button v-if="roomOpen.a" class="room-back" @click="roomOpen.a = false">关闭平台页</button>
            <button type="button" class="zoom" :title="soloSide === 'a' ? '还原双画面' : '放大主画面'"
              :aria-label="soloSide === 'a' ? '还原双画面' : '放大主画面'" @click="toggleSolo('a')">
              <Icon :name="soloSide === 'a' ? 'shrink' : 'expand'" :size="16" />
            </button>
          </div>
          <div class="screen">
            <LiveRoomView v-if="roomOpen.a" :key="sides.a.url + roomRevision.a" side="a" :url="sides.a.url" />
            <video ref="videoA" playsinline :volume="sides.a.volume / 100" :muted="sides.a.volume === 0"
              @waiting="mediaWaiting.a = true" @playing="sides.a.status = 'playing'; mediaWaiting.a = false" @pause="sides.a.status === 'playing' && (sides.a.status = 'paused')" />
            <div v-if="sides.a.status !== 'playing' && sides.a.status !== 'paused'" class="veil">
              <Icon name="tv" :size="28" />
              <span>{{ STATUS_TEXT[sides.a.status] }}</span>
              <small>{{ sides.a.note || "在下方选择来源并播放" }}</small>
            </div>
          </div>
        </div>

        <div v-if="!soloSide" class="divider" role="separator" tabindex="0" :inert="fullscreenUiHidden" aria-label="调整两路大小"
          aria-orientation="vertical" :aria-valuenow="ratio" :aria-valuemin="18" :aria-valuemax="82"
          :aria-valuetext="'主画面 ' + ratio + '%，数据流 ' + (100 - ratio) + '%'"
          title="拖动调整比例，双击还原；也可用左右方向键"
          @pointerdown="startDrag" @pointermove="onDrag" @pointerup="endDrag"
          @pointercancel="endDrag" @lostpointercapture="endDrag" @dblclick="ratio = 62" @keydown="onDividerKey"
        ><span></span></div>

        <div v-show="layout !== 'solo-a'" class="pane" data-side="b">
          <div class="pane-head">
            <span class="pane-title"><i class="lamp" :class="sides.b.status"></i>{{ dataKind === "web" ? "数据网页" : "数据流" }}</span>
            <small>{{ roomFor('b')?.name ?? (dataKind === 'web' ? '' : STATUS_TEXT[sides.b.status]) }}</small>
            <button v-if="roomOpen.b" class="room-back" @click="roomOpen.b = false">关闭平台页</button>
            <button type="button" class="zoom" :title="soloSide === 'b' ? '还原双画面' : '放大数据流'"
              :aria-label="soloSide === 'b' ? '还原双画面' : '放大数据流'" @click="toggleSolo('b')">
              <Icon :name="soloSide === 'b' ? 'shrink' : 'expand'" :size="16" />
            </button>
          </div>
          <div class="screen">
            <LiveRoomView v-if="roomOpen.b" :key="sides.b.url + roomRevision.b" side="b" :url="sides.b.url" />
            <video v-show="dataKind !== 'web'" ref="videoB" playsinline :volume="sides.b.volume / 100" :muted="sides.b.volume === 0"
              @waiting="mediaWaiting.b = true" @playing="sides.b.status = 'playing'; mediaWaiting.b = false" @pause="sides.b.status === 'playing' && (sides.b.status = 'paused')" />
            <iframe v-if="dataKind === 'web' && webUrl" :key="webKey" :src="webUrl" title="实时数据网页"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups" allow="fullscreen" />
            <div v-if="dataKind === 'web' ? !webUrl : sides.b.status !== 'playing' && sides.b.status !== 'paused'" class="veil">
              <Icon name="chart" :size="28" />
              <span>{{ dataKind === "web" ? "数据网页" : STATUS_TEXT[sides.b.status] }}</span>
              <small>{{ sides.b.note || (dataKind === "web" ? "点击打开，在这里查看实时数据" : "在下方选择来源并播放") }}</small>
            </div>
          </div>
        </div>
      </div>

      <aside v-if="chatRoom && !overlayMode" class="chat-pane" :class="{ 'full-room': chatRoom.chat === chatRoom.url }">
        <div class="pane-head">{{ chatRoom.name }} · 弹幕与表情
          <button class="zoom" aria-label="关闭聊天" @click="chatSide = null"><Icon name="close" :size="16" /></button>
        </div>
        <div class="screen"><LiveRoomView :key="chatRoom.url" side="chat" :url="chatRoom.url" /></div>
      </aside>
      </div>
      <!-- 独立边缘热区也能覆盖数据网页，跨域 iframe 内的鼠标事件不会冒泡。 -->
      <template v-if="overlayMode">
        <div class="fullscreen-edge top-edge" aria-hidden="true" @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave"></div>
        <div class="fullscreen-edge bottom-edge" aria-hidden="true" @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave"></div>
      </template>

      <div id="live-control-dock" class="control-dock" :inert="fullscreenUiHidden" :aria-hidden="fullscreenUiHidden || undefined"
        @pointerenter="onFullscreenControlEnter" @pointerleave="onFullscreenControlLeave">
        <div v-if="syncOpen" class="sync-summary">
          <span>{{ syncActive ? "同步已开启" : "开启同步后可校准两路延迟" }} · 净差 {{ netDiff > 0 ? "+" : "" }}{{ netDiff }}s</span>
          <button type="button" class="ui-btn ghost small" @click="resetDelays">延迟归零</button>
        </div>
        <div class="control-grid">
          <section v-for="side in SIDES" :key="side" class="control-card" :data-side="side" :aria-label="SIDE_LABELS[side] + '控制'">
            <div class="control-head">
              <b>{{ SIDE_LABELS[side] }}</b>
              <small class="control-status" :class="{ audible: soloSide && soloSide !== side && sides[side].status === 'playing' }">{{ roomOpen[side] ? '平台页' : roomFor(side)?.native ? roomFor(side)?.name : sideStatus(side) }}</small>
              <LiveSourcePicker :side="side" :url="sides[side].url" :kind="side === 'a' ? 'stream' : dataKind" @select="selectSource(side, $event)" />
              <button type="button" class="ui-btn ghost small icon-button reconnect-button" :aria-label="'重新连接' + SIDE_LABELS[side]" :title="'重新连接' + SIDE_LABELS[side]" @click="reloadSource(side)">
                <Icon name="refresh" :size="15" />
              </button>
              <button type="button" class="ui-btn ghost small icon-button favorite-button" :aria-label="'收藏' + SIDE_LABELS[side] + '直播间'" title="收藏直播间" @click="favoriteRoom(side)"><Icon name="star5" :size="15" /></button>
            </div>

            <label v-if="channels[side].length" class="channel-row">
              <span>频道</span>
              <select class="ui-input channel-select" :aria-label="SIDE_LABELS[side] + '频道'" :value="selectedChannels[side]" @change="selectChannel(side, $event)">
                <option value="" disabled>选择频道（{{ channels[side].length }}）</option>
                <option v-for="channel in channels[side]" :key="channel.url" :value="channel.url">{{ channel.group ? channel.group + " · " : "" }}{{ channel.name }}</option>
              </select>
            </label>

            <div v-if="roomFor(side)" class="room-actions">
              <button v-if="roomFor(side)?.native" class="ui-btn small primary" @click="showRoom(side, 'room')"><Icon name="play" :size="14" />直播间</button>
              <button v-if="!overlayMode" class="ui-btn small" :aria-pressed="chatSide === side" @click="showRoom(side, 'chat')"><Icon name="chat" :size="14" />发弹幕</button>
              <a :href="roomFor(side)?.url" target="_blank" rel="noopener noreferrer">浏览器打开</a>
            </div>
            <div v-if="side === 'b' && dataKind === 'web'" class="web-controls">
              <button type="button" class="ui-btn small" @click="openDataPage">
                <Icon :name="webUrl ? 'refresh' : 'play'" :size="15" />{{ webUrl ? "刷新网页" : "打开网页" }}
              </button>
              <a v-if="webUrl" class="ui-btn ghost small" :href="webUrl" target="_blank" rel="noopener noreferrer">浏览器打开</a>
              <small>音量和延迟请在网页内调整</small>
            </div>
            <template v-else-if="!roomFor(side)?.native">
              <div class="audio-row">
                <button type="button" class="ui-btn small playback-button" :disabled="sides[side].status === 'choosing'"
                  :aria-label="playbackLabel(side) + SIDE_LABELS[side]" @click="togglePlayback(side)">
                  <Icon :name="sides[side].status === 'playing' ? 'pause' : sides[side].status === 'connecting' ? 'close' : 'play'" :size="16" />
                  {{ playbackLabel(side) }}
                </button>
                <button type="button" class="ui-btn ghost small icon-button mute-button" :aria-pressed="sides[side].volume === 0"
                  :aria-label="(sides[side].volume === 0 ? '取消静音' : '静音') + SIDE_LABELS[side]"
                  :title="sides[side].volume === 0 ? '恢复音量' : '静音'" @click="toggleMute(side)">
                  <Icon :name="sides[side].volume === 0 ? 'mute' : 'sound'" :size="17" />
                </button>
                <input class="ui-range volume-range" type="range" min="0" max="100" step="1" :aria-label="SIDE_LABELS[side] + '音量'"
                  :aria-valuetext="sides[side].volume + '%'" :value="sides[side].volume"
                  :style="{ '--fill': sides[side].volume + '%' }" @input="onVolume(side, $event)" />
                <output class="volume-value" :aria-label="SIDE_LABELS[side] + '音量百分比'">{{ sides[side].volume }}%</output>
                <select class="ui-input quality-select" :aria-label="SIDE_LABELS[side] + '画质'" :title="qualityOptions[side].length ? '选择直播画质' : '连接后显示来源开放的画质档位'" :value="selectedQuality[side]" @change="changeQuality(side, $event)">
                  <option value="auto">自动画质</option><option v-for="quality in qualityOptions[side]" :key="quality.id" :value="quality.id" :disabled="quality.available === false">{{ quality.label }}{{ quality.available === false ? '（不可用）' : '' }}</option>
                  <option v-if="selectedQuality[side] !== 'auto' && !qualityOptions[side].some(q => q.id === selectedQuality[side])" :value="selectedQuality[side]">上次画质</option>
                </select>
              </div>
              <div v-if="syncOpen" class="sync-controls">
                <div class="delay-head">
                  <span class="delay">延迟 <b>{{ sides[side].delay.toFixed(1) }}s</b></span>
                  <div class="fine">
                    <button v-for="by in [-1, -0.1, 0.1, 1]" :key="by" type="button" class="ui-btn ghost small"
                      :aria-label="SIDE_LABELS[side] + '延迟' + (by > 0 ? '增加' : '减少') + Math.abs(by) + '秒'"
                      @click="nudge(side, by)">{{ by > 0 ? "+" : "" }}{{ by }}</button>
                  </div>
                </div>
                <input class="ui-range delay-range" type="range" min="0" max="30" step="0.1" :aria-label="SIDE_LABELS[side] + '延迟'"
                  :value="sides[side].delay" :style="{ '--fill': fillPct(sides[side].delay) }"
                  @input="sides[side].delay = Number(($event.target as HTMLInputElement).value)" />
              </div>
            </template>
            <p v-if="sides[side].note && sides[side].status !== 'choosing'" class="control-note" :class="{ error: sides[side].status === 'error' }" :role="sides[side].status === 'error' ? 'alert' : undefined">{{ sides[side].note }}</p>
          </section>
        </div>
      </div>
    </div>
    </div>
  </section>
  </Teleport>
</template>

<style scoped>
.page { height: 100%; min-width: 0; display: flex; flex-direction: column; overflow: hidden; color: var(--ink); font-family: var(--font); }
.library-toggle { margin-left: auto; }
.room-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; font-size:12px; }
.room-actions a { color:var(--ink-2); margin-left:auto; }
.room-back { border:0; cursor:pointer; color:white; background:transparent; font-size:12px; }
.pane-head small { overflow:hidden; text-overflow:ellipsis; }
.mini-player .room-actions { display:none; }
.workspace { position: relative; flex: 1; min-height: 0; display: flex; gap: 12px; padding: 0 16px 14px; }
.library-rail { width: 246px; flex: none; min-height: 0; overflow: auto; border: 1px solid var(--c-200); border-radius: var(--radius-l); background: var(--surface); }
.studio-notice { font-size: 12px; color: var(--ink-2); padding: 0 16px 10px; }
.quality-select { max-width: 98px; width: auto; min-width: 70px; height: 28px; padding: 0 6px; font-size: 11px; }
.danmaku-settings { flex-basis: 100%; min-width: 0; display: flex; flex-direction: column; gap: 10px; max-height: min(320px, 42vh); overflow-y: auto; padding: 10px 2px 2px; border-top: 1px solid var(--c-200); font-size: 12px; }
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
.danmaku-button.active { color: var(--c-600); }
.comment-log { flex: none; max-height: 86px; overflow: auto; font-size: 11px; }
.comment-log p { padding: 2px 0; overflow-wrap: anywhere; }
.comment-log b { margin-right: 8px; color: var(--ink-3); }
.mini-player { position: fixed; inset: 0; z-index: 1000; background: #000; }
.mini-player .head, .mini-player .library-rail, .mini-player .studio-notice { display: none; }
.mini-player .workspace { padding: 0; }
.mini-player .toolbar { -webkit-app-region: drag; }
.mini-player .toolbar button, .mini-player .toolbar input, .mini-player .toolbar select, .mini-player .danmaku-settings { -webkit-app-region: no-drag; }
.mini-player .toolbar .fullscreen-button, .mini-player .toolbar .sync-toggle { display: none; }
@media (max-width: 1150px) { .library-rail { position: absolute; top: 0; bottom: 14px; left: 16px; z-index: 8; width: 270px; box-shadow: var(--shadow-paper); } }
.stage { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; margin: 0; border: 1px solid var(--c-200); border-radius: var(--radius-l); overflow: hidden; background: var(--surface); box-shadow: var(--shadow-paper); container: live-stage / inline-size; }
.toolbar { flex: none; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--c-200); }
.layouts, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.viewing-area { display:flex; flex:1; min-height:140px; }
.chat-pane { display:flex; flex-direction:column; flex:0 0 clamp(300px,32%,410px); border-left:1px solid var(--c-200); font-size:12px; }
.chat-pane.full-room { flex-basis:65%; }
.screens { position: relative; flex: 1; min-width:0; min-height: 140px; display: grid; overflow: hidden; background: #111216; }
.pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: #0b0c0f; }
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
.veil { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 10px; padding: 14px; text-align: center; color: #a6a6ad; background: radial-gradient(ellipse at center, #1b1c22, #0b0c0f); overflow: auto; }
.veil > .icon { color: #666873; margin-bottom: 2px; }
.veil span { font: 700 var(--fs-body)/1.2 var(--font); color: #d7d7db; }
.veil small { font-size: var(--fs-caption); line-height: 1.6; max-width: 44ch; overflow-wrap: anywhere; }
.control-dock { flex: none; max-height: 54%; overflow: auto; padding: 10px; border-top: 1px solid var(--c-200); background: var(--surface); }
.control-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.control-card { min-width: 0; padding: 8px 10px; border: 1px solid var(--c-200); border-radius: var(--radius-m); background: var(--surface); }
.control-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.control-head b { flex: none; font-size: var(--fs-label); font-weight: 800; }
.control-status { flex: none; color: var(--ink-3); font-size: 11px; }
.control-status.audible { color: var(--ok); }
.control-head :deep(.source-select) { flex: 1 1 140px; width: 0; min-width: 90px; max-width: 100%; height: 28px; font-size: 11px; }
.icon-button { flex: none; width: 28px; padding: 0; }
.audio-row { display: flex; align-items: center; gap: 8px; }
.playback-button { flex: none; min-width: 68px; }
.volume-range { flex: 1; min-width: 40px; width: 0; }
.volume-value { flex: none; min-width: 42px; text-align: right; color: var(--ink-2); font: 800 12px/1 var(--font-latin); font-variant-numeric: tabular-nums; }
.control-note { margin-top: 8px; font-size: 11px; color: var(--ink-3); line-height: 1.5; overflow-wrap: anywhere; }
.control-note.error { color: var(--bad); }
.channel-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; font-size: var(--fs-caption); color: var(--ink-2); }
.channel-select { flex: 1; min-width: 0; height: 30px; font-size: var(--fs-caption); }
.web-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.web-controls small { font-size: 11px; color: var(--ink-3); }
.sync-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: -3px 0 8px; color: var(--ink-3); font-size: 11px; }
.sync-controls { margin-top: 12px; padding-top: 9px; border-top: 1px dashed var(--c-200); }
.delay-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 3px; }
.delay { font-size: 11px; color: var(--ink-3); white-space: nowrap; }
.delay b { color: var(--ink-2); font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
.fine { display: flex; gap: 2px; }
.fine .ui-btn { padding: 0 7px; height: 24px; font-size: 11px; }
.stage.overlay-mode { position: relative; margin: 0; border: 0; border-radius: 0; width: 100vw; height: 100vh; background: #000; }
.stage.overlay-mode .viewing-area { position: absolute; inset: 0; min-height: 0; }
.stage.overlay-mode .room-view { inset: 12px 0; }
.stage.overlay-mode .pane-head { display: none; }
.stage.overlay-mode .toolbar,
.stage.overlay-mode .control-dock {
  position: relative; z-index: 3;
  background: color-mix(in srgb, var(--surface) 94%, transparent);
  backdrop-filter: blur(12px);
  transition: opacity 180ms ease, visibility 180ms;
}
.stage.overlay-mode .toolbar { flex: 0 1 auto; min-height: 0; overflow-y: auto; align-content: flex-start; }
.stage.overlay-mode .toolbar > * { flex-shrink: 0; }
.stage.overlay-mode .danmaku-settings { max-height: none; overflow: visible; }
.stage.overlay-mode .control-dock { margin-top: auto; }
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
@container live-stage (max-width: 760px) {
  .danmaku-appearance { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .toolbar { gap: 8px; padding: 8px; }
  .layouts, .actions { gap: 4px; }
  .toolbar .ui-btn, .toolbar .ui-chip { padding-left: 8px; padding-right: 8px; font-size: 11px; }
  .control-dock { padding: 8px; }
  .control-grid { gap: 8px; }
  .control-card { padding: 8px; }
  .control-head { gap: 5px; }
  .control-head :deep(.source-select) { flex-basis: 105px; }
  .control-status { font-size: 10px; }
  .pane-head small { display: none; }
}
@container live-stage (max-width: 540px) {
  .control-grid { grid-template-columns: minmax(0, 1fr); }
  .pane-head { padding: 0 6px; gap: 4px; }
  .pane-title { gap: 4px; font-size: 10px; }
}
</style>
