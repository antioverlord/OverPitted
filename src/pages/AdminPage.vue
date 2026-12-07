<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import OnlineAccount from './OnlineAccount.vue';
import AdminUsers from './AdminUsers.vue';
import AdminRedeemCodes from './AdminRedeemCodes.vue';
import AdminCards from './AdminCards.vue';
import AdminGacha from './AdminGacha.vue';
import AdminSeasonContent from './AdminSeasonContent.vue';
import AdminImageInput from '../ui/AdminImageInput.vue';
import Icon from '../ui/Icon.vue';
import { api, online, refreshOnline, type OnlineRound, type OnlineQuestion } from '../stores/multiplayer';
import { f1 } from '../stores/f1';

type Presentation = 'podium' | 'picker' | 'duel' | 'range' | 'choices';
type Kind = 'driver' | 'team' | 'choice';
interface DraftOption { value: string; points: number; chance: number; team: string; image: string }
interface DraftQuestion {
  id: string; label: string; hint: string; points: number; multiplier: number; image: string;
  kind: Kind; presentation: Presentation; multi: number; ordered: boolean; options: DraftOption[];
}
const modes: { value: Presentation; label: string }[] = [
  { value: 'podium', label: '领奖台 · 三名排序' }, { value: 'picker', label: '车手 / 车队选择' },
  { value: 'duel', label: '两项对决' }, { value: 'range', label: '数量滑杆' }, { value: 'choices', label: '普通单选' },
];
const key = ref(''), authenticated = ref(false), busy = ref(false), message = ref('');
const codeBusy = ref(false);
const imageUploads = ref(new Set<string>());
const mediaBusy = computed(() => imageUploads.value.size > 0);
function setImageBusy(id: string, active: boolean) {
  const next = new Set(imageUploads.value);
  if (active) next.add(id); else next.delete(id);
  imageUploads.value = next;
}
type AdminView = 'rounds' | 'users' | 'redeem-codes' | 'cards' | 'gacha' | 'season-content';
const view = ref<AdminView>('rounds');
const rounds = ref<OnlineRound[]>([]), selected = ref('');
const draft = ref({ title: '', image: '', multiplier: 1, season: new Date().getFullYear(), deadline: '', questions: [] as DraftQuestion[] });
const result = ref<Record<string, string[]>>({});
const current = computed(() => rounds.value.find(r => r.id === selected.value));
const frozen = computed(() => !!current.value?.hasEntries || !!current.value?.participants || !!current.value?.result);
const canSettle = computed(() => !!current.value?.published && Date.parse(current.value.deadline) <= Date.now() + online.offset);
const localDate = (v: string) => { const date = new Date(v); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const option = (value = '', points = 10, team = ''): DraftOption => ({ value, points, team, chance: 0, image: '' });
const newId = () => `q-${crypto.randomUUID()}`;
const values = (answer: string | string[] | undefined) => Array.isArray(answer) ? [...answer] : answer ? [answer] : [];
async function run(action: () => Promise<unknown>) {
  if (busy.value || mediaBusy.value) return;
  busy.value = true; message.value = '';
  try { await action(); } catch (e) { message.value = e instanceof Error ? e.message : '操作失败'; }
  finally { busy.value = false; }
}
async function reload() {
  const requestKey = key.value;
  const all = await api<OnlineRound[]>('/admin/rounds', 'GET', undefined, requestKey);
  if (requestKey !== key.value) return;
  rounds.value = all.filter(r => !r.source || r.source === 'hunao');
  authenticated.value = true;
}
function logoutAdmin() { authenticated.value = false; key.value = ''; rounds.value = []; selected.value = ''; view.value = 'rounds'; message.value = ''; codeBusy.value = false; imageUploads.value = new Set(); }
async function refreshRoundsAfterUserChange() { try { await reload(); } catch (e) { message.value = e instanceof Error ? e.message : '无法刷新比赛'; } }
function switchView(next: AdminView) { view.value = next; if (next === 'rounds') void refreshRoundsAfterUserChange(); }
function fromQuestion(q: OnlineQuestion): DraftQuestion {
  const kind = q.kind || 'choice';
  return { id: q.id, label: q.label, hint: q.hint || '', points: q.points, multiplier: q.multiplier ?? 1, image: q.image || '',
    kind, presentation: q.presentation || ((q.multi || 1) > 1 ? 'picker' : 'choices'), multi: q.multi || 1, ordered: !!q.ordered,
    options: q.options.map(value => ({ value, points: q.optionPoints?.[value] ?? q.points, chance: q.optionChances?.[value] ?? 0, team: q.optionTeams?.[value] || '', image: q.optionImages?.[value] || '' })) };
}
function edit(id: string) {
  selected.value = id;
  const r = current.value; if (!r) return;
  draft.value = { title: r.title, image: r.image || '', multiplier: r.multiplier ?? 1, season: r.season, deadline: localDate(r.deadline), questions: r.questions.map(fromQuestion) };
  result.value = Object.fromEntries(r.questions.map(q => [q.id, Array.from({ length: q.multi || 1 }, (_, i) => values(r.result?.[q.id])[i] || '')]));
  message.value = '';
}
function fillRoster(q: DraftQuestion) {
  const old = new Map(q.options.map(o => [o.value, o]));
  const roster = q.kind === 'team' ? f1.data.teams.map(t => option(t.name, q.points)) : f1.data.drivers.map(d => option(d.name, q.points, d.team));
  q.options = roster.slice(0, q.presentation === 'duel' ? 2 : 30).map(o => old.get(o.value) || o);
  q.multi = Math.min(q.multi, q.options.length);
}
function changeMode(q: DraftQuestion) {
  q.ordered = q.presentation === 'podium';
  q.multi = q.ordered ? 3 : 1;
  if (q.presentation === 'podium') {
    q.kind = 'driver'; fillRoster(q);
    q.hint = '猜中前三获得对应 Pitcoins；名次也猜对，该车手的 Pitcoins 奖励翻倍。';
  } else if (q.presentation === 'picker' || q.presentation === 'duel') {
    if (q.kind === 'choice' && q.presentation === 'picker') q.kind = 'driver';
    if (q.kind !== 'choice') fillRoster(q);
    if (q.presentation === 'duel') q.options = [q.options[0] || option('', q.points), q.options[1] || option('', q.points)];
  } else {
    q.kind = 'choice';
    q.options = q.presentation === 'range' ? Array.from({ length: 11 }, (_, i) => option(String(i), q.points)) : [option('会', q.points), option('不会', q.points)];
  }
}
function createQuestion(presentation: Presentation, label: string): DraftQuestion {
  const q: DraftQuestion = { id: newId(), label, hint: '', points: 10, multiplier: 1, image: '', kind: 'driver', presentation, multi: 1, ordered: false, options: [] };
  changeMode(q); return q;
}
function newRound() {
  selected.value = ''; result.value = {}; message.value = '';
  const race = f1.data.races.find(r => r.sessions.some(s => s.key === 'qualifying' && Date.parse(s.startUtc) > Date.now()));
  const deadline = race?.sessions.find(s => s.key === 'qualifying')?.startUtc || new Date(Date.now() + 86400000).toISOString();
  draft.value = { title: race ? `${race.title} · 胡闹预测` : '下一场胡闹预测', image: '', multiplier: 1, season: f1.data.season, deadline: localDate(deadline), questions: [
    createQuestion('podium', '领奖台上的车手'), createQuestion('picker', '谁会拿到排位赛杆位？'),
    createQuestion('duel', '哪位车手的正赛名次更靠前？'), createQuestion('choices', '正赛会出动安全车吗？'),
    createQuestion('range', '正赛会有多少位车手退赛？'),
  ] };
}
function addQuestion() { draft.value.questions.push(createQuestion('choices', '')); }
function moveQuestion(index: number, step: number) {
  const other = index + step;
  if (other < 0 || other >= draft.value.questions.length) return;
  const item = draft.value.questions.splice(index, 1)[0]!;
  draft.value.questions.splice(other, 0, item);
}
function serializeQuestion(q: DraftQuestion, index: number): OnlineQuestion {
  const prefix = `第 ${index + 1} 题：`;
  const options = q.options.map(o => o.value.trim());
  if (!q.label.trim()) throw new Error(prefix + '请填写题目内容');
  if (options.length < 2 || options.length > 30 || options.some(v => !v || v.length > 100 || v.includes('|')) || new Set(options).size !== options.length) throw new Error(prefix + '需要 2–30 个不重复选项，选项不能包含 |');
  if (!Number.isInteger(q.points) || q.points < 1 || q.points > 1000) throw new Error(prefix + '默认 Pitcoins 需为 1–1000 的整数');
  if (!Number.isInteger(q.multi) || q.multi < 1 || q.multi > Math.min(10, options.length)) throw new Error(prefix + '请选择有效的作答数量');
  if (q.presentation === 'podium' && (q.multi !== 3 || q.kind !== 'driver')) throw new Error(prefix + '领奖台需要选择三位车手');
  if (q.presentation === 'duel' && options.length !== 2) throw new Error(prefix + '对决需要两个选项');
  if (q.options.some(o => !Number.isInteger(o.points) || o.points < 0 || o.points > 1000 || !Number.isFinite(o.chance) || o.chance < 0 || o.chance > 100)) throw new Error(prefix + '选项 Pitcoins 需为 0–1000 的整数，机会值需为 0–100');
  return { id: q.id, label: q.label.trim(), hint: q.hint.trim(), points: q.points, multiplier: q.multiplier, kind: q.kind, presentation: q.presentation, image: q.image.trim(),
    multi: q.multi, ordered: q.presentation === 'podium', options,
    optionPoints: Object.fromEntries(options.map((v, i) => [v, q.options[i]!.points])),
    optionChances: Object.fromEntries(options.map((v, i) => [v, q.options[i]!.chance])),
    optionTeams: Object.fromEntries(options.map((v, i) => [v, q.options[i]!.team.trim()])),
    optionImages: Object.fromEntries(options.map((v, i) => [v, q.options[i]!.image.trim()]).filter(([, image]) => image)),
  };
}
async function save() {
  if (frozen.value && current.value) {
    const updated = await api<OnlineRound>(`/admin/rounds/${current.value.id}/images`, 'PUT', {
      revision: current.value.revision, title: draft.value.title, image: draft.value.image.trim(),
      questions: draft.value.questions.map(q => ({ id: q.id, image: q.image.trim(),
        optionImages: Object.fromEntries(q.options.map(o => [o.value, o.image.trim()]).filter(([, image]) => image)) })),
    }, key.value);
    await reload(); edit(updated.id); message.value = '图片修改已保存，玩家端刷新题目后生效。';
    return;
  }
  if (!draft.value.title.trim() || !Number.isFinite(Date.parse(draft.value.deadline))) throw new Error('请填写比赛名称和截止时间');
  const payload = { title: draft.value.title, image: draft.value.image.trim(), multiplier: draft.value.multiplier, season: draft.value.season, source: 'hunao',
    deadline: frozen.value ? current.value!.deadline : new Date(draft.value.deadline).toISOString(),
    questions: frozen.value ? current.value!.questions : draft.value.questions.map(serializeQuestion), revision: current.value?.revision };
  const r = await api<OnlineRound>(`/admin/rounds${selected.value ? `/${selected.value}` : ''}`, selected.value ? 'PUT' : 'POST', payload, key.value);
  await reload(); edit(r.id); message.value = r.published ? '修改已保存。' : '草稿已保存。';
}
async function saveMultipliers() {
  const r = current.value;
  if (!r || r.result) throw new Error('请先保存比赛；已结算比赛不能修改倍数');
  const updated = await api<OnlineRound>(`/admin/rounds/${r.id}/multipliers`, 'PUT', {
    revision: r.revision, multiplier: draft.value.multiplier,
    questions: draft.value.questions.map(q => ({ id: q.id, multiplier: q.multiplier })),
  }, key.value);
  await reload();
  message.value = `积分倍数已保存，本场全部答卷按最新倍数结算（整场 ×${updated.multiplier}）。`;
}
async function publish() {
  await save();
  const r = await api<OnlineRound>(`/admin/rounds/${selected.value}/publish`, 'POST', { revision: current.value!.revision }, key.value);
  await reload(); edit(r.id); message.value = '已发布，玩家现在可以参与胡闹预测。';
}
const answerComplete = (q: OnlineQuestion) => {
  const picked = result.value[q.id] || [];
  return picked.length === (q.multi || 1) && new Set(picked).size === picked.length && picked.every(v => q.options.includes(v));
};
const allAnswersComplete = computed(() => !!current.value && current.value.questions.every(answerComplete));
function setTruth(id: string, slot: number, value: string) {
  if (!result.value[id]) result.value[id] = [];
  result.value[id]![slot] = value;
}
async function settle() {
  if (!current.value || !allAnswersComplete.value) throw new Error('请填写每道题的完整正确答案');
  const answers = Object.fromEntries(current.value.questions.map(q => [q.id, (q.multi || 1) > 1 ? result.value[q.id] : result.value[q.id]![0]]));
  const r = await api<OnlineRound>(`/admin/rounds/${selected.value}/settle`, 'POST', { revision: current.value.revision, answers }, key.value);
  await reload(); edit(r.id); message.value = '答案已公布，胡闹预测 Pitcoins 和排行榜已重新计算。';
}
onMounted(() => { newRound(); void refreshOnline().catch(() => {}); });
</script>

<template>
  <section class="admin-page ui-scroll">
    <header class="ui-page-header">
      <span class="ui-page-eyebrow">RACE CONTROL · ADMIN</span>
      <div class="ui-page-title-row"><h1 class="ui-page-title">后台管理</h1></div>
    </header>
    <div class="admin-content">
    <OnlineAccount management @changed="logoutAdmin" />
    <form v-if="!authenticated" class="access" @submit.prevent="run(reload)">
      <label>管理员密钥<input v-model="key" class="ui-input" type="password" required autocomplete="off" /></label>
      <button class="ui-btn primary" :disabled="busy || !online.connected">进入管理</button>
    </form>
    <template v-else>
      <div class="admin-tabs" role="tablist" aria-label="管理内容"><button class="ui-btn" role="tab" :aria-selected="view === 'rounds'" :class="{ primary: view === 'rounds' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('rounds')">比赛管理</button><button class="ui-btn" role="tab" :aria-selected="view === 'users'" :class="{ primary: view === 'users' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('users')"><Icon name="users" :size="16" />用户管理</button><button class="ui-btn" role="tab" :aria-selected="view === 'redeem-codes'" :class="{ primary: view === 'redeem-codes' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('redeem-codes')"><Icon name="coin" :size="16" />兑换码</button><button class="ui-btn" role="tab" :aria-selected="view === 'cards'" :class="{ primary: view === 'cards' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('cards')">卡池管理</button><button class="ui-btn" role="tab" :aria-selected="view === 'gacha'" :class="{ primary: view === 'gacha' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('gacha')">抽卡规则</button><button class="ui-btn" role="tab" :aria-selected="view === 'season-content'" :class="{ primary: view === 'season-content' }" :disabled="busy || codeBusy || mediaBusy" @click="switchView('season-content')">日程与图片</button><span class="spacer" /><button class="ui-btn" :disabled="busy || codeBusy || mediaBusy" @click="logoutAdmin">退出管理</button></div>
      <AdminUsers v-if="view === 'users'" :admin-key="key" @unauthorized="logoutAdmin" @changed="refreshRoundsAfterUserChange" />
      <AdminRedeemCodes v-if="view === 'redeem-codes'" :admin-key="key" @unauthorized="logoutAdmin" @busy="codeBusy = $event" />
      <AdminCards v-if="view === 'cards'" :admin-key="key" @unauthorized="logoutAdmin" @busy="codeBusy = $event" />
      <AdminGacha v-if="view === 'gacha'" :admin-key="key" @unauthorized="logoutAdmin" @busy="codeBusy = $event" />
      <AdminSeasonContent v-if="view === 'season-content'" :admin-key="key" @unauthorized="logoutAdmin" @busy="codeBusy = $event" />
      <div v-show="view === 'rounds'" class="round-management">
      <div class="toolbar">
        <select :value="selected" class="ui-input round-select" aria-label="选择比赛" :disabled="busy || mediaBusy" @change="edit(($event.target as HTMLSelectElement).value)"><option value="" disabled>新比赛</option><option v-for="r in rounds" :key="r.id" :value="r.id">{{ r.title }} · {{ r.result ? '已结算' : r.published ? '已发布' : '草稿' }} · {{ r.participants }} 人</option></select>
        <button class="ui-btn" :disabled="busy || mediaBusy" @click="newRound"><Icon name="plus" :size="16" />新建比赛</button>
        <button class="ui-btn" :disabled="busy || mediaBusy" @click="run(async () => { await reload(); if (selected) edit(selected); })"><Icon name="refresh" :size="16" />重新载入</button>
      </div>
      <p v-if="frozen" class="notice">曾有答卷提交或已结算，题目、基础积分、赛季和截止时间已锁定；图片仍可修改，积分倍数可在结算前单独保存。</p>
      <section class="multiplier-settings">
        <div class="toolbar"><label>整场活动倍数<input v-model.number="draft.multiplier" class="ui-input" type="number" min="1" max="100" step="1" :disabled="!!current?.result || busy || mediaBusy" aria-label="整场活动倍数" /></label><button type="button" class="ui-btn small" :disabled="!!current?.result || busy || mediaBusy" @click="draft.multiplier = 10">全部题目 ×10</button><button v-if="current" type="button" class="ui-btn primary small" :disabled="!!current.result || busy || mediaBusy" @click="run(saveMultipliers)">单独保存积分倍数</button></div>
        <p>最终积分 = 基础积分 × 整场倍数 × 单题倍数，再叠加双倍卡和名次奖励。倍数均为 1–100 的整数；结算前修改会统一应用到本场所有答卷。新比赛随草稿一起保存。</p>
      </section>
      <form class="editor" @submit.prevent="run(save)">
        <div class="fields round-fields">
          <label>比赛名称<input v-model="draft.title" class="ui-input" maxlength="100" required :disabled="!!current?.result || busy || mediaBusy" /></label>
          <label>赛季<input v-model.number="draft.season" class="ui-input" type="number" min="1950" max="2200" required :disabled="frozen || busy || mediaBusy" /></label>
          <label>截止时间（本地时间）<input v-model="draft.deadline" class="ui-input" type="datetime-local" required :disabled="frozen || busy || mediaBusy" /></label>
        </div>
        <AdminImageInput v-model="draft.image" :admin-key="key" :disabled="busy || mediaBusy" label="比赛封面" @busy="setImageBusy('round', $event)" @unauthorized="logoutAdmin" />
        <details v-for="(q, i) in draft.questions" :key="q.id" class="question-editor" :open="i === 0">
          <summary><b>Q{{ i + 1 }}</b><span>{{ q.label || '未命名题目' }}</span><small>{{ modes.find(m => m.value === q.presentation)?.label }}</small></summary>
          <fieldset :disabled="frozen || busy || mediaBusy">
            <div class="fields question-fields">
              <label>题目内容<input v-model="q.label" class="ui-input question-label" maxlength="200" required /></label>
              <label>题型<select v-model="q.presentation" class="ui-input presentation" @change="changeMode(q)"><option v-for="m in modes" :key="m.value" :value="m.value">{{ m.label }}</option></select></label>
              <label v-if="q.presentation === 'picker' || q.presentation === 'duel'">选项类型<select v-model="q.kind" class="ui-input question-kind" @change="q.kind !== 'choice' && fillRoster(q)"><option value="driver">车手</option><option value="team">车队</option><option v-if="q.presentation === 'duel'" value="choice">文字</option></select></label>
              <label v-if="q.presentation === 'picker'">选择数量<input v-model.number="q.multi" class="ui-input" type="number" min="1" :max="Math.min(10, q.options.length)" required /></label>
            </div>
            <label>补充说明<input v-model="q.hint" class="ui-input" maxlength="500" /></label>
            <div class="toolbar option-tools">
              <label>默认 Pitcoins<input v-model.number="q.points" class="ui-input default-points" type="number" min="1" max="1000" required /></label>
              <button type="button" class="ui-btn small" @click="q.options.forEach(o => o.points = q.points)">应用到全部选项</button>
              <button v-if="q.kind !== 'choice'" type="button" class="ui-btn small" @click="fillRoster(q)">填入本季{{ q.kind === 'driver' ? '车手' : '车队' }}</button>
            </div>
            <div class="option-table-wrap">
              <table class="option-table"><thead><tr><th>选项</th><th>Pitcoins</th><th>机会 %</th><th v-if="q.kind === 'driver'">车队</th><th><span class="sr-only">操作</span></th></tr></thead><tbody>
                <tr v-for="(o, j) in q.options" :key="j">
                  <td><input v-model="o.value" class="ui-input option-value" maxlength="100" required :aria-label="`第 ${i + 1} 题选项 ${j + 1}`" /></td>
                  <td><input v-model.number="o.points" class="ui-input option-points" type="number" min="0" max="1000" required :aria-label="`选项 ${j + 1} Pitcoins`" /></td>
                  <td><input v-model.number="o.chance" class="ui-input option-chance" type="number" min="0" max="100" step="0.1" required :aria-label="`选项 ${j + 1} 机会值`" /></td>
                  <td v-if="q.kind === 'driver'"><input v-model="o.team" class="ui-input" maxlength="100" :aria-label="`选项 ${j + 1} 车队`" /></td>
                  <td><button type="button" class="ui-btn ghost small" :disabled="q.presentation === 'duel' || q.options.length <= Math.max(2, q.multi)" :aria-label="`删除选项 ${j + 1}`" title="删除选项" @click="q.options.splice(j, 1)"><Icon name="close" :size="16" /></button></td>
                </tr>
              </tbody></table>
            </div>
            <div class="toolbar">
              <button type="button" class="ui-btn small" :disabled="q.presentation === 'duel' || q.options.length >= 30" @click="q.options.push(option('', q.points))"><Icon name="plus" :size="14" />添加选项</button>
              <span class="spacer" />
              <button type="button" class="ui-btn ghost small" :disabled="i === 0" aria-label="题目上移" title="题目上移" @click="moveQuestion(i, -1)"><Icon name="down" class="up" :size="16" /></button>
              <button type="button" class="ui-btn ghost small" :disabled="i === draft.questions.length - 1" aria-label="题目下移" title="题目下移" @click="moveQuestion(i, 1)"><Icon name="down" :size="16" /></button>
              <button type="button" class="ui-btn small" :disabled="draft.questions.length <= 1" @click="draft.questions.splice(i, 1)">删除这道题</button>
            </div>
          </fieldset>
          <label class="question-multiplier">单题积分倍数<input v-model.number="q.multiplier" class="ui-input" type="number" min="1" max="100" step="1" :disabled="!!current?.result || busy || mediaBusy" :aria-label="`第 ${i + 1} 题积分倍数`" /><small>含活动倍数后 ×{{ draft.multiplier * q.multiplier }}</small></label>
          <div class="prediction-media">
            <AdminImageInput v-model="q.image" :admin-key="key" :disabled="busy || mediaBusy" :label="`第 ${i + 1} 题配图`" @busy="setImageBusy(q.id, $event)" @unauthorized="logoutAdmin" />
            <details class="option-image-editor">
              <summary>选项图片 <small>未设置时使用默认车手或车队图片</small></summary>
              <div class="option-image-grid">
                <AdminImageInput v-for="(o, j) in q.options" :key="j" v-model="o.image" :admin-key="key" :disabled="busy || mediaBusy" :label="o.value || `选项 ${j + 1}`" @busy="setImageBusy(`${q.id}:${j}`, $event)" @unauthorized="logoutAdmin" />
              </div>
            </details>
          </div>
        </details>
        <div class="toolbar actions">
          <button type="button" class="ui-btn" :disabled="frozen || busy || mediaBusy || draft.questions.length >= 30" @click="addQuestion"><Icon name="plus" :size="16" />添加题目</button>
          <button class="ui-btn primary" :disabled="busy || mediaBusy">{{ frozen ? '保存图片修改' : selected ? '保存修改' : '保存草稿' }}</button>
          <button v-if="!current?.published" type="button" class="ui-btn primary" :disabled="busy || mediaBusy" @click="run(publish)">保存并发布给玩家</button>
        </div>
      </form>
      <section v-if="current?.published" class="settlement">
        <h2>赛后答案与结算</h2>
        <div v-for="q in current.questions" :key="q.id" class="truth-question">
          <h3>{{ q.label }}</h3>
          <div class="fields">
            <label v-for="slot in q.multi || 1" :key="slot">{{ q.ordered ? `第 ${slot} 名` : (q.multi || 1) > 1 ? `正确选项 ${slot}` : '正确答案' }}
              <select :value="result[q.id]?.[slot - 1] || ''" class="ui-input truth-select" :disabled="!canSettle || busy || mediaBusy" @change="setTruth(q.id, slot - 1, ($event.target as HTMLSelectElement).value)">
                <option disabled value="">请选择</option><option v-for="o in q.options" :key="o" :value="o" :disabled="result[q.id]?.includes(o) && result[q.id]?.[slot - 1] !== o">{{ o }}</option>
              </select>
            </label>
          </div>
        </div>
        <button class="ui-btn primary" :disabled="!canSettle || busy || mediaBusy || !allAnswersComplete" @click="run(settle)">{{ current.result ? '更正答案并重新结算' : '公布答案并结算' }}</button>
        <p v-if="!canSettle">尚未截止。</p>
      </section>
      </div>
    </template>
    <p role="status" class="message">{{ message }}</p>
    </div>
  </section>
</template>

<style scoped>
.multiplier-settings { padding:14px; border:1px solid var(--c-200); border-radius:12px; margin-bottom:14px; }.multiplier-settings p { font-size:12px; color:var(--ink-3); line-height:1.7; }.multiplier-settings label,.question-multiplier { display:flex; align-items:center; gap:10px; font-size:12px; }.multiplier-settings input,.question-multiplier input { width:90px; }.question-multiplier { padding:12px 0; flex-wrap:wrap; }.question-multiplier small { color:var(--c-700); }.admin-tabs { flex-wrap:wrap; }

.admin-page { height:100%; overflow:auto; }
.admin-content { padding:0 20px 32px 16px; }
.admin-tabs { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:14px 0; border-bottom:1px solid var(--c-200); }
h2 { font-size:21px; } h3 { font-size:15px; margin:0 0 8px; }
p { font-size:13px; color:var(--ink-3); line-height:1.7; }
.access,.editor,.settlement { padding:16px 0; margin:8px 0; }
.settlement { border-top:1px solid var(--c-200); }
label { display:grid; gap:6px; margin:8px 0; font-size:13px; min-width:0; }
input,select { width:100%; min-width:0; }
.fields { display:flex; flex-wrap:wrap; gap:12px 16px; }
.fields label { flex:1; min-width:160px; }
.round-fields label:first-child,.question-fields label:first-child { flex:2; min-width:220px; }
.toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:12px 0; }
.round-select { flex:1; max-width:480px; min-width:200px; }
.question-editor { border-top:1px solid var(--c-200); }
.prediction-media { padding:0 4px 18px; }
.option-image-editor { margin-top:16px; }
.option-image-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)); gap:16px; }
.question-editor summary { display:flex; align-items:center; gap:12px; padding:16px 4px; cursor:pointer; }
.question-editor summary b { color:var(--c-700); flex:none; }
.question-editor summary span { flex:1; min-width:0; overflow-wrap:anywhere; font-weight:700; font-size:14px; }
.question-editor summary small { flex:none; font-size:12px; color:var(--ink-3); }
fieldset { border:0; padding:0 4px 14px; margin:0; min-width:0; }
.option-tools { align-items:end; } .option-tools label { margin:0; }
.default-points { max-width:120px; }
.option-table-wrap { overflow:auto; }
.option-table { width:100%; border-collapse:collapse; min-width:460px; }
.option-table th { text-align:left; font-size:12px; font-weight:500; color:var(--ink-3); padding:8px 6px; }
.option-table td { padding:4px 6px; }
.option-table th:first-child { width:38%; }
.option-table th:nth-child(2),.option-table td:nth-child(2) { width:104px; min-width:104px; }
.option-table td:nth-child(3) { width:94px; }
.option-table td:last-child { width:40px; }
.option-table input { min-height:36px; }
.spacer { flex:1; } .up { transform:rotate(180deg); }
.actions { padding-top:12px; border-top:1px solid var(--c-200); }
.notice,.message { color:var(--c-700); }
.truth-question { padding:14px 0; border-bottom:1px solid var(--c-100); }
.truth-question .fields label { max-width:360px; }
.access input { max-width:600px; }
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
@container panel (max-width:750px) {
  .admin-content { padding-right:16px; }
  .question-editor summary { flex-wrap:wrap; gap:8px; }
  .question-editor summary small { width:100%; padding-left:32px; }
  .fields label,.round-fields label:first-child,.question-fields label:first-child { min-width:180px; }
}
</style>
