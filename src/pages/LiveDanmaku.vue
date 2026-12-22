<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { DanmakuTimeline, type DanmakuMessage } from '../lib/live-danmaku-timeline';

const props = withDefaults(defineProps<{
  roomUrl: string; enabled: boolean; floating: boolean; playbackTime: number; paused: boolean;
  area?: number; fontSize?: number; speed?: number; opacity?: number;
}>(), { area: 50, fontSize: 24, speed: 1, opacity: 100 });
const emit = defineEmits<{ state: [value: string]; messages: [value: DanmakuMessage[]] }>();
const timeline = new DanmakuTimeline();
type FloatingComment = DanmakuMessage & { lane: number; key: number; x: number; width: number; age: number };
const visible = shallowRef<FloatingComment[]>([]);
const layer = ref<HTMLElement>();
const elements = new Map<number, HTMLElement>();
const reducedMotion = ref(false);
const bounded = (value: number, fallback: number, min: number, max: number) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const settings = computed(() => ({
  area: bounded(props.area, 50, 25, 100), fontSize: bounded(props.fontSize, 24, 14, 40),
  speed: bounded(props.speed, 1, 0.5, 2), opacity: bounded(props.opacity, 100, 10, 100),
}));
const lineHeight = computed(() => Math.ceil(settings.value.fontSize * 1.5));
const layerStyle = computed(() => ({ height: `${settings.value.area}%`, fontSize: `${settings.value.fontSize}px`, lineHeight: `${lineHeight.value}px`, opacity: settings.value.opacity / 100 }));
const inset = 4;
const horizontalGap = 32;
let width = 0, height = 0;
let resizeObserver: ResizeObserver | undefined;
let motionPreference: MediaQueryList | undefined;
let animationFrame = 0;
let lastFrame: number | undefined;
let serial = 0;
let controller: AbortController | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let lastPlaybackTime: number | undefined;
const laneCount = () => Math.max(0, Math.floor((height - inset * 2) / lineHeight.value));
function clearVisible() { visible.value = []; elements.clear(); }
function measure(comment: FloatingComment) {
  const element = elements.get(comment.key);
  // scrollWidth also measures the full string in reduced-motion ellipsis mode.
  return element ? element.scrollWidth : comment.width;
}
function availableLane(comment: FloatingComment, lanes: FloatingComment[][]): number {
  const fits = (lane: number) => !lanes[lane].some(other => reducedMotion.value ||
    (comment.x < other.x + other.width + horizontalGap && comment.x + comment.width + horizontalGap > other.x));
  if (comment.lane >= 0 && comment.lane < lanes.length && fits(comment.lane)) return comment.lane;
  return lanes.findIndex((_, index) => fits(index));
}
function reflow() {
  if (!layer.value) return;
  width = layer.value.clientWidth; height = layer.value.clientHeight;
  const lanes = Array.from({ length: laneCount() }, () => [] as FloatingComment[]);
  // Existing horizontal positions remain unchanged, including when paused.
  // Reassign vertical tracks after font/size changes, hiding excess whole lines.
  for (const comment of [...visible.value].sort((a, b) => a.x - b.x || a.key - b.key)) {
    comment.width = measure(comment);
    comment.lane = availableLane(comment, lanes);
    if (comment.lane >= 0) lanes[comment.lane].push(comment);
  }
  visible.value = [...visible.value];
}
function addComments(incoming: DanmakuMessage[]) {
  if (document.hidden || !layer.value || !width || !laneCount()) return;
  const lanes = Array.from({ length: laneCount() }, () => [] as FloatingComment[]);
  for (const comment of visible.value) if (comment.lane >= 0 && comment.lane < lanes.length) lanes[comment.lane].push(comment);
  const added: FloatingComment[] = [];
  for (const message of incoming) {
    // Every moving comment shares a velocity, so a following comment cannot
    // catch a longer one. Actual measured widths refine admission next render.
    const comment = { ...message, lane: -1, key: ++serial, x: width, width: message.text.length * settings.value.fontSize, age: 0 };
    comment.lane = availableLane(comment, lanes);
    if (comment.lane < 0) continue;
    lanes[comment.lane].push(comment); added.push(comment);
  }
  if (added.length) { visible.value = [...visible.value, ...added]; void nextTick(reflow); }
}
function animate(now: number) {
  const elapsed = lastFrame === undefined ? 0 : Math.min(64, Math.max(0, now - lastFrame));
  lastFrame = now;
  if (props.enabled && !props.paused && !document.hidden) {
    const progress = elapsed * settings.value.speed;
    const distance = Math.max(60, width / 8) * progress / 1000;
    const survivors: FloatingComment[] = [];
    for (const comment of visible.value) {
      comment.age += progress;
      if (!reducedMotion.value) {
        comment.x -= distance;
        const element = elements.get(comment.key);
        if (element) element.style.transform = `translate3d(${comment.x}px, 0, 0)`;
      }
      // Retire by the actual trailing edge; speed changes never restart an
      // animation or leave a separate expiration clock running ahead of it.
      if (reducedMotion.value ? comment.age < 8000 : comment.x + comment.width > 0) survivors.push(comment);
    }
    if (survivors.length !== visible.value.length) { visible.value = survivors; reflow(); }
  }
  animationFrame = requestAnimationFrame(animate);
}
function resetFrameClock() { lastFrame = undefined; }
function onVisibilityChange() {
  resetFrameClock();
  // Playback/timeline delivery can continue while rAF is suspended. Never
  // retain those old screen positions or replay background comments on return.
  if (document.hidden) clearVisible();
}
function syncMotionPreference() { reducedMotion.value = motionPreference?.matches ?? false; resetFrameClock(); void nextTick(reflow); }
function stop() {
  controller?.abort(); controller = undefined; clearTimeout(retry);
  timeline.clear(); clearVisible(); resetFrameClock();
  lastPlaybackTime = undefined;
}
function receive(data: string) {
  try {
    const message = JSON.parse(data);
    if (message.type === 'message' && typeof message.text === 'string' && message.text.trim()) {
      emit('messages', [message]);
      if (props.floating) timeline.push(message);
    }
    if (message.type === 'status') {
      const states: Record<string, string> = { connecting: '连接弹幕中', connected: '弹幕已连接', reconnecting: '弹幕重连中', unsupported: '此来源暂无弹幕', error: '弹幕连接失败' };
      emit('state', message.message || states[message.state] || '等待弹幕');
    }
  } catch { /* Ignore malformed frames; all displayed text uses Vue escaping. */ }
}
async function connect() {
  if (disposed || !props.enabled) return;
  const active = new AbortController(); controller = active;
  const current = () => !disposed && !active.signal.aborted && controller === active;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  emit('state', '连接弹幕中');
  try {
    const response = await fetch(`/f1/danmaku?url=${encodeURIComponent(props.roomUrl)}`, { signal: active.signal });
    if (!current()) return;
    if (!response.ok || !response.body) throw new Error('无法连接弹幕');
    reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
    while (current()) {
      const chunk = await reader.read();
      if (!current()) break;
      if (chunk.done) { emit('state', '弹幕暂时断开，正在重连'); break; }
      buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r/g, '');
      if (buffer.length > 256_000) throw new Error('弹幕数据异常');
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (data) receive(data);
      }
    }
  } catch { if (current()) emit('state', '弹幕暂时断开，正在重连'); }
  finally { try { await reader?.cancel(); } catch { /* The request may already be aborted. */ } reader?.releaseLock(); }
  if (current() && props.enabled) retry = setTimeout(connect, 5000);
}
watch(() => [props.roomUrl, props.enabled], () => { stop(); emit('messages', []); if (props.enabled) void connect(); else emit('state', '弹幕已关闭'); }, { immediate: true });
watch(() => props.playbackTime, time => {
  if (!props.enabled || !props.floating || props.paused) return;
  if (lastPlaybackTime !== undefined && (time < lastPlaybackTime - 1000 || time > lastPlaybackTime + 2500)) {
    clearVisible();
  }
  lastPlaybackTime = time;
  const incoming = timeline.advance(time, props.paused);
  addComments(incoming);
});
watch(() => props.floating, () => { timeline.clear(); clearVisible(); lastPlaybackTime = undefined; });
watch(layer, element => {
  resizeObserver?.disconnect();
  if (element) { resizeObserver?.observe(element); reflow(); }
}, { flush: 'post' });
watch([() => settings.value.area, () => settings.value.fontSize], () => { void nextTick(reflow); });
watch([() => props.paused, () => settings.value.speed], resetFrameClock, { flush: 'sync' });
onMounted(() => {
  resizeObserver = new ResizeObserver(reflow);
  if (layer.value) { resizeObserver.observe(layer.value); reflow(); }
  motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  motionPreference.addEventListener('change', syncMotionPreference);
  syncMotionPreference();
  document.addEventListener('visibilitychange', onVisibilityChange);
  onVisibilityChange();
  document.fonts?.addEventListener('loadingdone', reflow);
  animationFrame = requestAnimationFrame(animate);
});
onBeforeUnmount(() => {
  disposed = true; stop(); cancelAnimationFrame(animationFrame); resizeObserver?.disconnect();
  motionPreference?.removeEventListener('change', syncMotionPreference);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  document.fonts?.removeEventListener('loadingdone', reflow);
});
</script>

<template>
  <div v-if="enabled && floating" ref="layer" class="danmaku-layer" :class="{ paused, 'reduced-motion': reducedMotion }" :style="layerStyle" aria-hidden="true">
    <span v-for="message in visible" :key="message.key" class="danmaku-message"
      :ref="element => { if (element) elements.set(message.key, element as HTMLElement); else elements.delete(message.key); }"
      :style="{ top: `${inset + message.lane * lineHeight}px`, color: message.color, visibility: message.lane < 0 ? 'hidden' : 'visible', transform: `translate3d(${message.x}px, 0, 0)` }">{{ message.text }}</span>
  </div>
</template>

<style scoped>
.danmaku-layer { position: absolute; top: 0; left: 0; width: 100%; z-index: 1; overflow: hidden; pointer-events: none; font-family: var(--font); font-weight: 700; }
.danmaku-message { position: absolute; left: 0; white-space: nowrap; font: inherit; text-shadow: 0 1px 2px #000, 1px 0 2px #000, -1px 0 2px #000; will-change: transform; }
.reduced-motion .danmaku-message { left: 8px; max-width: calc(100% - 16px); overflow: hidden; text-overflow: ellipsis; transform: none !important; will-change: auto; }
</style>
