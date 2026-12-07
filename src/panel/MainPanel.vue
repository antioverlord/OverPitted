<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { NAV, type PageId } from "../pages/pages";
import PageShutter from "./PageShutter.vue";
import Icon from "../ui/Icon.vue";
import { EASE_OUT, nextFrame, rise } from "../ui/motion";
import { useSlider } from "../ui/useSlider";
import { reducedMotion, viewport } from "../stores/env";
import { closePanel, isDesktop, ui } from "../stores/ui";
import { f1, probeSite } from "../stores/f1";
import { settleAll } from "../stores/predict";
import { availableCoins } from "../stores/gacha";
import { online, refreshOnline } from '../stores/multiplayer';
import { playPageTurn, preloadPageTurnSound } from '../ui/page-turn-sound';

const emit = defineEmits<{ minimize: []; ready: [] }>();
// Only the requested page loads during startup. Shared stores still initialize before interaction.
const pageLoaders = {
  news: () => import("../pages/NewsPage.vue"),
  schedule: () => import("../pages/SchedulePage.vue"),
  data: () => import("../pages/DataPage.vue"),
  profile: () => import("../pages/ProfilePage.vue"),
  live: () => import("../pages/LivePage.vue"),
  timing: () => import("../pages/TimingPage.vue"),
  predict: () => import("../pages/PredictPage.vue"),
  gacha: () => import("../pages/GachaPage.vue"),
  rank: () => import("../pages/RankPage.vue"),
  settings: () => import("../pages/SettingsPage.vue"),
  // The desktop build discards the entire administration dependency graph.
  admin: __OVP_DESKTOP__ ? null : () => import("../pages/AdminPage.vue"),
};
const NewsPage = defineAsyncComponent(pageLoaders.news);
const SchedulePage = defineAsyncComponent(pageLoaders.schedule);
const DataPage = defineAsyncComponent(pageLoaders.data);
const ProfilePage = defineAsyncComponent(pageLoaders.profile);
const LivePage = defineAsyncComponent(pageLoaders.live);
const TimingPage = defineAsyncComponent(pageLoaders.timing);
const PredictPage = defineAsyncComponent(pageLoaders.predict);
const GachaPage = defineAsyncComponent(pageLoaders.gacha);
const RankPage = defineAsyncComponent(pageLoaders.rank);
const SettingsPage = defineAsyncComponent(pageLoaders.settings);
const AdminPage = pageLoaders.admin && defineAsyncComponent(pageLoaders.admin);

// ---- 大小与位置：窗口化时 1180×780 以内，全屏时铺满视口。
const size = computed(() =>
  ui.fullscreen
    ? { w: viewport.value.w, h: viewport.value.h }
    : { w: Math.min(1180, viewport.value.w - 20), h: Math.min(780, viewport.value.h - 20) },
);
function clamp(p: { x: number; y: number }, box: { w: number; h: number }) {
  return {
    x: Math.min(Math.max(p.x, 0), Math.max(0, viewport.value.w - box.w)),
    y: Math.min(Math.max(p.y, 0), Math.max(0, viewport.value.h - box.h)),
  };
}
const pos = computed(() => {
  if (ui.fullscreen) return { x: 0, y: 0 };
  const centered = (viewport.value.w - size.value.w) / 2;
  return clamp(
    ui.panelX < 0
      ? { x: centered, y: (viewport.value.h - size.value.h) / 2 }
      : { x: ui.panelX, y: ui.panelY },
    size.value,
  );
});
const live = ref<{ x: number; y: number } | null>(null);
let drag: { px: number; py: number; x: number; y: number; id: number } | null = null;

function down(e: PointerEvent) {
  if (e.button !== 0 || ui.fullscreen || (e.target as HTMLElement).closest("button, input, a, select")) return;
  drag = { px: e.clientX, py: e.clientY, x: pos.value.x, y: pos.value.y, id: e.pointerId };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (drag && e.pointerId === drag.id) {
    live.value = clamp({ x: drag.x + e.clientX - drag.px, y: drag.y + e.clientY - drag.py }, size.value);
  }
}
function up(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null;
  if (live.value) {
    ui.panelX = live.value.x;
    ui.panelY = live.value.y;
  }
  live.value = null;
}

// ---- 换页
const shown = ref<PageId | null>(null);
const pageLoadFailed = ref(false);
const nextNav = computed(() => NAV.find((n) => n.id === ui.page) ?? NAV[0]!);
const shutter = ref<InstanceType<typeof PageShutter>>();
const body = ref<HTMLElement>();
const opening = ref(true);
const windowMaximized = ref(false);
const windowExpanded = computed(() => isDesktop ? windowMaximized.value : ui.fullscreen);
let stopMaximizedListener: (() => void) | undefined;
const turning = ref(false);
const timingExpanded = ref(false);
let alive = true;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const OPEN_TIMING = { dwell: 350, rise: 0 };
const TURN_TIMING = { dwell: 50, rise: 80 };

async function loadPage(target: PageId): Promise<boolean> {
  const loader = pageLoaders[target];
  if (!loader) return false;
  try {
    await loader();
    return true;
  } catch {
    return false;
  }
}
const reloadPage = () => location.reload();

async function settle(opening = false) {
  const { dwell, rise: riseDelay } = opening
    ? { ...OPEN_TIMING, dwell: reducedMotion.value ? 700 : OPEN_TIMING.dwell }
    : TURN_TIMING;
  while (alive) {
    const target = ui.page;
    const loaded = await loadPage(target);
    if (!alive) return;
    if (target !== ui.page) continue;
    const covered = performance.now();
    pageLoadFailed.value = !loaded;
    shown.value = target;
    await nextTick();
    await nextFrame();
    if (!alive) return;
    await pause(Math.max(0, dwell - (performance.now() - covered)));
    if (!alive) return;
    rise(body.value, body.value, riseDelay);
    if (!(await shutter.value?.reveal(opening))) return;
  }
}
async function turnPage() {
  if (turning.value) {
    if (ui.page !== shown.value) shutter.value?.rewind();
    return;
  }
  if (ui.page === shown.value) return;
  if (reducedMotion.value) {
    const target = ui.page;
    const loaded = await loadPage(target);
    if (alive && target === ui.page) {
      pageLoadFailed.value = !loaded;
      shown.value = target;
    }
    return;
  }
  turning.value = true;
  try {
    await shutter.value?.cover();
    await settle();
  } finally {
    turning.value = false;
  }
  if (alive && ui.page !== shown.value) void turnPage();
}
watch(() => ui.page, turnPage);
watch(() => ui.page, () => { timingExpanded.value = false; });

function selectPage(page: PageId) {
  if (ui.page === page) return;
  playPageTurn();
  ui.page = page;
}

// ---- 侧边栏滑块与入场
const navEl = ref<HTMLElement>();
const navThumb = ref<HTMLElement>();
useSlider(navEl, navThumb, () => ui.page);
const NAV_STEP_MS = 30;
function lightUp() {
  if (reducedMotion.value) return;
  navEl.value?.querySelectorAll<HTMLElement>("button").forEach((el, i) =>
    el.animate(
      [{ opacity: 0, transform: "translateX(-10px)" }, { opacity: 1, transform: "none" }],
      { duration: 320, delay: 90 + i * NAV_STEP_MS, easing: EASE_OUT, fill: "backwards" },
    ),
  );
}

// ---- 键盘
function onKey(e: KeyboardEvent) {
  if (opening.value) return;
  if ((e.target as HTMLElement | null)?.closest?.("dialog")) return;
  if (e.key === "Escape") {
    if (timingExpanded.value) {
      timingExpanded.value = false;
      e.preventDefault();
      return;
    }
    // 桌面版没有网页上的“打开面板”入口；隐藏面板会留下无法恢复的空窗口。
    if (!isDesktop) closePanel();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const n = Number(e.key);
  if (!Number.isInteger(n) || n < 1 || n > NAV.length) return;
  if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
  selectPage(NAV[n - 1]!.id);
}

onMounted(async () => {
  preloadPageTurnSound();
  window.addEventListener("keydown", onKey);
  if (window.ovp) {
    stopMaximizedListener = window.ovp.onMaximizedChange?.(value => { windowMaximized.value = value; });
    void window.ovp.isMaximized?.().then(value => { windowMaximized.value = value; });
  }
  // 打开面板先结一次：上一场跑完后没结算的预测在这里补发 Pitcoins。
  settleAll();
  turning.value = true;
  try {
    // Fetch the initial page while the native window is preparing its first frame.
    void loadPage(ui.page);
    await window.ovp?.whenVisible?.();
    if (!alive) return;
    await shutter.value?.hold();
    if (!alive) return;
    await settle(true);
  } finally {
    opening.value = false;
    turning.value = false;
  }
  if (alive) {
    lightUp();
    emit('ready');
  }
});
onBeforeUnmount(() => {
  alive = false;
  window.removeEventListener("keydown", onKey);
  stopMaximizedListener?.();
});

// ---- 顶栏：同步状态、Pitcoins、窗口化/全屏
const balance = availableCoins;
const management = computed(() => shown.value === 'admin');
const syncState = computed(() => management.value ? online.connected ? 'synced' : 'offline' : f1.sync.state);
const syncLabel = computed(() => management.value ? online.connected ? '预测服务已连接' : '预测服务未连接' : f1.sync.state === 'snapshot' ? '随包数据' : f1.sync.state === 'synced' ? '已同步' : f1.sync.state === 'offline' ? '未同步' : '检测中');
const syncTip = computed(() => {
  if (management.value) return online.connected ? '胡闹预测服务器已连接' : '点击重新连接预测服务器';
  if (f1.sync.state === 'snapshot') return f1.sync.detail;
  if (f1.sync.state === "synced") return `已连接 formula1.com（${f1.sync.ms} ms）· 点一下重新检测`;
  if (f1.sync.state === "offline") return "连不上 formula1.com，正在用随包数据快照 · 点一下重试";
  return "正在检测 formula1.com";
});
const checkConnection = () => management.value ? refreshOnline().catch(() => {}) : probeSite();
const toggleFullscreen = () => {
  if (window.ovp) {
    window.ovp.toggleMaximize();
    return;
  }
  ui.fullscreen = !ui.fullscreen;
  if (!ui.fullscreen) {
    ui.panelX = -1;
    ui.panelY = -1;
  }
};
const winMinimize = () => (window.ovp ? window.ovp.minimize() : emit("minimize"));
const winClose = () => (window.ovp ? window.ovp.close() : closePanel());
</script>

<template>
  <section
    class="panel" :class="{ full: ui.fullscreen }" role="dialog" aria-label="F1 面板"
    :style="{ width: `${size.w}px`, height: `${size.h}px`, left: `${(live ?? pos).x}px`, top: `${(live ?? pos).y}px` }"
  >
    <div class="frame" :style="{ width: `${size.w}px`, height: `${size.h}px` }">
      <span v-if="!ui.fullscreen" class="glow" aria-hidden="true"></span>

      <div class="face" :class="{ 'timing-expanded': shown === 'timing' && timingExpanded }">
      <div class="main" :inert="opening">
        <div class="topbar" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up">
          <button
            type="button" class="sync ui-btn ghost small" :class="syncState"
            :title="syncTip" :aria-label="syncLabel" @click="checkConnection"
          >
            <i class="lamp" :class="syncState" aria-hidden="true"></i>
            <b>{{ syncLabel }}</b>
          </button>
          <span class="wallet" aria-label="可用 Pitcoins">
            <Icon name="coin" :size="16" />
            <b>{{ balance.toLocaleString("en-US") }}</b>
          </span>
          <button type="button" class="win ui-btn ghost" title="最小化" aria-label="最小化" @click="winMinimize">
            <Icon name="minus" :size="16" />
          </button>
          <button
            type="button" class="win ui-btn ghost" :title="windowExpanded ? '还原' : '全屏'"
            :aria-label="windowExpanded ? '还原' : '全屏'" @click="toggleFullscreen"
          >
            <Icon :name="windowExpanded ? 'shrink' : 'expand'" :size="16" />
          </button>
          <button type="button" class="win ui-btn ghost" title="关闭" aria-label="关闭" @click="winClose">
            <Icon name="close" :size="16" />
          </button>
        </div>

        <main ref="body" class="body">
          <div v-if="pageLoadFailed" class="page-load-error" role="alert">
            <h2>页面加载失败</h2>
            <p>请重新加载，或从侧栏打开其他页面。</p>
            <button type="button" class="ui-btn primary" @click="reloadPage">重新加载</button>
          </div>
          <NewsPage v-else-if="shown === 'news'" />
          <SchedulePage v-else-if="shown === 'schedule'" />
          <LivePage v-else-if="shown === 'live'" />
          <TimingPage v-else-if="shown === 'timing'" v-model:expanded="timingExpanded" :active="ui.page === 'timing' && !opening && !turning" />
          <DataPage v-else-if="shown === 'data'" />
          <PredictPage v-else-if="shown === 'predict'" />
          <GachaPage v-else-if="shown === 'gacha'" />
          <RankPage v-else-if="shown === 'rank'" />
          <AdminPage v-else-if="shown === 'admin' && !isDesktop" />
          <ProfilePage v-else-if="shown === 'profile'" />
          <SettingsPage v-else-if="shown === 'settings'" />
        </main>
      </div>

      <PageShutter
        ref="shutter" :opening="opening"
        :title="opening ? 'OverPitted' : nextNav.en" :label="opening ? '' : nextNav.label"
      />

      <aside class="side" :inert="opening">
        <div class="logo" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up">
          <img class="logo-mark" src="/branding/overpitted-tire.svg?v=1.1.7" alt="OverPitted 粉色轮胎标志" width="64" height="64" draggable="false" />
          <span class="logo-word">OVERPITTED</span>
        </div>

        <nav ref="navEl" aria-label="主导航">
          <i ref="navThumb" class="nav-thumb" aria-hidden="true"></i>
          <button
            v-for="n in NAV" :key="n.id" type="button"
            :class="{ on: ui.page === n.id }" :aria-label="n.label"
            :aria-current="ui.page === n.id ? 'page' : undefined"
            @click="selectPage(n.id)"
          >
            <span class="nav-face" aria-hidden="true"></span>
            <Icon class="nav-icon" :name="n.icon" :size="20" />
            <b class="nav-label">{{ n.label }}</b>
          </button>
        </nav>
      </aside>

      <div class="panel-overlay"></div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.panel {
  --side-w: 168px;
  position: absolute;
  z-index: 40;
  box-sizing: border-box;
  font-family: var(--font);
  color: var(--ink);
}
/* 容器查询挂在 frame 上，按面板宽度决定侧栏窄版 / 文字缩放。 */
.frame {
  position: absolute;
  left: 0;
  top: 0;
  container: panel / size;
}
/* 全屏：没有投影、没有圆角，铺满视口。 */
.panel.full .frame {
  inset: 0;
}
.panel.full .face {
  border-radius: 0;
}
/* 桌面版是无边框窗口：全屏时顶栏和 LOGO 就是窗口的拖动区。 */
.panel.full .topbar,
.panel.full .logo {
  -webkit-app-region: drag;
}
.panel.full .topbar button,
.panel.full nav button {
  -webkit-app-region: no-drag;
}
.glow {
  position: absolute;
  inset: 24px 16px 10px 24px;
  background: rgba(0, 0, 0, 0.5);
  filter: blur(26px);
  will-change: transform;
}
.face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--surface);
  border-radius: var(--radius-l);
}
/* 深色主题下桌面也黑，给面板留一道细边，免得看不出边界。 */
:global([data-theme="dark"]) .face {
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}
.main {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: flex;
  flex-direction: column;
  background: var(--c-50);
}
.topbar {
  position: relative;
  z-index: 3;
  height: 46px;
  flex: none;
  margin-left: var(--side-w);
  padding-right: 8px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  cursor: grab;
  user-select: none;
}
.topbar:active {
  cursor: grabbing;
}

/* 同步状态：一颗灯 + 文字，点一下重新检测。 */
.sync {
  height: 28px;
  gap: 6px;
  margin-right: 6px;
  padding: 0 10px;
  color: var(--ink-2);
}
.sync b {
  font-size: var(--fs-label);
  font-weight: 800;
}
.sync.synced {
  color: var(--ok);
}
.sync.offline {
  color: var(--bad);
}
.lamp {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c-300);
  flex: none;
}
.lamp.synced {
  background: var(--ok);
  box-shadow: 0 0 0 3px rgba(47, 158, 104, 0.18);
}
.lamp.offline {
  background: var(--bad);
  box-shadow: 0 0 0 3px rgba(217, 72, 63, 0.16);
}

/* Pitcoins 余额 */
.wallet {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  margin-right: 6px;
  padding: 0 12px 0 8px;
  box-sizing: border-box;
  border-radius: var(--radius-key);
  background: var(--surface);
  box-shadow: var(--shadow-paper);
  color: var(--c-600);
  cursor: default;
}
.wallet .icon {
  color: var(--gold);
  flex: none;
}
.wallet b {
  min-width: 2ch;
  font: 800 18px/1 var(--font-latin);
  color: var(--ink);
}
.win {
  width: 32px;
  height: 32px;
  padding: 0;
}

.body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  margin-left: var(--side-w);
}
.page-load-error {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 24px;
  text-align: center;
}
.page-load-error h2 { font-size: 20px; }
.page-load-error p { color: var(--ink-2); }
.panel-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}
.panel-overlay > :deep(*) {
  pointer-events: auto;
}

/* 侧边栏：白 / 黑底，强调色只给选中项和悬停的那颗键。 */
.side {
  --focus: var(--ink);
  --thumb: var(--c-50);
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: var(--side-w);
  overflow: visible;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding-top: 22px;
  background: var(--surface);
  box-shadow: inset -1px 0 0 var(--c-100);
  user-select: none;
}
.logo {
  flex: none;
  width: 124px;
  margin-left: 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  cursor: grab;
}
.logo:active {
  cursor: grabbing;
}
.logo-mark {
  display: block;
  width: 64px;
  height: 64px;
  flex: none;
  object-fit: contain;
}
.logo-word {
  margin: 0;
  font: 800 10px/1.2 var(--font-latin);
  letter-spacing: 0.14em;
  color: var(--ink-2);
}

nav {
  --nav-seam: 12px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  /* Reserve space for both curved ends of the active highlight, including Settings. */
  padding-block: var(--nav-seam);
  margin-top: calc(20px - var(--nav-seam));
  margin-bottom: 0;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}
.nav-thumb {
  --seam: var(--nav-seam);
  position: absolute;
  left: 0;
  top: 0;
  opacity: 0;
  border-radius: var(--seam) 0 0 var(--seam);
  background: var(--thumb);
  transform-origin: 0 50%;
  will-change: transform;
}
.nav-thumb::before,
.nav-thumb::after {
  content: "";
  position: absolute;
  right: 0;
  width: var(--seam);
  height: var(--seam);
}
.nav-thumb::before {
  bottom: 100%;
  background: radial-gradient(circle at 0 0, transparent var(--seam), var(--thumb) calc(var(--seam) + 0.5px));
}
.nav-thumb::after {
  top: 100%;
  background: radial-gradient(circle at 0 100%, transparent var(--seam), var(--thumb) calc(var(--seam) + 0.5px));
}
nav button {
  position: relative;
  isolation: isolate;
  width: calc(100% - 12px);
  height: 44px;
  margin-left: 12px;
  flex: none;
  padding: 0 26px 0 14px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  background: none;
  color: var(--ink-2);
  font: inherit;
  cursor: pointer;
  transition: color var(--dur-base);
}
nav button:focus-visible {
  outline-offset: -3px;
}
nav button.on {
  --focus: var(--c-700);
  color: var(--c-700);
  cursor: default;
}
/* 悬停时浮起的是强调色的键，字跟着翻成键上的颜色。 */
nav button:not(.on):hover {
  color: var(--on-accent);
}
.nav-face {
  position: absolute;
  inset: 5px 12px 5px 0;
  z-index: -1;
  border-radius: var(--radius-key);
  background: linear-gradient(180deg, color-mix(in oklab, var(--c-400) 70%, #fff), var(--c-400));
  box-shadow: 0 3px 0 var(--c-600), var(--shadow-key);
  opacity: 0;
  transform: translateY(3px);
  transition:
    opacity var(--dur-fast),
    transform var(--dur-release) var(--ease-spring),
    box-shadow var(--dur-release) var(--ease-spring);
}
nav button:not(.on):hover .nav-face {
  opacity: 1;
  transform: translateY(-1px);
}
nav button:not(.on):active .nav-face {
  transform: translateY(2px);
  box-shadow: 0 0 0 var(--c-600), 0 1px 2px -1px rgba(var(--shadow-rgb), 0.2);
  transition-duration: var(--dur-press), var(--dur-press), var(--dur-press);
  transition-timing-function: ease-out;
}
.nav-icon,
.nav-label {
  transition: transform var(--dur-release) var(--ease-spring);
}
nav button:not(.on):hover > :not(.nav-face) {
  transform: translateY(-1px);
}
nav button:not(.on):active > :not(.nav-face) {
  transform: translateY(2px);
  transition-duration: var(--dur-press);
  transition-timing-function: ease-out;
}
.nav-label {
  flex: 1;
  min-width: 0;
  text-align: left;
  font: 800 16px/1 var(--font);
  white-space: nowrap;
}
nav button.on .nav-label {
  color: var(--c-700);
}

/* A wider timing canvas on smaller windows; all navigation remains reachable. */
.timing-expanded .side { visibility: hidden; }
.timing-expanded .topbar,
.timing-expanded .body { margin-left: 0; }

@container panel (max-width: 1100px) {
  .face {
    --side-w: 148px;
  }
  .logo {
    width: 104px;
    margin-left: 18px;
  }
  nav button {
    width: calc(100% - 8px);
    margin-left: 8px;
    gap: 8px;
    padding: 0 20px 0 10px;
  }
  .nav-face {
    right: 10px;
  }
}
@container panel (max-height: 700px) {
  .side {
    padding-top: 14px;
  }
  .logo-mark { width: 54px; height: 54px; }
  nav {
    margin-top: calc(14px - var(--nav-seam));
    gap: 3px;
  }
  nav button {
    height: 40px;
  }
}
@container panel (max-height: 620px) {
  nav button {
    height: 36px;
  }
}
</style>
