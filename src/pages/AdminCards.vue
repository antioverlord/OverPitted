<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { api } from '../stores/multiplayer';
import { RARITIES, type Rarity } from '../data/gacha';
import { hasCardImage, resolveServerImage, refreshCardCatalog, type CatalogCard } from '../stores/card-catalog';
import AdminImageInput from '../ui/AdminImageInput.vue';
import Icon from '../ui/Icon.vue';

const props = defineProps<{ adminKey: string }>();
const emit = defineEmits<{ unauthorized: []; busy: [value: boolean] }>();
const cards = shallowRef<CatalogCard[]>([]);
const revision = ref(0), search = ref(''), page = ref(1);
const loading = ref(false), busy = ref(false), error = ref(''), message = ref('');
const uploading = ref(false);
function uploadBusy(value:boolean) { uploading.value=value; emit('busy',value||busy.value); }
const dialog = ref<HTMLDialogElement>(), editing = ref(''), editingRevision = ref(0);
const blank = () => ({ name:'',driver:'',team:'',series:'',number:'',rarity:'common' as Rarity,image:'',sourceUrl:'',orientation:'portrait',enabled:true });
const draft = ref(blank());
watch(() => draft.value.image, image => { if (!image.trim()) draft.value.enabled = false; });
let alive = true;
const PAGE_SIZE = 24;
const enabledCount = computed(() => cards.value.filter(card => card.enabled !== false).length);
const searchIndex = computed(() => cards.value.map(card =>
  `${card.name} ${card.driver} ${card.series} ${card.id}`.toLowerCase()));
const filtered = computed(() => {
  const needle = search.value.trim().toLowerCase();
  if (!needle) return cards.value;
  const index = searchIndex.value;
  return cards.value.filter((_, i) => index[i]!.includes(needle));
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)));
const visible = computed(() => filtered.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));
const label = (rarity: string) => RARITIES.find(item => item.id === rarity)?.label || rarity;
function report(reason: unknown) { error.value = reason instanceof Error ? reason.message : '操作失败'; if ((reason as {status?:number})?.status===401) emit('unauthorized'); }
async function reload() {
  loading.value = true;
  error.value = '';
  try {
    const result = await api<{ revision: number; cards: CatalogCard[] }>('/admin/cards', 'GET', undefined, props.adminKey);
    if (!alive) return;
    cards.value = result.cards;
    revision.value = result.revision;
    page.value = Math.min(page.value, pages.value);
  } catch (reason) {
    if (alive) report(reason);
  } finally {
    if (alive) loading.value = false;
  }
}
async function edit(card?:CatalogCard) {
  if (loading.value || busy.value || uploading.value) return;
  editingRevision.value = revision.value;
  editing.value=card?.id || ''; error.value=''; message.value='';
  draft.value=card ? {name:card.name,driver:card.driver,team:card.team,series:card.series,number:card.number,rarity:card.rarity,image:card.image,sourceUrl:card.sourceUrl,orientation:card.orientation||'portrait',enabled:card.enabled!==false} : blank();
  await nextTick(); if (alive) dialog.value?.showModal();
}
function close() { if(!busy.value&&!uploading.value) dialog.value?.close(); }
async function save() {
  if(busy.value||uploading.value) return;
  busy.value=true;emit('busy',true);error.value='';
  try {
    await api(`/admin/cards${editing.value ? '/'+encodeURIComponent(editing.value) : ''}`,editing.value?'PUT':'POST',{...draft.value,revision:editingRevision.value},props.adminKey);
    if(!alive)return;
    dialog.value?.close(); message.value=editing.value?'卡片已更新。':'卡片已加入卡池。';
    await reload(); await refreshCardCatalog({ afterMutation: true }).catch(()=>{});
  } catch(reason) { if(alive) {report(reason); if((reason as {status?:number})?.status===409) {dialog.value?.close(); await reload(); message.value='卡池已变更，请重新打开卡片编辑。';}} }
  finally { if(alive)busy.value=false; emit('busy',false); }
}
onMounted(reload); onBeforeUnmount(()=>{alive=false;dialog.value?.close();emit('busy',false);});
</script>
<template>
  <section aria-label="卡池管理">
    <div class="toolbar">
      <label>搜索卡片<input v-model="search" class="ui-input" type="search" placeholder="名称、车手、系列或 ID" @input="page = 1" /></label>
      <span>{{ cards.length }} 张 · {{ enabledCount }} 张启用</span>
      <button class="ui-btn small" :disabled="loading || busy" @click="reload">刷新卡池</button>
      <button class="ui-btn primary small" :disabled="loading || busy" @click="edit()">添加卡片</button>
    </div>
    <p class="note">启用的卡片参与在线抽卡；停用后已有收藏仍保留。每种品质至少保留一张卡片。卡图待补的记录保留在图鉴，上传图片后才能启用。</p>
    <p v-if="error && !dialog?.open" class="error" role="alert">{{ error }}</p><p v-if="message" role="status">{{ message }}</p>
    <div class="card-grid"><button v-for="card in visible" :key="card.id" class="card-item" :disabled="loading||busy||uploading" @click="edit(card)"><img v-if="hasCardImage(card)" :src="resolveServerImage(card.image)" alt="" loading="lazy" referrerpolicy="no-referrer" /><span v-else class="missing-image"><Icon name="card" :size="28" />卡图待补</span><b>{{ card.name }}</b><small>{{ label(card.rarity) }} · {{ card.enabled===false?'已停用':'已启用' }}</small></button></div>
    <p v-if="!visible.length">{{ loading?'正在加载卡池…':'没有匹配的卡片' }}</p>
    <div class="pagination"><button class="ui-btn ghost small" :disabled="page<=1" @click="page--">上一页</button><span>{{ page }} / {{ pages }}</span><button class="ui-btn ghost small" :disabled="page>=pages" @click="page++">下一页</button></div>
    <dialog ref="dialog" class="card-dialog" aria-labelledby="card-edit-title" @cancel="(busy || uploading) && $event.preventDefault()">
      <form @submit.prevent="save"><header><h2 id="card-edit-title">{{ editing?'编辑卡片':'添加卡片' }}</h2><button type="button" class="ui-btn ghost small" :disabled="busy||uploading" aria-label="关闭卡片编辑" @click="close"><Icon name="close" :size="18" /></button></header>
        <fieldset :disabled="busy"><div class="fields"><label>卡片名称<input v-model="draft.name" class="ui-input" required maxlength="500" /></label><label>车手<input v-model="draft.driver" class="ui-input" required maxlength="500" /></label><label>车队<input v-model="draft.team" class="ui-input" maxlength="120" /></label><label>系列<input v-model="draft.series" class="ui-input" required maxlength="120" /></label><label>编号<input v-model="draft.number" class="ui-input" maxlength="40" /></label><label>品质<select v-model="draft.rarity" class="ui-input" :disabled="!!editing"><option v-for="tier in RARITIES" :key="tier.id" :value="tier.id">{{ tier.label }}</option></select></label><label>方向<select v-model="draft.orientation" class="ui-input"><option value="portrait">竖向</option><option value="landscape">横向</option></select></label><label class="enabled"><input v-model="draft.enabled" type="checkbox" :disabled="!draft.image.trim()" />参与在线抽卡</label></div>
        <AdminImageInput v-model="draft.image" :admin-key="adminKey" :disabled="busy" label="卡面图片" @unauthorized="emit('unauthorized')" @busy="uploadBusy" />
        <label>来源链接（可选）<input v-model="draft.sourceUrl" class="ui-input" placeholder="https://…" maxlength="2048" /></label></fieldset>
        <p v-if="error" class="error" role="alert">{{ error }}</p><footer><button type="button" class="ui-btn" :disabled="busy||uploading" @click="close">取消</button><button class="ui-btn primary" :disabled="busy||uploading||(draft.enabled&&!draft.image.trim())">{{ busy?'保存中…':uploading?'等待图片上传…':'保存卡片' }}</button></footer>
      </form>
    </dialog>
  </section>
</template>
<style scoped>
.card-grid .card-item { min-width: 0; grid-template-columns: minmax(0, 1fr); grid-template-rows: 150px 1fr auto; overflow-wrap: anywhere; line-height: 1.5; }
.missing-image { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; height:150px; background:var(--c-50); border-radius:7px; color:var(--ink-3); font-size:11px; }
.toolbar { display:flex; flex-wrap:wrap; align-items:end; gap:12px; padding:18px 0 8px; }.toolbar label { flex:1; min-width:200px; }.toolbar span,.note { color:var(--ink-3); font-size:12px; }.note { margin:10px 0 18px; }label { display:grid; gap:6px; font-size:12px; }.card-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(145px,1fr)); gap:12px; }.card-item { display:grid; gap:8px; padding:12px; color:var(--ink); background:var(--surface); border:1px solid var(--c-100); border-radius:12px; cursor:pointer; text-align:left; }.card-item:hover { border-color:var(--c-500); }.card-item img { width:100%; height:150px; object-fit:contain; }.card-item b { font-size:12px; }.card-item small { font-size:11px;color:var(--ink-3); }.pagination { display:flex; gap:12px; align-items:center; justify-content:flex-end; padding:16px 0; }.card-dialog { width:min(640px,calc(100vw - 32px)); max-height:calc(100vh - 40px); overflow:auto; border:0; border-radius:16px; padding:24px; background:var(--surface);color:var(--ink); }.card-dialog::backdrop { background:#0009; }.card-dialog header,.card-dialog footer { display:flex;align-items:center;justify-content:space-between;gap:10px; }.card-dialog h2 { margin:0; }.card-dialog footer { justify-content:flex-end;margin-top:20px; }.fields { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px; }.card-dialog fieldset { border:0;padding:0;margin:18px 0;display:grid;gap:16px;min-width:0; }.enabled { display:flex;align-items:center; }.error { color:var(--bad);font-size:12px; }
</style>
