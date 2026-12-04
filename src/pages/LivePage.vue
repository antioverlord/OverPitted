<script setup lang="ts">
// 直播：两路同步播放器（主画面 + 数据流），对应 f1-live-streaming 的双画面思路。
// 延迟用「把当前播放点往回调」实现：每 800ms 检查一次直播边缘，落后目标就 seek 回去。
import Hls from "hls.js";
import mpegts from "mpegts.js";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import LiveSourcePicker from "./LiveSourcePicker.vue";
import type { LiveSource } from "./LiveSourcePicker.vue";

type Side = "a" | "b";
type Layout = "split" | "half" | "stack" | "solo-a" | "solo-b";
type Status = "idle" | "connecting" | "playing" | "paused" | "error";

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "split", label: "主 + 数据" },
  { id: "half", label: "对半" },
  { id: "stack", label: "上下" },
  { id: "solo-a", label: "只看主" },
  { id: "solo-b", label: "只看数据" },
];

const STATUS_TEXT: Record<Status, string> = {
  idle: "未连接",
  connecting: "连接中",
  playing: "直播中",
  paused: "已暂停",
  error: "断开",
};

const STORE_KEY = "overpitted.live";

const layout = ref<Layout>("split");
const ratio = ref(62);
const stageEl = ref<HTMLElement>();
const videoA = ref<HTMLVideoElement>();
const videoB = ref<HTMLVideoElement>();

const sides = reactive({
  a: { url: "https://www.qie.tv/10193696", delay: 0, volume: 100, status: "idle" as Status, note: "" },
  b: { url: "https://live.bilibili.com/23954427", delay: 0, volume: 100, status: "idle" as Status, note: "" },
});
const dataKind = ref<"stream" | "web">("stream");
const webUrl = ref("");
const webKey = ref(0);
const generation = { a: 0, b: 0 };
function selectSource(side: Side, source: LiveSource) {
  teardown(side);
  sides[side].url = source.url;
  if (side === "b") dataKind.value = source.kind;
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
async function checkStream(url: string, referer = ""): Promise<string> {
  if (!/^https?:\/\//i.test(url)) {
    return "先把地址填成 m3u8 / flv，或直接粘 B 站、企鹅、央视的页面链接。";
  }
  // flv 直接交给 mpegts.js：企鹅这类地址常常只能用一次，先探一下反而会让播放拿到 403。
  if (isFlv(url) || /\.(mp4|webm|ogv)(\?|$)/i.test(url)) return "";
  try {
    const res = await fetch(proxied(url, referer), { cache: "no-store" });
    const text = (await res.text()).slice(0, 4000);
    if (!res.ok) {
      try {
        const body = JSON.parse(text) as { error?: string };
        return body.error ?? `HTTP ${res.status}`;
      } catch {
        return `HTTP ${res.status}`;
      }
    }
    if (/^#EXTM3U/m.test(text.trim())) return "";
    if (/<html|<!doctype/i.test(text)) return "返回的是网页而不是 m3u8：这个地址可能要先登录，或页面上没有直出的流。";
    return `返回内容不是 m3u8（${res.headers.get("content-type") || "未知类型"}）`;
  } catch (e) {
    return `拉取失败：${String((e as Error)?.message ?? e)}`;
  }
}

/** 把网页地址解析成 m3u8/flv：B 站房间号、直播间链接、普通页面都交给服务端。 */
async function resolveUrl(raw: string, fresh = false): Promise<{ url: string; referer: string }> {
  const direct = /\.m3u8?(\?|$)/i.test(raw) || /\.(mp4|webm|ogv|flv)(\?|$)/i.test(raw);
  if (direct) return { url: raw, referer: "" };
  if (!/^https?:\/\//i.test(raw) && !/^\d{2,}$/.test(raw)) return { url: raw, referer: "" };
  const res = await fetch(`/f1/resolve?url=${encodeURIComponent(raw)}${fresh ? "&fresh=1" : ""}`);
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; referer?: string };
  if (!res.ok || !body.url) throw new Error(body.error ?? `解析失败（HTTP ${res.status}）`);
  return { url: body.url, referer: body.referer ?? "" };
}

async function attach(side: Side, opts: { fresh?: boolean; retried?: boolean } = {}) {
  if (side === "b" && dataKind.value === "web") {
    openDataPage();
    return;
  }
  const raw = sides[side].url.trim();
  const v = videoOf(side);
  if (!v) return;
  teardown(side);
  const current = generation[side];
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
    const resolved = await resolveUrl(raw, opts.fresh);
    if (stale()) return;
    url = resolved.url;
    referer = resolved.referer;
  } catch (e) {
    if (stale()) return;
    sides[side].status = "error";
    sides[side].note = String((e as Error)?.message ?? e);
    return;
  }

  sides[side].note = "正在检查播放列表…";
  const problem = await checkStream(url, referer);
  if (stale()) return;
  if (problem) {
    sides[side].status = "error";
    sides[side].note = problem;
    return;
  }
  sides[side].note = "";

  const src = proxied(url, referer);
  if (/\.(mp4|webm|ogv)(\?|$)/i.test(url)) {
    v.src = src;
    v.volume = sides[side].volume / 100;
    v.muted = sides[side].volume === 0;
    void v.play().then(
      () => (sides[side].status = "playing"),
      () => (sides[side].status = "paused"),
    );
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
    v.volume = sides[side].volume / 100;
    v.muted = sides[side].volume === 0;
    void v.play().then(
      () => (sides[side].status = "playing"),
      () => (sides[side].status = "paused"),
    );
    return;
  }

  if (!Hls.isSupported()) {
    v.src = src;
    v.volume = sides[side].volume / 100;
    v.muted = sides[side].volume === 0;
    void v.play().catch(() => (sides[side].status = "paused"));
    return;
  }

  const hls = new Hls({ lowLatencyMode: true, backBufferLength: 30, maxBufferLength: 30 });
  setHls(side, hls);
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    if (stale()) return;
    v.volume = sides[side].volume / 100;
    v.muted = sides[side].volume === 0;
    void v.play().then(
      () => (sides[side].status = "playing"),
      () => (sides[side].status = "paused"),
    );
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

function onVolume(side: Side, e: Event) {
  const v = videoOf(side);
  const value = Number((e.target as HTMLInputElement).value);
  sides[side].volume = value;
  if (!v) return;
  v.volume = Math.min(1, Math.max(0, value / 100));
  v.muted = value === 0;
}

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
    localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, a: sides.a.url, b: sides.b.url, bKind: dataKind.value }));
  } catch {
    /* ignore */
  }
};
watch(() => [sides.a.url, sides.b.url, dataKind.value], persist);

const playBoth = () => {
  void attach("a");
  void attach("b");
  persist();
};

// 示例源接口（/f1/demo）保留给调试用，界面上不再放按钮。
/** 只暂停/继续指定的一路，按钮状态跟随该路的媒体事件。 */
const togglePause = (side: Side) => {
  const v = videoOf(side);
  if (!v || !["playing", "paused"].includes(sides[side].status)) return;
  if (v.paused) void v.play().catch(() => (sides[side].status = "paused"));
  else v.pause();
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
  if (soloSide.value) {
    // 放大一条时把另一条暂停，省得两路都在后台解码。
    const other: Side = soloSide.value === "a" ? "b" : "a";
    videoOf(other)?.pause();
  }
};

// ---- 分隔条拖拽
let drag: { x: number; w: number } | null = null;
function startDrag(e: PointerEvent) {
  const el = stageEl.value;
  if (!el) return;
  drag = { x: e.clientX, w: el.getBoundingClientRect().width };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  window.addEventListener("pointermove", onDrag);
  window.addEventListener("pointerup", endDrag, { once: true });
}
function onDrag(e: PointerEvent) {
  if (!drag) return;
  const pct = ((e.clientX - (stageEl.value?.getBoundingClientRect().left ?? 0)) / drag.w) * 100;
  ratio.value = Math.min(82, Math.max(18, Math.round(pct)));
}
function endDrag() {
  drag = null;
  window.removeEventListener("pointermove", onDrag);
}

const stageStyle = computed(() => {
  if (soloSide.value) return { gridTemplateColumns: "1fr" };
  if (layout.value === "stack") return { gridTemplateRows: "1fr 4px 1fr", gridTemplateColumns: "1fr" };
  if (layout.value === "half") return { gridTemplateColumns: "1fr 4px 1fr" };
  return { gridTemplateColumns: `${ratio.value}fr 4px ${100 - ratio.value}fr` };
});

const onKey = (e: KeyboardEvent) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, select, dialog")) return;
  if (e.key === "Escape") {
    if (soloSide.value) layout.value = "split";
    return;
  }
  if (e.key.toLowerCase() === "f") {
    e.preventDefault();
    // F 放大主画面，Shift+F 放大数据流。
    toggleSolo(e.shiftKey ? "b" : "a");
  }
};

onMounted(async () => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as { version?: number; a?: string; b?: string; bKind?: string };
    if (saved.version === 2) {
      if (typeof saved.a === "string" && saved.a) sides.a.url = saved.a;
      if (typeof saved.b === "string" && saved.b) sides.b.url = saved.b;
      if (saved.bKind === "web") dataKind.value = "web";
    }
  } catch {
    /* ignore */
  }
  // 支持 ?a=<地址>&b=<地址>&play=1 直接开播（分享 / 调试用）。
  const q = new URLSearchParams(location.search);
  if (q.get("a")) sides.a.url = q.get("a")!;
  if (q.get("b")) {
    sides.b.url = q.get("b")!;
    dataKind.value = q.get("bKind") === "web" ? "web" : "stream";
  }
  await nextTick();
  if (q.get("play") === "1") playBoth();
  ticker = window.setInterval(tick, 800);
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  window.clearInterval(ticker);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("pointermove", onDrag);
  teardown("a");
  teardown("b");
});
</script>

<template>
  <section class="page">
    <header class="head">
      <span class="ui-eyebrow">2026 SEASON · LIVE</span>
      <div class="head-row">
        <h1>直播</h1>
        <span class="ui-tag light">{{ dataKind === 'web' ? '直播 + 数据网页' : '双路同步' }}</span>
        <span v-if="dataKind !== 'web'" class="ui-tag light">净差 {{ netDiff > 0 ? "+" : "" }}{{ netDiff }}s</span>
        <span class="ui-tag light">拖动中间的分隔条可调大小</span>
      </div>
    </header>

    <div class="toolbar">
      <div class="layouts">
        <button
          v-for="l in LAYOUTS" :key="l.id" type="button" class="ui-chip"
          :class="{ on: layout === l.id }" @click="layout = l.id"
        >
          {{ l.label }}
        </button>
      </div>
      <div class="actions">
        <button type="button" class="ui-btn small" @click="toggleStageFull">
          <Icon name="expand" :size="14" />
          全屏
        </button>
        <button type="button" class="ui-btn primary small" @click="playBoth">
          <Icon name="play" :size="14" />
          {{ dataKind === 'web' ? '打开两路' : '开始同步' }}
        </button>
        <button type="button" class="ui-btn ghost small" @click="resetDelays">归零</button>
      </div>
    </div>

    <div ref="stageEl" class="stage" :style="stageStyle">
      <div v-show="layout !== 'solo-b'" class="pane">
        <div class="pane-head">
          <i class="lamp" :class="sides.a.status"></i>
          <b>主画面</b>
          <small>{{ STATUS_TEXT[sides.a.status] }}</small>
          <LiveSourcePicker side="a" :url="sides.a.url" kind="stream" @select="selectSource('a', $event)" />
          <button type="button" class="ui-btn small" @click="attach('a')">播放</button>
          <button type="button" class="ui-btn ghost small zoom" :title="soloSide === 'a' ? '还原' : '放大主画面'" @click="toggleSolo('a')">
            <Icon :name="soloSide === 'a' ? 'shrink' : 'expand'" :size="14" />
          </button>
        </div>
        <div class="screen">
          <video ref="videoA" playsinline @playing="sides.a.status = 'playing'" @pause="sides.a.status === 'playing' && (sides.a.status = 'paused')" />
          <div v-if="sides.a.status !== 'playing' && sides.a.status !== 'paused'" class="veil">
            <span>{{ STATUS_TEXT[sides.a.status] }}</span>
            <small>{{ sides.a.note || "选择来源后点播放" }}</small>
          </div>
        </div>
        <div class="pane-foot">
          <button
            type="button" class="ui-btn small"
            :disabled="sides.a.status !== 'playing' && sides.a.status !== 'paused'"
            :aria-label="sides.a.status === 'paused' ? '继续主画面' : '暂停主画面'"
            @click="togglePause('a')"
          >
            <Icon :name="sides.a.status === 'paused' ? 'play' : 'pause'" :size="14" />
            {{ sides.a.status === "paused" ? "继续" : "暂停" }}
          </button>
          <label class="vol">
            <Icon name="sound" :size="14" />
            <input
              class="ui-range" type="range" min="0" max="100" :value="sides.a.volume"
              :style="{ '--fill': `${sides.a.volume}%` }" @input="onVolume('a', $event)"
            />
          </label>
          <span class="delay">延迟 {{ sides.a.delay.toFixed(1) }}s</span>
          <div class="fine">
            <button type="button" class="ui-btn ghost small" @click="nudge('a', -1)">-1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('a', -0.1)">-0.1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('a', 0.1)">+0.1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('a', 1)">+1</button>
          </div>
          <input
            class="ui-range delay-range" type="range" min="0" max="30" step="0.1" :value="sides.a.delay"
            :style="{ '--fill': fillPct(sides.a.delay) }"
            @input="sides.a.delay = Number(($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>

      <div
        v-if="!soloSide" class="divider" role="separator" aria-label="调整两路大小"
        @pointerdown="startDrag" @dblclick="ratio = 62"
      ></div>

      <div v-show="layout !== 'solo-a'" class="pane">
        <div class="pane-head">
          <i class="lamp" :class="sides.b.status"></i>
          <b>数据流</b>
          <small>{{ dataKind === 'web' ? '数据网页' : STATUS_TEXT[sides.b.status] }}</small>
          <LiveSourcePicker side="b" :url="sides.b.url" :kind="dataKind" @select="selectSource('b', $event)" />
          <button type="button" class="ui-btn small" @click="attach('b')">{{ dataKind === 'web' ? '打开' : '播放' }}</button>
          <button type="button" class="ui-btn ghost small zoom" :title="soloSide === 'b' ? '还原' : '放大数据流'" @click="toggleSolo('b')">
            <Icon :name="soloSide === 'b' ? 'shrink' : 'expand'" :size="14" />
          </button>
        </div>
        <div class="screen">
          <video v-show="dataKind !== 'web'" ref="videoB" playsinline @playing="sides.b.status = 'playing'" @pause="sides.b.status === 'playing' && (sides.b.status = 'paused')" />
          <iframe v-if="dataKind === 'web' && webUrl" :key="webKey" :src="webUrl" title="实时数据网页" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" allow="fullscreen" />
          <div v-if="dataKind === 'web' ? !webUrl : sides.b.status !== 'playing' && sides.b.status !== 'paused'" class="veil">
            <span>{{ dataKind === 'web' ? '数据网页' : STATUS_TEXT[sides.b.status] }}</span>
            <small>{{ sides.b.note || (dataKind === 'web' ? '点击打开，在这里查看实时数据' : '选择来源后点播放') }}</small>
          </div>
        </div>
        <div v-if="dataKind === 'web'" class="pane-foot web-foot">
          <button type="button" class="ui-btn small" @click="openDataPage">刷新网页</button>
          <a v-if="webUrl" class="ui-btn ghost small" :href="webUrl" target="_blank" rel="noopener noreferrer">浏览器打开</a>
          <small>网页延迟请在网页内调整；若未显示，可用浏览器打开。</small>
        </div>
        <div v-else class="pane-foot">
          <button
            type="button" class="ui-btn small"
            :disabled="sides.b.status !== 'playing' && sides.b.status !== 'paused'"
            :aria-label="sides.b.status === 'paused' ? '继续数据流' : '暂停数据流'"
            @click="togglePause('b')"
          >
            <Icon :name="sides.b.status === 'paused' ? 'play' : 'pause'" :size="14" />
            {{ sides.b.status === "paused" ? "继续" : "暂停" }}
          </button>
          <label class="vol">
            <Icon name="sound" :size="14" />
            <input
              class="ui-range" type="range" min="0" max="100" :value="sides.b.volume"
              :style="{ '--fill': `${sides.b.volume}%` }" @input="onVolume('b', $event)"
            />
          </label>
          <span class="delay">延迟 {{ sides.b.delay.toFixed(1) }}s</span>
          <div class="fine">
            <button type="button" class="ui-btn ghost small" @click="nudge('b', -1)">-1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('b', -0.1)">-0.1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('b', 0.1)">+0.1</button>
            <button type="button" class="ui-btn ghost small" @click="nudge('b', 1)">+1</button>
          </div>
          <input
            class="ui-range delay-range" type="range" min="0" max="30" step="0.1" :value="sides.b.delay"
            :style="{ '--fill': fillPct(sides.b.delay) }"
            @input="sides.b.delay = Number(($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.head {
  flex: none;
  padding: 12px 20px 6px 16px;
}
.head-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 4px 0;
  flex-wrap: wrap;
}
.head h1 {
  font: 800 var(--fs-title)/1.1 var(--font);
}
.head p {
  font-size: var(--fs-label);
  font-weight: 600;
  max-width: 82ch;
}

.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 20px 8px 16px;
  flex-wrap: wrap;
}
.layouts,
.actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

/* 舞台：一整块，两路紧贴，中间只有一条可拖动的分隔条 */
.stage {
  flex: 1;
  min-height: 0;
  display: grid;
  gap: 0;
  margin: 0 20px 8px 16px;
  border-radius: var(--radius-l);
  overflow: hidden;
  background: var(--c-200);
  box-shadow: var(--shadow-paper);
}
.divider {
  background: var(--c-200);
  cursor: col-resize;
  touch-action: none;
}
.divider:hover {
  background: var(--c-400);
}
/* 整块播放区全屏时铺满屏幕。 */
.stage:fullscreen {
  margin: 0;
  border-radius: 0;
  background: #000;
  width: 100vw;
  height: 100vh;
}
.stage:fullscreen .pane-head,
.stage:fullscreen .pane-foot,
.stage:fullscreen .veil { display: none; }
.stage:fullscreen .pane { padding: 0; gap: 0; background: #000; }
.stage:fullscreen .screen { border-radius: 0; }
.stage:fullscreen .divider { background: #000; }

.pane {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  background: var(--surface);
}
.pane-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.pane-head b {
  font-size: var(--fs-body);
  font-weight: 800;
  white-space: nowrap;
}
.pane-head small {
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--ink-3);
  white-space: nowrap;
}
.pane-head .ui-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  font-size: var(--fs-label);
}
.zoom {
  width: 30px;
  padding: 0;
}
.lamp {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c-300);
  flex: none;
}
.lamp.playing {
  background: var(--ok);
  box-shadow: 0 0 0 3px rgba(47, 158, 104, 0.18);
}
.lamp.connecting {
  background: var(--warn);
}
.lamp.error {
  background: var(--bad);
}

.screen {
  position: relative;
  flex: 1;
  min-height: 0;
  border-radius: var(--radius-m);
  background: #000;
  overflow: hidden;
}
.screen video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #000;
  display: block;
}
.screen iframe { display: block; width: 100%; height: 100%; border: 0; background: #fff; }
.web-foot small { font-size: var(--fs-caption); color: var(--ink-3); line-height: 1.5; }
.veil {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  gap: 6px;
  padding: 16px;
  text-align: center;
  color: #d7d7db;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.82));
}
.veil span {
  font: 800 var(--fs-body)/1.2 var(--font);
}
.veil small {
  font-size: var(--fs-caption);
  font-weight: 600;
  color: #a6a6ad;
  line-height: 1.5;
  max-width: 44ch;
  margin: 0 auto;
}

.pane-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  flex-wrap: wrap;
}
.vol {
  order: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 104px;
  color: var(--ink-2);
}
.delay {
  order: 2;
  margin-left: auto;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-2);
  white-space: nowrap;
}
.fine {
  order: 3;
  display: flex;
  gap: 2px;
}
.fine .ui-btn {
  padding: 0 8px;
  height: 26px;
  font-size: var(--fs-caption);
}
.delay-range {
  order: 4;
  flex: 1 0 100%;
}

.tip {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 20px 12px 16px;
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
}
.tip code {
  font-family: var(--font-latin);
  background: var(--c-100);
  border-radius: var(--radius-s);
  padding: 1px 5px;
}

@container panel (max-width: 900px) {
  .stage {
    grid-template-columns: 1fr !important;
    grid-template-rows: 1fr 4px 1fr;
  }
  .divider {
    cursor: row-resize;
  }
}
</style>
