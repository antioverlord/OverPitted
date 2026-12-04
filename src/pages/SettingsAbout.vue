<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { checkLatestRelease, PROJECT_URL, RELEASES_URL, type UpdateResult } from '../data/app-updates';
import { legalDocuments } from '../data/legal';
import Icon from '../ui/Icon.vue';

const version = __OVP_VERSION__;
const checking = ref(false), error = ref(''), result = ref<UpdateResult>();
let request: AbortController | undefined;
let alive = true;
const updateMessage = computed(() => {
  if (checking.value) return '正在检查公开发布版本…';
  if (error.value) return error.value;
  const update = result.value;
  if (!update) return '';
  if (update.kind === 'unpublished') return '暂未找到公开发布版本。';
  if (update.kind === 'available') return `发现新版本 v${update.version}`;
  if (update.kind === 'ahead') return `当前版本高于公开发布版 v${update.version}。`;
  return '已是最新版本。';
});
const releaseLink = computed(() => result.value && result.value.kind !== 'unpublished' ? result.value.url : RELEASES_URL);
async function checkUpdates() {
  if (checking.value) return;
  const current = new AbortController();
  request = current;
  checking.value = true; error.value = ''; result.value = undefined;
  try {
    const update = await checkLatestRelease(version, current.signal);
    if (alive && request === current) result.value = update;
  } catch (reason) {
    if (alive && !current.signal.aborted) error.value = reason instanceof Error ? reason.message : '检查更新失败，请稍后重试。';
  } finally {
    if (alive && request === current) { checking.value = false; request = undefined; }
  }
}

const legalKey = ref<keyof typeof legalDocuments>('terms');
const legalDocument = computed(() => legalDocuments[legalKey.value]);
const legalDialog = ref<HTMLDialogElement>();
async function openLegal(key: keyof typeof legalDocuments) {
  legalKey.value = key;
  await nextTick();
  if (alive) { legalDialog.value?.showModal(); legalDialog.value?.querySelector('.legal-body')?.scrollTo(0, 0); }
}
function closeLegal() { legalDialog.value?.close(); }
function dismissBackdrop(event: MouseEvent) {
  const dialog = legalDialog.value;
  if (!dialog || event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeLegal();
}
onBeforeUnmount(() => { alive = false; request?.abort(); closeLegal(); });
</script>

<template>
  <section class="about" aria-labelledby="settings-about-title">
    <h2 id="settings-about-title" class="ui-label">关于</h2>
    <ul class="ui-group">
      <li class="ui-row version-row">
        <span>版本</span>
        <div class="ui-ctl"><b class="version">v{{ version }}</b><button type="button" class="ui-btn small" :disabled="checking" @click="checkUpdates"><Icon name="refresh" :size="14" :class="{ spinning: checking }" />{{ checking ? '检查中…' : '检查更新' }}</button></div>
        <div v-if="updateMessage" class="update-status" :class="{ error }" role="status" aria-live="polite">
          <span>{{ updateMessage }}</span>
          <a v-if="!checking && (error || result?.kind === 'available' || result?.kind === 'unpublished')" class="ui-btn ghost small" :href="releaseLink" target="_blank" rel="noopener noreferrer">{{ result?.kind === 'available' ? '查看更新' : '查看发布页' }}<Icon name="forward" :size="13" /></a>
        </div>
      </li>
      <li class="ui-row"><span>项目主页</span><div class="ui-ctl"><a class="ui-btn small" :href="PROJECT_URL" target="_blank" rel="noopener noreferrer">GitHub 仓库<Icon name="forward" :size="14" /></a></div></li>
      <li class="ui-row"><span>协议与隐私</span><div class="ui-ctl legal-actions"><button type="button" class="ui-btn small" @click="openLegal('terms')">用户协议</button><button type="button" class="ui-btn small" @click="openLegal('privacy')">隐私政策</button></div></li>
    </ul>

    <dialog ref="legalDialog" class="legal-dialog" aria-labelledby="legal-dialog-title" @click="dismissBackdrop" @keydown.esc.stop @cancel.prevent="closeLegal">
      <header class="legal-head"><div><span class="ui-eyebrow">OVERPITTED</span><h2 id="legal-dialog-title">{{ legalDocument.title }}</h2></div><button type="button" class="ui-btn ghost small" :aria-label="`关闭${legalDocument.title}`" autofocus @click="closeLegal"><Icon name="close" :size="20" /></button></header>
      <div class="legal-body ui-scroll" tabindex="0">
        <section v-for="section in legalDocument.sections" :key="section.heading"><h3>{{ section.heading }}</h3><p>{{ section.body }}</p></section>
      </div>
      <footer class="legal-foot"><button type="button" class="ui-btn primary small" @click="closeLegal">关闭</button></footer>
    </dialog>
  </section>
</template>

<style scoped>
.ui-row > span { flex: none; }
.ui-ctl { width: auto; flex: 1; min-width: 0; justify-content: flex-end; gap: 10px; }
a.ui-btn { text-decoration: none; }
.version { font: 800 var(--fs-body)/1 var(--font-latin); }
.version-row { flex-wrap: wrap; row-gap: 8px; }
.update-status { flex-basis: 100%; display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; font-size: var(--fs-caption); color: var(--ink-3); padding: 4px 0; }
.update-status.error { color: var(--bad); }
.legal-actions { flex-wrap: wrap; }
.spinning { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.legal-dialog { margin: auto; padding: 0; border: 0; border-radius: var(--radius-l); width: min(620px, calc(100vw - 40px)); max-height: calc(100vh - 48px); color: var(--ink); background: var(--surface); box-shadow: 0 24px 100px #0006; }
.legal-dialog[open] { display: flex; flex-direction: column; }
.legal-dialog::backdrop { background: #080b16a6; backdrop-filter: blur(5px); }
.legal-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 24px 16px; flex: none; border-bottom: 1px solid var(--c-100); }
.legal-head h2 { font-size: 22px; margin: 5px 0 0; }
.legal-body { min-height: 0; overflow: auto; padding: 4px 24px 20px; }
.legal-body section { margin-top: 20px; }
.legal-body h3 { font-size: var(--fs-body); margin: 0 0 8px; }
.legal-body p { margin: 0; color: var(--ink-2); font-size: var(--fs-body); line-height: 1.8; white-space: pre-line; overflow-wrap: anywhere; }
.legal-foot { flex: none; display: flex; justify-content: flex-end; padding: 14px 24px 20px; border-top: 1px solid var(--c-100); }
@media (max-width: 520px) { .ui-row { gap: 10px; padding-inline: 12px; } .ui-ctl { gap: 8px; } .legal-head { padding-inline: 18px; } .legal-body { padding-inline: 18px; } }
@media (prefers-reduced-motion: reduce) { .spinning { animation: none; } }
</style>
