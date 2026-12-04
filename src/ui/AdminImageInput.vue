<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '../stores/multiplayer';
import { resolveServerImage } from '../stores/card-catalog';
const props = withDefaults(defineProps<{ modelValue: string; adminKey: string; disabled?: boolean; label?: string }>(), { label: '图片' });
const emit = defineEmits<{ 'update:modelValue': [value: string]; unauthorized: []; busy: [value:boolean] }>();
const uploading = ref(false), error = ref('');
let alive = true;
onBeforeUnmount(() => { alive = false; if (uploading.value) emit('busy', false); });
const preview = computed(() => resolveServerImage(props.modelValue));
const imageFailed = ref(false);
watch(preview, () => { imageFailed.value = false; });
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  if (props.disabled || uploading.value) { input.value = ''; return; }
  const file = input.files?.[0];
  if (!file) return;
  error.value = '';
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 2 * 1024 * 1024) { error.value = '请选择不超过 2 MB 的 PNG、JPEG、WebP 或 GIF 图片。'; input.value = ''; return; }
  uploading.value = true; emit('busy', true);
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('读取图片失败')); reader.readAsDataURL(file); });
    const result = await api<{url:string}>('/admin/media', 'POST', { dataUrl }, props.adminKey);
    if (alive) emit('update:modelValue', result.url);
  } catch (reason) {
    if (!alive) return;
    error.value = reason instanceof Error ? reason.message : '上传失败';
    if ((reason as {status?:number})?.status === 401) emit('unauthorized');
  } finally { uploading.value = false; input.value = ''; if (alive) emit('busy', false); }
}
</script>
<template>
  <div class="image-editor">
    <label><span>{{ label }}</span><input class="ui-input" type="text" :aria-label="`${label}地址`" :value="modelValue" placeholder="HTTPS 图片地址，或上传本地图片" :disabled="disabled || uploading" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" /></label>
    <div class="image-actions"><label class="ui-btn small upload" :class="{ disabled: disabled || uploading }">{{ uploading ? '上传中…' : '上传图片' }}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" :aria-label="`上传${label}`" :disabled="disabled || uploading" @change="upload" /></label><button type="button" class="ui-btn ghost small" :disabled="disabled || uploading || !modelValue" @click="emit('update:modelValue','')">清除图片</button><small>PNG / JPEG / WebP / GIF · ≤ 2 MB</small></div>
    <img v-if="preview && !imageFailed" :src="preview" :alt="`${label}预览`" referrerpolicy="no-referrer" @error="imageFailed = true" />
    <p v-if="imageFailed" role="status">图片预览加载失败，请检查地址或重新上传。</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.image-editor { display:grid; gap:8px; min-width:0; }.image-editor label { display:grid; gap:6px; font-size:12px; }.image-editor input[type=text] { width:100%; }.image-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }.image-actions .upload { display:inline-flex; position:relative; overflow:hidden; }.upload input { position:absolute; inset:0; opacity:0; cursor:pointer; width:100%; }.upload.disabled { opacity:.5; }.image-actions small { color:var(--ink-3); font-size:10px; }.image-editor img { width:100%; max-width:240px; height:120px; object-fit:contain; border-radius:8px; background:var(--c-100); }.image-editor p { color:var(--bad); font-size:12px; }
</style>
