<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { DanmakuTimeline, type DanmakuMessage } from '../lib/live-danmaku-timeline';

const props = defineProps<{ roomUrl: string; enabled: boolean; playbackTime: number; paused: boolean }>();
const emit = defineEmits<{ state: [value: string]; messages: [value: DanmakuMessage[]] }>();
const timeline = new DanmakuTimeline();
const visible = ref<(DanmakuMessage & { lane: number; key: number; expires: number })[]>([]);
let serial = 0;
let controller: AbortController | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let lastPlaybackTime: number | undefined;
const laneFreeAt = Array(7).fill(0) as number[];
function stop() {
  controller?.abort(); controller = undefined; clearTimeout(retry);
  timeline.clear(); visible.value = []; laneFreeAt.fill(0);
  lastPlaybackTime = undefined;
}
function receive(data: string) {
  try {
    const message = JSON.parse(data);
    if (message.type === 'message') timeline.push(message);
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
  if (!props.enabled || props.paused) return;
  if (lastPlaybackTime !== undefined && (time < lastPlaybackTime - 1000 || time > lastPlaybackTime + 2500)) {
    visible.value = []; laneFreeAt.fill(0);
  }
  lastPlaybackTime = time;
  visible.value = visible.value.filter(m => m.expires > time);
  const incoming = timeline.advance(time, props.paused);
  if (incoming.length) emit('messages', incoming);
  for (const message of incoming) {
    const lane = laneFreeAt.findIndex(free => free <= time);
    if (lane === -1) break;
    // Leave ample space for long comments before another enters the same lane.
    laneFreeAt[lane] = time + Math.min(8000, 2400 + message.text.length * 120);
    visible.value.push({ ...message, lane, key: ++serial, expires: time + 8000 });
  }
});
onBeforeUnmount(() => { disposed = true; stop(); });
</script>

<template>
  <div v-if="enabled" class="danmaku-layer" :class="{ paused }" aria-hidden="true">
    <span v-for="message in visible" :key="message.key" class="danmaku-message"
      :style="{ top: (8 + message.lane * 7) + '%', color: message.color }">{{ message.text }}</span>
  </div>
</template>

<style scoped>
.danmaku-layer { position: absolute; inset: 0; z-index: 1; overflow: hidden; pointer-events: none; container-type: inline-size; }
.danmaku-message { position: absolute; left: 100%; white-space: nowrap; font: 700 clamp(16px, 2cqw, 25px)/1.5 var(--font); text-shadow: 0 1px 2px #000, 1px 0 2px #000, -1px 0 2px #000; animation: live-comment 8s linear forwards; will-change: transform; }
.paused .danmaku-message { animation-play-state: paused; }
@keyframes live-comment { to { transform: translateX(calc(-100cqw - 100%)); } }
@media (prefers-reduced-motion: reduce) { .danmaku-message { left: 5%; max-width: 90%; overflow: hidden; text-overflow: ellipsis; animation: live-comment-still 8s linear forwards; } @keyframes live-comment-still { 0%, 90% { opacity: 1; } 100% { opacity: 0; } } }
</style>
