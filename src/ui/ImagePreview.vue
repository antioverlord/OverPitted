<script lang="ts">
export interface PreviewImage {
  src: string;
  name: string;
  year: number;
  kind: 'portrait' | 'logo' | 'image';
  background?: string;
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import Icon from './Icon.vue';

const dialog = ref<HTMLDialogElement>();
const picture = ref<PreviewImage>();
const failed = ref(false);
const headingId = useId();
const label = computed(() => picture.value?.kind === 'portrait' ? '车手头像' : picture.value?.kind === 'logo' ? '车队标志' : '图片');
let previousFocus: HTMLElement | undefined;
let alive = true;

async function open(image: PreviewImage, opener?: HTMLElement) {
  if (!image.src) return;
  previousFocus = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
  picture.value = { ...image };
  failed.value = false;
  await nextTick();
  if (alive && dialog.value && !dialog.value.open) dialog.value.showModal();
}
function restoreFocus() {
  const target = previousFocus;
  previousFocus = undefined;
  if (alive && target?.isConnected) target.focus({ preventScroll: true });
}
function close() { dialog.value?.close(); }
function closeBackdrop(event: MouseEvent) {
  const element = dialog.value;
  if (!element || event.target !== element) return;
  const bounds = element.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
}
defineExpose({ open, close });
onBeforeUnmount(() => { alive = false; dialog.value?.close(); previousFocus = undefined; });
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="image-preview" :aria-labelledby="headingId" @click="closeBackdrop"
      @keydown.esc.stop @cancel.prevent="close" @close="restoreFocus">
      <template v-if="picture">
        <header class="preview-heading">
          <div><span>{{ picture.year }} · {{ label }}</span><h2 :id="headingId">{{ picture.name }}</h2></div>
          <button type="button" class="ui-btn ghost small" aria-label="关闭图片预览" autofocus @click="close"><Icon name="close" :size="22" /></button>
        </header>
        <div class="preview-image" :class="picture.kind" :style="{ background: picture.background || 'var(--c-100)' }">
          <img v-if="!failed" :src="picture.src" :alt="`${picture.year} ${picture.name} ${label}`" @error="failed = true" />
          <p v-else class="preview-error" role="status">图片暂时无法加载，请关闭后重试。</p>
        </div>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
.image-preview { margin: auto; padding: 0; width: min(640px, calc(100vw - 40px)); max-width: calc(100vw - 40px); max-height: calc(100vh - 40px); border: 1px solid var(--c-200); border-radius: 16px; color: var(--ink); background: var(--surface); box-shadow: 0 24px 100px #0007; overflow: auto; }
.image-preview::backdrop { background: #080b16b8; backdrop-filter: blur(5px); }
.preview-heading { display: flex; justify-content: space-between; align-items: center; gap: 20px; padding: 16px 20px; }
.preview-heading span { color: var(--ink-3); font-size: 12px; }
.preview-heading h2 { margin: 4px 0 0; font-size: 20px; line-height: 1.3; overflow-wrap: anywhere; }
.preview-heading button { flex: none; }
.preview-image { min-height: 200px; height: min(600px, calc(100vh - 145px)); display: grid; place-items: center; padding: 20px; }
.preview-image img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.preview-image.logo { padding: 40px; }
.preview-error { max-width: 280px; padding: 18px; border-radius: 10px; background: var(--surface); color: var(--ink); font-size: 14px; text-align: center; }
@media (max-width: 500px) { .preview-heading { padding: 12px 14px; }.preview-heading h2 { font-size: 18px; }.preview-image, .preview-image.logo { padding: 16px; } }
</style>
