<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { platformRoom } from '../lib/live-platforms.js';

const props = defineProps<{ side: LiveRoomSlot; url: string }>();
const chat = props.side === 'chat';
const id = crypto.randomUUID();
const room = platformRoom(props.url)!;
const bridge = window.ovp?.rooms;
const viewport = ref<HTMLElement>();
const state = ref<'loading' | 'ready' | 'error'>('loading');
let frame = 0;
let active = true;
let previous = '';
const unsubscribe = bridge?.onError(failedId => {
  if (failedId !== id) return;
  state.value = 'error';
  cancelAnimationFrame(frame);
});

// Page transitions and the draggable split can move the viewport without resizing it.
function measure() {
  if (!bridge || !active || !viewport.value) return;
  const bounds = viewport.value.getBoundingClientRect();
  // Native views sit above the DOM. Leave room for controls and edge hover targets.
  const overlay = viewport.value.closest('.overlay-mode:not(.controls-hidden)');
  const top = overlay?.querySelector('.toolbar')?.getBoundingClientRect().bottom ?? 0;
  const bottom = overlay?.querySelector('.control-dock')?.getBoundingClientRect().top ?? innerHeight;
  const x = Math.max(0, bounds.left), y = Math.max(top, bounds.top);
  const width = Math.min(innerWidth, bounds.right) - x, height = Math.min(bottom, bounds.bottom) - y;
  const visible = width > 0 && height > 0 && !document.hidden && !document.querySelector('dialog[open], [data-overlay]')
    && document.elementFromPoint(x + 2, y + height / 2)?.closest('.room-view') === viewport.value;
  const key = visible ? [x,y,width,height].map(Math.round).join(',') : 'hidden';
  if (previous !== key) {
    previous = key;
    bridge.bounds(props.side, id, visible ? { x,y,width,height } : null);
  }
  frame = requestAnimationFrame(measure);
}
onMounted(async () => {
  if (!bridge) return;
  const ok = await bridge.open(props.side, id, props.url).catch(() => false);
  if (!active || state.value === 'error') return;
  state.value = ok ? 'ready' : 'error';
  if (ok) measure();
});
onBeforeUnmount(() => {
  active = false;
  cancelAnimationFrame(frame);
  unsubscribe?.();
  bridge?.close(props.side, id);
});
</script>

<template>
  <div ref="viewport" class="room-view">
    <strong>{{ room.name }} · {{ chat ? '互动聊天' : '直播间' }}</strong>
    <span v-if="bridge && state === 'loading'">正在载入…</span>
    <span v-if="state === 'error'" role="alert">平台页面加载失败</span>
    <a :href="chat ? room.chat : room.url" target="_blank" rel="noopener noreferrer">在浏览器打开</a>
  </div>
</template>
<style scoped>
.room-view { position:absolute; inset:0; z-index:2; display:grid; place-content:center; justify-items:center; gap:12px; color:white; background:#121416; font-size:14px; }
.room-view a { color:#87ddce; }
</style>
