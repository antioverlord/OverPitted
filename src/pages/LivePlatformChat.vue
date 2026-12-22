<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
const props = defineProps<{ url:string; name:string; suspended?:boolean }>();
const bridge = window.ovp?.platformChat;
const host = ref<HTMLElement>();
const state = ref<'loading'|'ready'|'error'>('loading');
let current = '', frame = 0, lastBounds = '';
const unsubscribe = bridge?.onState((id, value) => { if (id === current) state.value = value; });
function close() {
  cancelAnimationFrame(frame);
  if (current) bridge?.close(current);
  current = lastBounds = '';
}
function position(id:string) {
  if (id !== current || !host.value || !bridge) return;
  const {x,y,width,height} = host.value.getBoundingClientRect();
  const visible = !props.suspended && !document.hidden && width > 0 && height > 0 && host.value.contains(document.elementFromPoint(x+width/2,y+height/2));
  const key = visible ? [x,y,width,height].map(Math.round).join(',') : 'hidden';
  if (key !== lastBounds) { lastBounds = key; bridge.bounds(id, visible ? {x,y,width,height} : null); }
  frame = requestAnimationFrame(() => position(id));
}
async function open() {
  close(); state.value = 'loading';
  if (!bridge || props.suspended) return;
  const id = current = crypto.randomUUID();
  const ok = await bridge.open(id, props.url).catch(() => false);
  if (id !== current) return;
  if (!ok) state.value = 'error';
  else position(id);
}
watch(() => [props.url,props.suspended], open, { immediate:true, flush:'post' });
onBeforeUnmount(() => { close(); unsubscribe?.(); });
</script>
<template>
  <section class="platform-chat">
    <div class="platform-tools"><span>{{ name }}聊天室</span><button :disabled="!bridge" @click="bridge?.login(current)">平台登录</button><button :disabled="!bridge" @click="open">刷新</button></div>
    <div ref="host" class="platform-host" aria-label="平台聊天室">
      <p v-if="!bridge">桌面版可在此登录、发言和使用平台表情</p>
      <p v-else-if="state === 'loading'">正在连接{{ name }}聊天室…</p>
      <p v-else-if="state === 'error'">聊天室暂时无法加载，请刷新重试</p>
    </div>
  </section>
</template>
<style scoped>
.platform-chat{display:flex;flex:1;flex-direction:column;min-height:0}
.platform-tools{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--c-100);font-size:11px;color:var(--ink-3)}
.platform-tools span{flex:1}.platform-tools button{border:0;border-radius:5px;padding:5px;background:var(--c-50);color:var(--ink);cursor:pointer;font-size:11px}
.platform-host{position:relative;flex:1;min-height:0;background:white}.platform-host p{position:absolute;inset:0;display:grid;place-content:center;padding:20px;text-align:center;color:var(--ink-3);line-height:1.8}
</style>
