<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from '../ui/Icon.vue';

const props = defineProps<{ active: boolean; expanded: boolean }>();
const emit = defineEmits<{ 'update:expanded': [value: boolean] }>();
const TIMING_URL = 'https://app.formula1dashboard.com/live-timing/';
const bridge = window.ovp?.liveTiming;
const viewport = ref<HTMLElement>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const message = ref('');
const slow = ref(false);
const statusLabel = computed(() => !bridge ? '在浏览器中查看' : status.value === 'ready' ? '页面已打开' : status.value === 'error' ? '加载失败' : slow.value ? '连接耗时较长' : '正在打开页面');
let alive = true;
let stopState: (() => void) | undefined;
let stopExitExpanded: (() => void) | undefined;
let slowTimer: ReturnType<typeof setTimeout> | undefined;
let observer: ResizeObserver | undefined;

function startLoading() {
  status.value = 'loading';
  message.value = '';
  slow.value = false;
  clearTimeout(slowTimer);
  slowTimer = setTimeout(() => { if (alive && status.value === 'loading') slow.value = true; }, 20000);
}

function updateBounds() {
  if (!bridge || !viewport.value || !alive) return;
  const rect = viewport.value.getBoundingClientRect();
  bridge.setBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    visible: props.active && status.value === 'ready' && !document.hidden, expanded: props.expanded });
}

function refresh() {
  if (!bridge) return;
  startLoading();
  bridge.reload();
}

watch(() => [props.active, props.expanded, status.value], () => {
  // Hide immediately before a page transition, then measure the final layout.
  if (!props.active || status.value !== 'ready') bridge?.setBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
  void nextTick(updateBounds);
}, { flush: 'sync' });

onMounted(async () => {
  if (!bridge) return;
  stopExitExpanded = bridge.onExitExpanded(() => { if (alive) emit('update:expanded', false); });
  stopState = bridge.onState(state => {
    if (!alive) return;
    if (state.status === 'loading') startLoading();
    else {
      clearTimeout(slowTimer);
      status.value = state.status;
      message.value = state.message ?? '';
    }
  });
  observer = new ResizeObserver(updateBounds);
  if (viewport.value) observer.observe(viewport.value);
  window.addEventListener('resize', updateBounds);
  document.addEventListener('visibilitychange', updateBounds);
  startLoading();
  try {
    await bridge.open();
    updateBounds();
  } catch {
    if (!alive) return;
    clearTimeout(slowTimer);
    status.value = 'error';
    message.value = '暂时无法打开实时页面，请重试或在浏览器中查看。';
  }
});

onBeforeUnmount(() => {
  alive = false;
  clearTimeout(slowTimer);
  stopState?.();
  stopExitExpanded?.();
  observer?.disconnect();
  window.removeEventListener('resize', updateBounds);
  document.removeEventListener('visibilitychange', updateBounds);
  bridge?.close();
});
</script>

<template>
  <section class="timing-page" :class="{ expanded }" aria-label="实时计时">
    <header class="timing-header">
      <div class="heading">
        <span class="eyebrow">LIVE TIMING</span>
        <div class="title-line"><h1>实时</h1><span class="provider">Formula 1 Dashboard</span></div>
        <p>查看赛道上的排名、圈速与比赛动态</p>
      </div>
      <div class="timing-actions">
        <button v-if="bridge" class="ui-btn small" type="button" aria-label="刷新实时数据" @click="refresh"><Icon name="refresh" :size="16" /><span>刷新</span></button>
        <button v-if="bridge" class="ui-btn small" type="button" :aria-label="expanded ? '退出放大' : '放大实时数据'" :aria-pressed="expanded" @click="emit('update:expanded', !expanded)"><Icon :name="expanded ? 'shrink' : 'expand'" :size="16" /><span>{{ expanded ? '退出放大' : '放大' }}</span></button>
        <a class="ui-btn small" :href="TIMING_URL" target="_blank" rel="noopener noreferrer" aria-label="打开实时数据原站"><Icon name="forward" :size="16" /><span>打开原站</span></a>
      </div>
    </header>

    <div class="timing-surface">
      <div class="timing-toolbar">
        <span class="timing-status" :class="{ error: bridge && status === 'error', loading: bridge && status === 'loading' }" role="status"><i aria-hidden="true"></i>{{ statusLabel }}</span>
        <span class="source-label">app.formula1dashboard.com</span>
      </div>
      <div ref="viewport" class="timing-viewport" :aria-busy="!!bridge && status === 'loading'">
        <div v-if="!bridge" class="empty-state">
          <span class="timing-symbol"><Icon name="clock" :size="34" /></span>
          <h2>比赛动态，实时掌握</h2>
          <p>打开 Formula 1 Dashboard 查看实时计时。<br />使用桌面版，可直接在此页浏览。</p>
          <a class="ui-btn primary" :href="TIMING_URL" target="_blank" rel="noopener noreferrer">打开实时数据<Icon name="forward" :size="16" /></a>
        </div>
        <div v-else-if="status !== 'ready'" class="empty-state" :role="status === 'error' ? 'alert' : undefined">
          <span class="timing-symbol"><Icon :name="status === 'error' ? 'info' : 'clock'" :size="34" /></span>
          <h2>{{ status === 'error' ? '暂时无法打开实时数据' : slow ? '连接耗时较长' : '正在打开实时数据' }}</h2>
          <p>{{ status === 'error' ? message || '请检查网络连接后重试，或在浏览器中打开原站。' : slow ? '可以重新加载，或点击右上角「打开原站」继续查看。' : '正在连接 Formula 1 Dashboard…' }}</p>
          <button v-if="status === 'error' || slow" class="ui-btn primary" type="button" @click="refresh"><Icon name="refresh" :size="16" />重新加载</button>
        </div>
      </div>
    </div>
    <footer class="timing-footer"><span>数据来源 · Formula 1 Dashboard</span><span>比赛状态与更新频率以原站为准</span></footer>
  </section>
</template>

<style scoped>
.timing-page { height: 100%; min-width: 0; display: flex; flex-direction: column; gap: 14px; padding: 8px 24px 14px; }
.timing-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; flex: none; }
.heading { min-width: 0; }
.eyebrow { display: block; margin-bottom: 5px; color: var(--c-700); font: 700 10px/1.4 var(--font-latin); letter-spacing: .16em; }
.title-line { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
h1 { font-size: 26px; line-height: 1.3; }
.provider { color: var(--ink-2); font: 400 11px/1.6 var(--font-latin); }
.heading p { margin-top: 5px; color: var(--ink-3); font-size: 12px; }
.timing-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.timing-actions a { text-decoration: none; }
.timing-surface { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--c-100); border-radius: 12px; overflow: hidden; background: var(--surface); box-shadow: var(--shadow-paper); }
.timing-toolbar { flex: none; display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 36px; padding: 8px 14px; background: var(--surface); border-bottom: 1px solid var(--c-100); font-size: 11px; }
.timing-status { display: flex; align-items: center; gap: 7px; color: var(--ink-2); }
.timing-status i { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--c-500); }
.timing-status.loading i { background: var(--warn); }
.timing-status.error i { background: var(--bad); }
.source-label { color: var(--ink-3); font: 11px/1.5 system-ui, sans-serif; }
.timing-viewport { flex: 1; min-height: 0; position: relative; background: var(--surface); }
.empty-state { width: 100%; height: 100%; min-height: 0; overflow: auto; display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 24px; text-align: center; gap: 16px; }
.timing-symbol { display: grid; place-items: center; width: 72px; height: 72px; flex: none; color: var(--c-700); background: var(--c-50); border-radius: 22px; }
.empty-state h2 { font-size: 20px; }
.empty-state p { max-width: 420px; color: var(--ink-3); font-size: 13px; line-height: 1.9; overflow-wrap: anywhere; }
.empty-state a { text-decoration: none; }
.timing-footer { flex: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; color: var(--ink-3); font-size: 10px; }
.expanded .heading p, .expanded .eyebrow, .expanded .timing-footer { display: none; }
.expanded { gap: 10px; padding-top: 0; }
@container panel (max-width: 1100px) {
  .timing-page { padding-inline: 16px; gap: 10px; }
  .provider { display: none; }
}
@container panel (max-height: 700px) {
  .heading p, .eyebrow { display: none; }
  .timing-header { gap: 8px 12px; }
  h1 { font-size: 23px; }
  .timing-footer { font-size: 9px; }
}
@container panel (max-width: 650px) {
  .source-label { display: none; }
  .timing-page { padding-inline: 12px; }
  .empty-state { padding: 16px; }
  .empty-state h2 { font-size: 18px; }
}
</style>
