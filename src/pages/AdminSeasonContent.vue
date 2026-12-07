<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../stores/multiplayer';
import { f1, localZone } from '../stores/f1';
import { loadSeason, racesOf, SCHEDULE_YEARS, standingsOf } from '../stores/season';
import { applySeasonContent } from '../stores/season-content';
import { contentImageKey, type SeasonContent, type SeasonImageKind } from '../data/content-overrides';
import type { Session } from '../data/types';
import AdminImageInput from '../ui/AdminImageInput.vue';

const props = defineProps<{ adminKey: string }>();
const emit = defineEmits<{ unauthorized: []; busy: [value: boolean] }>();
const content = ref<SeasonContent>({ revision: 0, schedules: [], images: [] });
const mode = ref<'schedule' | 'images'>('schedule'), year = ref(f1.data.season), slug = ref('');
const loading = ref(false), saving = ref(false), uploading = ref(false), error = ref(''), message = ref('');
const selectedRevision = ref(0), imageRevision = ref(0);
const kind = ref<SeasonImageKind>('driver'), name = ref(''), image = ref('');
const blank = () => ({ startDate: '', endDate: '', tz: 'UTC', sessions: [] as (Omit<Session, 'startUtc' | 'endUtc'> & { startUtc: string; endUtc: string })[] });
const draft = ref(blank());
let alive = true, loadGeneration = 0;
const blocked = computed(() => loading.value || saving.value || uploading.value);
const races = computed(() => racesOf(year.value));
const selected = computed(() => races.value.find(race => race.slug === slug.value));
const customized = computed(() => content.value.schedules.some(item => item.season === year.value && item.slug === slug.value));
const editedImage = computed(() => content.value.images.find(item => item.season === year.value && item.kind === kind.value && item.key === contentImageKey(kind.value, name.value)));
const names = computed(() => {
  const standings = standingsOf(year.value);
  const available = kind.value === 'driver'
    ? [...standings.drivers.map(driver => driver.name), ...(year.value === f1.data.season ? f1.data.drivers.map(driver => driver.name) : [])]
    : [...standings.teams.map(team => team.team), ...(year.value === f1.data.season ? f1.data.teams.map(team => team.name) : [])];
  return [...new Set(available)].sort();
});
const toInput = (utc: string) => {
  const date = new Date(utc); if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const toUtc = (input: string) => {
  const date = new Date(input); if (!input || !Number.isFinite(date.getTime())) throw new Error('请填写有效日期和时间');
  return date.toISOString();
};
function report(reason: unknown) {
  error.value = reason instanceof Error ? reason.message : '操作失败';
  if ((reason as { status?: number })?.status === 401) emit('unauthorized');
}
function editRace() {
  const race = selected.value;
  selectedRevision.value = content.value.revision;
  draft.value = race ? { startDate: toInput(race.startDate), endDate: toInput(race.endDate), tz: race.tz,
    sessions: race.sessions.map(session => ({ ...session, startUtc: toInput(session.startUtc), endUtc: toInput(session.endUtc) })) } : blank();
}
function editImage() { image.value = editedImage.value?.image ?? ''; imageRevision.value = content.value.revision; }
async function reload() {
  if (saving.value || uploading.value) return;
  const generation = ++loadGeneration;
  loading.value = true; error.value = '';
  try {
    const result = await api<SeasonContent>('/admin/season-content', 'GET', undefined, props.adminKey);
    if (!alive || generation !== loadGeneration) return;
    content.value = result; applySeasonContent(result);
    await loadSeason(year.value);
    if (!alive || generation !== loadGeneration) return;
    if (!races.value.some(race => race.slug === slug.value)) slug.value = races.value[0]?.slug ?? '';
    editRace(); editImage();
  } catch (reason) { if (alive && generation === loadGeneration) report(reason); }
  finally { if (alive && generation === loadGeneration) loading.value = false; }
}
async function save(collection: 'schedule' | 'image', remove = false) {
  if (blocked.value || !content.value.revision) return;
  error.value = ''; message.value = '';
  saving.value = true; emit('busy', true);
  try {
    const payload = collection === 'schedule'
      ? { revision: selectedRevision.value, season: year.value, slug: slug.value, ...(remove ? {} : { ...draft.value,
        startDate: toUtc(draft.value.startDate), endDate: toUtc(draft.value.endDate),
        sessions: draft.value.sessions.map(session => ({ ...session, startUtc: toUtc(session.startUtc), endUtc: toUtc(session.endUtc) })) }) }
      : { revision: imageRevision.value, season: year.value, kind: kind.value, name: name.value, image: image.value };
    const result = await api<SeasonContent>(`/admin/season-content/${collection}`, remove ? 'DELETE' : 'PUT', payload, props.adminKey);
    if (!alive) return;
    content.value = result; applySeasonContent(result); editRace(); editImage();
    message.value = remove ? '已恢复为默认内容。' : collection === 'schedule' ? '日程已保存，玩家重新打开应用或刷新页面后会看到更新。' : '图片已保存，玩家重新打开应用或刷新页面后会看到更新。';
  } catch (reason) { if (alive) report(reason); }
  finally { saving.value = false; emit('busy', uploading.value); }
}
function uploadBusy(value: boolean) { uploading.value = value; emit('busy', value || saving.value); }
function addSession() {
  const used = new Set(draft.value.sessions.map(session => session.key));
  let index = 1; while (used.has(`session-${index}`)) index++;
  draft.value.sessions.push({ key: `session-${index}`, label: '新场次', name: 'Session', order: draft.value.sessions.length + 1, startUtc: draft.value.startDate, endUtc: draft.value.startDate });
}
watch(slug, editRace);
watch([kind, name], editImage);
watch(year, () => { slug.value = ''; message.value = ''; void reload(); });
onMounted(reload);
onBeforeUnmount(() => { alive = false; loadGeneration++; emit('busy', false); });
</script>

<template>
  <section class="content-editor" aria-label="日程与图片管理">
    <div class="toolbar">
      <div class="tabs"><button class="ui-btn small" :class="{ primary: mode === 'schedule' }" :disabled="blocked" @click="mode='schedule'">比赛日程</button><button class="ui-btn small" :class="{ primary: mode === 'images' }" :disabled="blocked" @click="mode='images'">车队 / 车手图片</button></div>
      <label>赛季<select v-model="year" class="ui-input" :disabled="blocked"><option v-for="value in SCHEDULE_YEARS" :key="value" :value="value">{{ value }}</option></select></label>
      <button class="ui-btn ghost small" :disabled="blocked" @click="reload">刷新内容</button>
    </div>
    <p class="note">自定义内容按赛季保存，官网数据同步后仍保留；“恢复默认”会移除本次覆盖。</p>
    <p v-if="loading" role="status">正在加载…</p><p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="message" role="status">{{ message }}</p>
    <form v-if="mode === 'schedule'" @submit.prevent="save('schedule')">
      <fieldset :disabled="blocked || !content.revision">
        <label>比赛<select v-model="slug" class="ui-input"><option value="" disabled>请选择比赛</option><option v-for="race in races" :key="race.slug" :value="race.slug">R{{ race.round }} · {{ race.title }}</option></select></label>
        <template v-if="selected">
          <p class="note">以下日期与场次时间均按你的设备时区 {{ localZone }} 输入。赛道时区用于玩家的当地时间显示。{{ customized ? '此站已自定义。' : '' }}</p>
          <div class="fields"><label>周末开始<input v-model="draft.startDate" class="ui-input" type="datetime-local" required /></label><label>周末结束<input v-model="draft.endDate" class="ui-input" type="datetime-local" required /></label><label>赛道时区<input v-model="draft.tz" class="ui-input" required placeholder="Asia/Shanghai" maxlength="80" /></label></div>
          <div class="session-heading"><h3>场次安排</h3><button type="button" class="ui-btn small" :disabled="draft.sessions.length >= 24" @click="addSession">添加场次</button></div>
          <div v-for="(session, index) in draft.sessions" :key="index" class="session-row">
            <label>标识<input v-model="session.key" class="ui-input" required pattern="(?:[a-zA-Z0-9_]|-)+" maxlength="40" /></label><label>名称<input v-model="session.label" class="ui-input" required maxlength="60" /></label>
            <label>开始<input v-model="session.startUtc" class="ui-input" type="datetime-local" required /></label><label>结束<input v-model="session.endUtc" class="ui-input" type="datetime-local" required /></label>
            <button type="button" class="ui-btn ghost small" :aria-label="`删除${session.label}`" @click="draft.sessions.splice(index,1)">删除</button>
          </div>
          <p class="note">保存后按开始时间排序。常用标识：fp1、fp2、fp3、qualifying、sprint、sprintQualifying、race。</p>
          <footer><button type="button" class="ui-btn" :disabled="!customized" @click="save('schedule',true)">恢复默认日程</button><button class="ui-btn primary">{{ saving ? '保存中…' : '保存日程' }}</button></footer>
        </template>
        <p v-else-if="!loading">此赛季暂无可编辑日程。</p>
      </fieldset>
    </form>
    <form v-else @submit.prevent="save('image')">
      <fieldset :disabled="blocked || !content.revision">
        <div class="fields"><label>图片用途<select v-model="kind" class="ui-input"><option value="driver">车手照片</option><option value="team-car">车队赛车图片</option><option value="team-logo">车队标志</option></select></label><label>车手 / 车队英文名称<input v-model="name" class="ui-input" list="season-content-names" required maxlength="120" placeholder="选择或输入资料中的完整英文名称" /><datalist id="season-content-names"><option v-for="value in names" :key="value" :value="value" /></datalist></label></div>
        <AdminImageInput v-model="image" :admin-key="adminKey" :disabled="saving || loading" :label="kind === 'driver' ? '车手照片' : kind === 'team-car' ? '赛车图片' : '车队标志'" @unauthorized="emit('unauthorized')" @busy="uploadBusy" />
        <p class="note">车手照片用于介绍和该赛季数据，赛车图片用于介绍，车队标志用于介绍和该赛季数据。选中历史赛季时，图片不会覆盖其他年份。</p>
        <footer><button type="button" class="ui-btn" :disabled="!editedImage" @click="save('image',true)">恢复默认图片</button><button class="ui-btn primary" :disabled="!name.trim() || !image">{{ saving ? '保存中…' : '保存图片' }}</button></footer>
      </fieldset>
      <div v-if="content.images.some(item=>item.season===year)" class="saved-images"><h3>此赛季的自定义图片</h3><button v-for="item in content.images.filter(item=>item.season===year)" :key="`${item.kind}:${item.key}`" type="button" class="ui-btn ghost small" :disabled="blocked" @click="kind=item.kind;name=item.name">{{ item.name }} · {{ item.kind==='driver'?'车手':item.kind==='team-car'?'赛车':'标志' }}</button></div>
    </form>
  </section>
</template>

<style scoped>
.content-editor { padding:18px 0; }.toolbar,.tabs,footer,.session-heading { display:flex;align-items:center;gap:12px;flex-wrap:wrap; }.toolbar { justify-content:space-between; }.toolbar label { display:flex;align-items:center; }.note { color:var(--ink-3);font-size:12px;line-height:1.7;margin:14px 0; }fieldset { border:0;padding:0;min-width:0;display:grid;gap:14px; }label { display:grid;gap:7px;font-size:12px;min-width:0; }.fields { display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px; }.ui-input { width:100%;min-width:0; }.session-heading { justify-content:space-between; }.session-heading h3,.saved-images h3 { margin:8px 0;font-size:14px; }.session-row { display:grid;grid-template-columns:minmax(90px,.6fr) minmax(100px,.8fr) repeat(2,minmax(170px,1.2fr)) auto;align-items:end;gap:10px;padding:12px;border:1px solid var(--c-100);border-radius:10px; }footer { justify-content:flex-end;margin-top:8px; }.saved-images { margin-top:22px; }.saved-images button { margin:5px 6px 0 0; }.error { color:var(--bad);font-size:13px; }@media(max-width:1000px) { .session-row { grid-template-columns:repeat(2,minmax(0,1fr)); }.session-row button { justify-self:end;grid-column:2; } }
</style>
