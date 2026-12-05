<script setup lang="ts">
// 换页挡板：两条横幅从侧边栏后面扫出来，cover() 结束时页面已隐藏，那是 MainPanel 换页的时刻；
// reveal() 接着把横幅带出画面右侧。
import { onBeforeUnmount, ref } from "vue";
import { EASE_IN_OUT as EASE } from "../ui/motion";
import { reducedMotion } from "../stores/env";

defineProps<{ title: string; label: string; opening?: boolean }>();

const LEFT = "translateX(-112%)";
const HOME = "translateX(0)";
const RIGHT = "translateX(112%)";
const OPEN = { revealMs: 180, lagMs: 0 };
const TURN = { revealMs: 420, lagMs: 44 };
const COVER_MS = 420;

const root = ref<HTMLElement>();
const under = ref<HTMLElement>();
const over = ref<HTMLElement>();
let held: Animation[] = [];
/** 每次合上都 +1，让标题的字母重新升起。 */
const take = ref(0);
let revealing = false;
let rewound = false;

const show = (visible: boolean) => {
  if (root.value) root.value.style.visibility = visible ? "visible" : "hidden";
};
/** 等动画跑完；窗口被挂起、标签页在后台时不触发 finished，所以再压一个超时兜底。 */
function settled(list: Animation[], timeout: number): Promise<unknown> {
  if (!list.length) return Promise.resolve();
  const done = Promise.allSettled(list.map((a) => a.finished));
  return Promise.race([done, new Promise((resolve) => setTimeout(resolve, timeout))]);
}
function sweep(first: HTMLElement, second: HTMLElement, from: string, to: string, duration: number, lag: number): Animation[] {
  return [first, second].map((el, i) =>
    el.animate([{ transform: from }, { transform: to }], { duration, delay: i * lag, easing: EASE, fill: "both" }),
  );
}

/** 面板刚打开的第一帧就处在遮挡状态。 */
function hold() {
  take.value++;
  show(true);
  held = [under.value!, over.value!].map((el) => el.animate([{ transform: HOME }], { duration: 0, fill: "forwards" }));
}

async function cover() {
  take.value++;
  show(true);
  held = sweep(under.value!, over.value!, LEFT, HOME, COVER_MS, TURN.lagMs);
  await settled(held, COVER_MS + 200);
}

/** rewind() 把横幅送回时返回 true，此时页面仍被遮着。 */
async function reveal(opening: boolean): Promise<boolean> {
  if (reducedMotion.value) {
    held.forEach((a) => a.cancel());
    held = [];
    show(false);
    return false;
  }
  const { revealMs, lagMs } = opening ? OPEN : TURN;
  const previous = held;
  held = sweep(over.value!, under.value!, HOME, RIGHT, revealMs, lagMs);
  previous.forEach((a) => a.cancel());
  revealing = true;
  rewound = false;
  await settled(held, revealMs + lagMs + 220);
  revealing = false;
  if (rewound) return true;
  held.forEach((a) => a.cancel());
  held = [];
  show(false);
  return false;
}

function rewind() {
  if (!revealing || rewound) return;
  rewound = true;
  held.forEach((a) => a.reverse());
}

onBeforeUnmount(() => held.forEach((animation) => animation.cancel()));

defineExpose({ hold, cover, reveal, rewind });
</script>

<template>
  <div ref="root" class="shutter" :class="{ opening }" aria-hidden="true">
    <div ref="under" class="band under"></div>
    <div ref="over" class="band over">
      <span :key="take" class="title">
        <b :aria-label="opening ? title : undefined">
          <img v-if="opening" class="startup-logo" src="/branding/overpitted-tire.svg?v=1.1.3" alt="" width="96" height="96" />
          <i v-for="(c, n) in [...(opening ? title.slice(1) : title)]" :key="n" :style="{ '--n': n }">{{ c }}</i>
        </b>
        <small v-if="label">{{ label }}</small>
      </span>
    </div>
  </div>
</template>

<style scoped>
.shutter {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}
/* 启动首帧就遮住界面，让品牌完整出现后再揭开。 */
.shutter.opening {
  z-index: 10;
  visibility: visible;
  pointer-events: auto;
}
.opening .band {
  transform: translateX(0);
}
.opening .title {
  left: 50%;
}
.opening .title b {
  align-items: center;
  font-size: clamp(32px, 8cqw, 112px);
}
.opening .title i {
  animation: none;
}
.startup-logo {
  width: .9em;
  height: .9em;
  flex-shrink: 0;
  margin-right: .02em;
}
.band {
  position: absolute;
  top: -2px;
  bottom: -2px;
  left: -8%;
  width: 116%;
  transform: translateX(-112%);
  will-change: transform;
}
.under {
  background: var(--c-200);
}
.over {
  background: var(--c-500);
  overflow: hidden;
}
.title {
  position: absolute;
  left: calc(50% + var(--side-w) / 2);
  top: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}
.title b {
  display: flex;
  font: 800 112px/0.9 var(--font-latin);
  letter-spacing: 0.01em;
  color: var(--on-accent);
}
.title i {
  display: block;
  font-style: normal;
  animation: letter-rise 420ms var(--ease-spring) calc(60ms + var(--n) * 24ms) both;
}
.title small {
  margin-top: 6px;
  font: 800 var(--fs-title) var(--font);
  color: var(--on-accent);
}
@keyframes letter-rise {
  0% {
    opacity: 0;
    transform: translateY(60%) scaleY(1.3);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .title i {
    animation: none;
  }
}
</style>
