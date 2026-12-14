<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Race } from "../data/types";
import type { Question } from "../stores/predict";
import { driverPic, teamPic } from "../data/pic";
import { f1, localStamp, raceWindow } from "../stores/f1";
import { deadlineOf, phaseOf, predict, reviewQuestions, saveOfficialEntry, settleAll } from "../stores/predict";
import { completeQuestion, gameFor, initOfficial, official, publishedAnswer, optionLabel, refreshOfficial, roundFor, selections, OFFICIAL_MULTIPLIER } from "../stores/predict-official";
import Icon from "../ui/Icon.vue";
import OnlineAccount from './OnlineAccount.vue';
import { api, online, refreshOnline } from '../stores/multiplayer';
import { communityQuestion } from '../data/prediction-media';
import { resolveServerImage } from '../stores/card-catalog';

const props = withDefaults(defineProps<{ mode?: 'official' | 'hunao' }>(), { mode: 'official' });
const community = computed(() => props.mode === 'hunao');
const revision = ref(0);
const season = ref<number>();
const pageEyebrow = computed(() => {
  const year = community.value ? season.value : f1.data.season;
  const prefix = typeof year === 'number' && Number.isFinite(year) && year > 0 ? `${year} SEASON · ` : '';
  return `${prefix}${community.value ? 'HUNAO' : 'F1'} · PREDICT`;
});
let poll = 0;

const now = ref(Date.now());
const selected = ref<Race>();
const index = ref(0);
const answers = ref<Record<string, string>>({});
const boost = ref("");
const busy = ref(false);
const message = ref("");
const completion = ref<{ title: string; count: number }>();
const completionHeading = ref<HTMLHeadingElement>();
const overviewHeading = ref<HTMLHeadingElement>();
const quizScroll = ref<HTMLElement>();
const questionNavigation = ref<HTMLElement>();
let completionTimer = 0;
let timer = 0;
let alive = true;
const rounds = computed(() => (online.state?.rounds ?? []).filter(r => !r.source || r.source === 'hunao'));
const onlineRound = computed(() => rounds.value.find(r => r.id === selected.value?.slug));
const races = computed<Race[]>(() => community.value ? rounds.value.map((r, i) => {
  const circuit = f1.data.races.find(race => race.slug === r.slug || r.title.includes(race.title));
  return { round: i + 1, raceId: i, slug: r.id, tz: 'UTC', officialName: r.title, title: r.title,
    city: circuit?.city ?? '', country: circuit?.country ?? '', image: resolveServerImage(r.image || '') || circuit?.image || '',
    startDate: r.deadline, endDate: r.deadline, sprint: false, sessions: [],
    results: { race: [], qualifying: [], sprint: [], sprintQualifying: [], practice: [] } };
}) : f1.data.races);
const phase = (race: Race) => community.value ? rounds.value.find(r => r.id === race.slug)?.phase ?? 'locked' : phaseOf(race, now.value);
const deadlineFor = (race: Race) => community.value ? rounds.value.find(r => r.id === race.slug)?.deadline ?? '' : deadlineOf(race);
const savedFor = (race: Race) => community.value ? !!rounds.value.find(r => r.id === race.slug)?.mine : !!predict.entries[race.slug]?.officialQuestions;
const rewardFor = (race: Race) => community.value ? rounds.value.find(r => r.id === race.slug)?.mine?.score?.points : savedFor(race) && predict.entries[race.slug]?.settled ? predict.entries[race.slug]?.reward : undefined;
const orderedRaces = computed(() => {
  const focus = races.value.find((r) => phase(r) === "open");
  return focus ? [focus, ...races.value.filter((r) => r.slug !== focus.slug)] : races.value;
});
const questions = computed<Question[]>(() => community.value
  ? (onlineRound.value?.questions ?? []).map(q => communityQuestion(q, onlineRound.value?.result?.[q.id], onlineRound.value?.multiplier ?? 1))
  : selected.value ? reviewQuestions(selected.value) : []);
const current = computed(() => questions.value[index.value]);
const currentMultiplier = computed(() => community.value ? (onlineRound.value?.multiplier ?? 1) * (onlineRound.value?.questions[index.value]?.multiplier ?? 1) : OFFICIAL_MULTIPLIER);
const published = (race: Race) => community.value ? !!rounds.value.find(r => r.id === race.slug)?.result
  : !!predict.entries[race.slug]?.officialQuestions?.some(q => q.answer?.length) || !!gameFor(race)?.questions.some(q => publishedAnswer(q).length);
const failedImages = ref(new Set<string>());
const questionImage = computed(() => community.value ? resolveServerImage(current.value?.image) : '');
function imageFailed(event: Event) {
  const source = (event.target as HTMLImageElement).getAttribute('src');
  if (source) failedImages.value = new Set(failedImages.value).add(source);
}
const canEdit = computed(() => !!selected.value && (community.value
  ? online.connected && !!online.user && onlineRound.value?.phase === 'open' && now.value + online.offset < Date.parse(onlineRound.value.deadline) && revision.value === onlineRound.value.revision
  : phaseOf(selected.value, now.value) === 'open'));
const editable = computed(() => canEdit.value && !current.value?.locked);
const done = computed(() => questions.value.filter((q) => completeQuestion(q, answers.value[q.id])).length);
const picked = computed(() => selections(answers.value[current.value?.id ?? ""]));
const currentComplete = computed(() => !!current.value && completeQuestion(current.value, answers.value[current.value.id]));
const slotOrder = computed(() => current.value?.presentation === "podium" ? [1, 0, 2] : Array.from({ length: current.value?.multi ?? 1 }, (_, i) => i));
const option = (value: string) => current.value?.options.find((o) => o.value === value);
const displayPoints = (base: number) => community.value ? base : base * OFFICIAL_MULTIPLIER;
const points = (value: string) => displayPoints(option(value)?.points ?? 0);
const hits = computed(() => picked.value.filter(v => current.value?.answer.includes(v)).length);
const exact = computed(() => picked.value.filter((v, i) => current.value?.answer[i] === v).length);
const rangeIndex = computed(() => Math.max(0, current.value?.options.findIndex((o) => o.value === picked.value[0]) ?? 0));
const rangeFill = computed(() => `${rangeIndex.value / Math.max(1, (current.value?.options.length ?? 1) - 1) * 100}%`);
const deadline = computed(() => selected.value ? deadlineFor(selected.value) : "");
const countdown = computed(() => {
  const ms = Date.parse(deadline.value) - now.value - (community.value ? online.offset : 0);
  if (!(ms > 0)) return ["00", "00", "00"];
  return [Math.floor(ms / 86400000), Math.floor(ms / 3600000) % 24, Math.floor(ms / 60000) % 60].map((v) => String(v).padStart(2, "0"));
});
async function sync() {
  if (busy.value) return;
  busy.value = true;
  failedImages.value = new Set();
  try {
    if (community.value) {
      await refreshOnline(season.value);
      season.value = online.state?.season;
      if (selected.value && !onlineRound.value) await returnToOverview();
      return;
    }
    await initOfficial();
    const race = selected.value ?? orderedRaces.value[0];
    const pending = races.value.filter(r => predict.entries[r.slug]?.officialQuestions && !predict.entries[r.slug]?.settled && phase(r) !== 'open');
    for (const item of new Set([race, ...pending])) if (item) await refreshOfficial(item);
    settleAll();
  } catch { /* The account component displays connection failures. */ }
  finally { busy.value = false; }
}
onMounted(() => {
  timer = window.setInterval(() => (now.value = Date.now()), 1000);
  void sync();
  poll = window.setInterval(() => {
    if (community.value || (selected.value && !canEdit.value && questions.value.some(q => !q.answer.length))) void sync();
  }, community.value ? 10000 : 60000);
});
onBeforeUnmount(() => { alive = false; window.clearInterval(timer); window.clearInterval(poll); window.clearTimeout(completionTimer); });
function loadOnlineDraft() {
  const r = onlineRound.value;
  answers.value = Object.fromEntries(Object.entries(r?.mine?.answers ?? {}).map(([id, value]) => [id, Array.isArray(value) ? value.join('|') : value]));
  boost.value = r?.mine?.boost ?? '';
  revision.value = r?.revision ?? 0;
  index.value = 0;
  message.value = '';
}
watch(() => online.user?.id, () => { if (community.value) { completion.value = undefined; loadOnlineDraft(); } });
function loadOfficialDraft(race: Race) {
  const entry = predict.entries[race.slug];
  answers.value = entry?.officialQuestions ? { ...entry.answers } : {};
  boost.value = entry?.officialQuestions ? entry.boost : '';
}
// 截止后只对照实际提交的内容，丢弃最后一次保存之后的草稿。
watch(() => selected.value && phase(selected.value), (next, previous) => {
  if (!selected.value || previous !== 'open' || next === 'open') return;
  if (community.value) loadOnlineDraft();
  else loadOfficialDraft(selected.value);
});
async function openQuiz(race: Race) {
  window.clearTimeout(completionTimer);
  completion.value = undefined;
  selected.value = race;
  index.value = 0;
  message.value = "";
  if (community.value) { loadOnlineDraft(); return; }
  loadOfficialDraft(race);
  if (!official.schedule.length) await initOfficial();
  if (!alive) return;
  await refreshOfficial(race);
  settleAll();
}
function choose(value: string) {
  if (!current.value || !editable.value) return;
  answers.value = { ...answers.value, [current.value.id]: value };
  message.value = "";
}
function changeRange(event: Event) {
  const value = current.value?.options[Number((event.target as HTMLInputElement).value)]?.value;
  if (value != null) choose(value);
}
async function returnToOverview() {
  window.clearTimeout(completionTimer);
  completion.value = undefined;
  selected.value = undefined;
  index.value = 0;
  message.value = "";
  await nextTick();
  if (alive) overviewHeading.value?.focus({ preventScroll: true });
}
async function finish() {
  if (!selected.value || completion.value || busy.value) return;
  now.value = Date.now();
  if (community.value) {
    if (!canEdit.value || done.value !== questions.value.length) { message.value = '请完成所有题目，截止前登录并提交。'; return; }
    busy.value = true;
    try {
      const submitted = Object.fromEntries(questions.value.map(q => [q.id, q.multi > 1 ? selections(answers.value[q.id]) : answers.value[q.id]]));
      await api(`/rounds/${onlineRound.value!.id}/entry`, 'PUT', { revision: revision.value, answers: submitted, boost: boost.value });
      completion.value = { title: onlineRound.value!.title, count: questions.value.length };
      await refreshOnline(season.value).catch(() => {});
    } catch (e) { message.value = e instanceof Error ? e.message : '提交失败'; return; }
    finally { busy.value = false; }
  } else {
    if (!saveOfficialEntry(selected.value, answers.value, boost.value)) {
      message.value = "请完整选择每一题；已截止的预测无法修改。";
      return;
    }
    completion.value = { title: roundFor(selected.value)?.name ?? selected.value.title, count: questions.value.length };
  }
  message.value = "";
  pickerDialog.value?.close();
  await nextTick();
  if (!alive) return;
  completionHeading.value?.focus({ preventScroll: true });
  completionTimer = window.setTimeout(() => { void returnToOverview(); }, 2600);
}
function toggleBoost() {
  if (!current.value || !editable.value || !currentComplete.value) return;
  boost.value = boost.value === current.value.id ? "" : current.value.id;
}

// 弹窗使用草稿；关闭时不会改动已有选项，也不会压缩领奖台的空槽位。
const pickerDialog = ref<HTMLDialogElement>();
const pickerOpen = ref(false);
const draft = ref<string[]>([]);
const activeSlot = ref(0);
const search = ref("");
const filteredOptions = computed(() => current.value?.options.filter((o) => `${o.value} ${o.team ?? ""}`.toLowerCase().includes(search.value.trim().toLowerCase())) ?? []);
async function openPicker(slot: number) {
  if (!current.value || !editable.value) return;
  draft.value = Array.from({ length: current.value.multi }, (_, i) => picked.value[i] ?? "");
  activeSlot.value = slot;
  search.value = "";
  pickerOpen.value = true;
  await nextTick();
  pickerDialog.value?.showModal();
}
function draftPick(value: string) {
  if (!editable.value) return;
  const previous = draft.value.indexOf(value);
  if (previous >= 0 && previous !== activeSlot.value) return;
  draft.value[activeSlot.value] = draft.value[activeSlot.value] === value ? "" : value;
  const empty = draft.value.findIndex((v) => !v);
  if (empty >= 0) activeSlot.value = empty;
}
function savePicks() {
  if (!current.value || !editable.value) return;
  answers.value = { ...answers.value, [current.value.id]: draft.value.join("|") };
  if (!completeQuestion(current.value, answers.value[current.value.id]) && boost.value === current.value.id) boost.value = "";
  pickerDialog.value?.close();
}
watch(index, () => {
  pickerDialog.value?.close();
  if (quizScroll.value) quizScroll.value.scrollTop = 0;
  const rail = questionNavigation.value;
  const active = rail?.querySelector<HTMLElement>('[aria-current="step"]');
  if (!rail || !active) return;
  const railBox = rail.getBoundingClientRect();
  const activeBox = active.getBoundingClientRect();
  if (activeBox.left < railBox.left + 12) rail.scrollLeft += activeBox.left - railBox.left - 12;
  else if (activeBox.right > railBox.right - 12) rail.scrollLeft += activeBox.right - railBox.right + 12;
}, { flush: 'post' });
watch(editable, (value) => { if (!value) pickerDialog.value?.close(); });
const normalized = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function imageFor(name: string, kind: Question["kind"] = current.value?.kind ?? "driver") {
  const custom = community.value ? resolveServerImage(option(name)?.image || '') : '';
  if (custom && !failedImages.value.has(custom)) return custom;
  if (kind === 'choice') return '';
  if (kind === "team") {
    const team = f1.data.teams.find((t) => normalized(t.name) === normalized(name));
    const fallback = (team && teamPic(team)) || f1.data.teamLogos?.[name] || "";
    return failedImages.value.has(fallback) ? '' : fallback;
  }
  const driver = f1.data.drivers.find((d) => normalized(d.name) === normalized(name));
  const fallback = driver ? driverPic(driver) || driver.headshot : "";
  return failedImages.value.has(fallback) ? '' : fallback;
}
const teamName = (name: string) => option(name)?.team || f1.data.drivers.find((d) => normalized(d.name) === normalized(name))?.team || "";
const colorFor = (name: string) => f1.data.teamColors?.[current.value?.kind === "team" ? name : teamName(name)] || "#777780";
const shortName = (value: string) => value.split(" ").map((p) => p[0]).join("").slice(0, 2);
</script>

<template>
  <section class="page">
    <header class="head ui-page-header">
      <div><span class="ui-page-eyebrow">{{ pageEyebrow }}</span><div class="ui-page-title-row">
        <h1 ref="overviewHeading" class="ui-page-title" tabindex="-1">{{ community ? '胡闹预测' : '官方预测' }}</h1>
        <span v-if="!community" class="ui-tag gold">积分 ×{{ OFFICIAL_MULTIPLIER }}</span>
        <span class="ui-tag light">{{ selected ? `${done} / ${questions.length} 已作答` : `${races.length} 站` }}</span>
      </div></div>
      <div class="source ui-page-description"><select v-if="community" v-model="season" class="ui-input" aria-label="赛季" :disabled="busy" @change="returnToOverview().then(sync)"><option v-for="s in online.state?.seasons" :key="s" :value="s">{{ s }}</option></select><span v-else>{{ official.error ? '已保存的官网题库' : official.live ? '官网题库已同步' : '官网题库' }}</span><button class="ui-btn ghost small" type="button" :disabled="busy || !!completion" @click="sync">{{ busy ? '同步中…' : '刷新题目' }}</button></div>
    </header>
    <slot name="modes" />
    <OnlineAccount v-if="community && !online.user" class="prediction-account" @changed="sync" />
    <p v-if="!community && official.error" class="notice" role="status">{{ official.error }}</p>
    <section v-if="completion" class="completion ui-scroll" aria-labelledby="completion-title">
      <div class="completion-card">
        <div class="completion-mark" aria-hidden="true">✓</div>
        <span class="completion-eyebrow">{{ completion.title }}</span>
        <h2 id="completion-title" ref="completionHeading" tabindex="-1">COMPLETE</h2>
        <p role="status">{{ completion.count }} / {{ completion.count }} 题已完成，预测已保存</p>
        <small>截止前可随时修改，正在返回预测主界面…</small>
        <div class="completion-progress" aria-hidden="true"><i /></div>
        <button type="button" class="ui-btn ghost" @click="returnToOverview">返回预测</button>
      </div>
    </section>
    <div v-else-if="!selected" class="wrap ui-scroll">
      <p v-if="community && !online.connected" class="empty-state">{{ busy ? '正在加载比赛…' : '暂时无法获取比赛，请稍后重试。' }}</p>
      <p v-else-if="!races.length" class="empty-state">下一场胡闹预测尚未开放</p>
      <div class="list">
        <article v-for="race in orderedRaces" :key="race.slug" class="race-card" :class="phase(race)" :style="race.image ? { backgroundImage: `url(${race.image})` } : undefined">
          <div class="card-body"><span class="round">ROUND {{ String(race.round).padStart(2, '0') }}</span><h2>{{ race.title }}</h2><p>{{ community ? `${rounds.find(r => r.id === race.slug)?.participants ?? 0} 人参与` : `${race.city} · ${raceWindow(race)}` }}<span v-if="rewardFor(race) !== undefined"> · 已得 {{ rewardFor(race) }} Pitcoins</span></p>
            <div class="card-foot"><span>截止 {{ localStamp(deadlineFor(race)).full }}<small v-if="savedFor(race)"> · 已保存预测</small></span><button type="button" class="ui-btn small" :class="{ primary: phase(race) === 'open' }" @click="openQuiz(race)">{{ published(race) ? '查看答案' : phase(race) !== 'open' ? '查看题目' : savedFor(race) ? '修改预测' : '做出预测' }}</button></div>
          </div>
        </article>
      </div>
    </div>
    <div v-else class="game-wrap">
      <div class="race-bar">
        <button type="button" class="ui-btn ghost small" @click="returnToOverview"><Icon name="back" :size="16" /> 返回</button>
        <div class="race-title"><b>{{ community ? onlineRound?.title : roundFor(selected)?.name ?? selected.title }}</b><small>ROUND {{ selected.round }} · {{ community ? '胡闹预测' : '官方预测' }}</small></div>
        <div v-if="phase(selected) === 'open'" class="countdown" :title="`截止 ${localStamp(deadline).full}`"><span v-for="(value, i) in countdown" :key="i"><b>{{ value }}</b><small>{{ ['天', '时', '分'][i] }}</small></span></div><span v-else class="ui-tag light">{{ current?.answer.length ? '答案已公布' : '等待公布答案' }}</span>
      </div>
      <p v-if="community && !online.user" class="notice">登录后即可作答</p>
      <p v-if="community && (onlineRound?.multiplier ?? 1) > 1" class="notice">活动奖励 ×{{ onlineRound?.multiplier }} · 本场全部题目生效</p>
      <p v-if="community && onlineRound && revision !== onlineRound.revision && !onlineRound.result" class="notice">题目已更新。<button class="ui-btn small" @click="loadOnlineDraft">载入最新题目</button></p>
      <template v-if="current">
        <div ref="quizScroll" class="quiz-scroll ui-scroll">
        <section class="quiz" :data-question="current.id">
          <div class="question-copy"><span class="q-number">Q{{ index + 1 }}</span><h2 :title="current.originalLabel">{{ current.label }}</h2><p>{{ current.hint }}</p><img v-if="questionImage && !failedImages.has(questionImage)" class="question-image" :src="questionImage" :alt="`${current.label}配图`" referrerpolicy="no-referrer" @error="imageFailed" /><small v-else-if="questionImage" class="image-unavailable">题目配图暂不可用</small></div>
          <div class="answer-area">
            <p v-if="currentMultiplier > 1" class="multiplier-note">本题积分 ×{{ currentMultiplier }} · 选项分值已含倍数{{ current.ordered ? '，名次奖励另计' : '' }}</p>
            <div v-if="current.answer.length" class="result-answer">
              <strong>正确选项</strong>
              <div v-for="(value, place) in current.answer" :key="value" class="result-choice">
                <b v-if="current.ordered">P{{ place + 1 }}</b>
                <img v-if="imageFor(value)" :src="imageFor(value)" alt="" @error="imageFailed" />
                <b>{{ optionLabel(value) }}</b><small>{{ points(value) }} Pitcoins</small>
              </div>
              <strong>我的选择{{ boost === current.id ? ' · 双倍卡 ×2' : '' }}</strong>
              <template v-if="currentComplete">
                <div v-for="(value, place) in picked" :key="value" class="my-choice">
                  <b v-if="current.ordered">P{{ place + 1 }}</b>
                  <span>{{ optionLabel(value) }}</span>
                  <small>{{ !current.answer.includes(value) ? '未命中' : !current.ordered ? '命中' : current.answer[place] === value ? '名次命中 ×2' : '车手命中' }}</small>
                </div>
                <b>{{ hits === current.multi && (!current.ordered || exact === hits) ? '全部命中' : `命中 ${hits} / ${current.multi}` }}{{ current.ordered ? ` · 名次命中 ${exact} / ${current.multi}` : '' }}</b>
              </template>
              <span v-else>未作答</span>
            </div>
            <template v-else>
            <div v-if="current.presentation === 'podium' || current.presentation === 'picker'" class="slots" :class="{ podium: current.presentation === 'podium' }">
              <div v-for="slot in slotOrder" :key="slot" class="podium-place" :class="`place-${slot + 1}`">
                <button type="button" class="driver-slot" :class="{ filled: picked[slot] }" :disabled="!editable" :aria-label="current.ordered ? `选择第 ${slot + 1} 名车手` : `选择${current.kind === 'team' ? '车队' : '车手'}`" :style="{ '--team': colorFor(picked[slot] ?? '') }" @click="openPicker(slot)">
                  <template v-if="picked[slot]"><img v-if="imageFor(picked[slot]!)" :src="imageFor(picked[slot]!)" @error="imageFailed" alt="" :class="{ 'team-image': current.kind === 'team' }" /><span v-else class="initials">{{ shortName(picked[slot]!) }}</span><span class="slot-name">{{ picked[slot] }}<small>{{ points(picked[slot]!) }} Pitcoins</small></span></template>
                  <span v-else class="add">＋<small>添加{{ current.kind === 'team' ? '车队' : '车手' }}</small></span>
                </button>
                <span v-if="current.ordered" class="position"><b>{{ slot + 1 }}</b><small>{{ ['st', 'nd', 'rd'][slot] }}</small></span>
              </div>
            </div>
            <div v-else-if="current.presentation === 'range'" class="range-answer">
              <img v-if="picked[0] && imageFor(picked[0])" class="range-option-image" :src="imageFor(picked[0])" @error="imageFailed" :alt="picked[0]" referrerpolicy="no-referrer" /><output>{{ picked[0] || '—' }}<small>{{ picked[0] ? points(picked[0]) : 0 }} Pitcoins</small></output>
              <input type="range" class="ui-range" min="0" :max="current.options.length - 1" step="1" :value="rangeIndex" :style="{ '--fill': rangeFill }" :disabled="!editable" :aria-label="current.label" :aria-valuetext="picked[0] || '未选择'" @input="changeRange" />
              <div class="range-stops"><button v-for="o in current.options" :key="o.value" type="button" :class="{ on: picked[0] === o.value }" :disabled="!editable" @click="choose(o.value)">{{ optionLabel(o.value) }}</button></div>
            </div>
            <div v-else class="options" :class="{ duel: current.presentation === 'duel', portraits: current.kind !== 'choice' }" role="radiogroup" :aria-label="current.label">
              <button v-for="o in current.options" :key="o.value" type="button" class="option" :class="{ on: picked[0] === o.value }" role="radio" :aria-checked="picked[0] === o.value" :disabled="!editable" :style="{ '--team': colorFor(o.value) }" @click="choose(o.value)"><div v-if="current.kind !== 'choice' || imageFor(o.value)" class="option-image"><img v-if="imageFor(o.value)" :src="imageFor(o.value)" @error="imageFailed" alt="" :class="{ 'team-image': current.kind === 'team' }" /><span v-else>{{ shortName(o.value) }}</span></div><span class="option-name">{{ optionLabel(o.value) }}</span><span class="option-points">{{ displayPoints(o.points) }} <small>Pitcoins</small></span><i class="radio-mark">{{ picked[0] === o.value ? '✓' : '' }}</i></button>
              <span v-if="current.presentation === 'duel'" class="versus" aria-hidden="true">VS</span>
            </div>
            <button type="button" class="boost-button" :class="{ on: boost === current.id }" :disabled="!editable || !currentComplete" :aria-pressed="boost === current.id" @click="toggleBoost"><b>2×</b><span>{{ boost === current.id ? '双倍卡已使用' : '使用双倍卡' }}</span></button><small class="boost-note">每站限一题{{ boost && boost !== current.id ? ' · 点击可将双倍卡转移到本题' : '' }}</small>
            </template>
          </div>
        </section>
        </div>
        <footer class="q-foot"><div ref="questionNavigation" class="dots ui-scroll" aria-label="题目导航"><button v-for="(q, i) in questions" :key="q.id" type="button" class="dot" :class="{ done: completeQuestion(q, answers[q.id]), on: i === index, boosted: q.id === boost }" :aria-label="`第 ${i + 1} 题`" :aria-current="i === index ? 'step' : undefined" @click="index = i"><span>{{ i + 1 }}</span></button></div><div class="nav"><button type="button" class="ui-btn ghost" :disabled="index === 0 || busy" @click="index--"><Icon name="back" :size="14" /> 上一题</button><button v-if="index < questions.length - 1" type="button" class="ui-btn" :disabled="busy" @click="index++">下一题 <Icon name="forward" :size="14" /></button><button v-else-if="selected && phase(selected) !== 'open'" type="button" class="ui-btn" @click="returnToOverview">返回预测</button><button v-else type="button" class="ui-btn primary" :disabled="busy || !canEdit || done !== questions.length" @click="finish">{{ busy ? '保存中…' : '保存预测' }}</button></div></footer>
        <p class="save-message ui-scroll" role="status">{{ message || (index === questions.length - 1 && done !== questions.length && canEdit ? `还有 ${questions.length - done} 题未完成，点击进度圆点继续作答。` : '') }}</p>
      </template>
      <div v-else class="empty-state"><h2>{{ busy || (!community && official.loading) ? '正在加载题目…' : '本站题目暂不可用' }}</h2><button type="button" class="ui-btn" :disabled="busy" @click="sync">刷新题目</button></div>
    </div>
    <dialog ref="pickerDialog" class="picker-dialog" aria-labelledby="picker-title" @close="pickerOpen = false" @click="($event.target === pickerDialog) && pickerDialog?.close()">
      <template v-if="pickerOpen && current">
        <header class="picker-head"><h2 id="picker-title">选择{{ current.kind === 'team' ? '车队' : '车手' }}</h2><button type="button" class="ui-btn ghost small" aria-label="关闭选择列表" @click="pickerDialog?.close()">×</button></header>
        <div class="picker-slots"><button v-for="(_, i) in draft" :key="i" type="button" :class="{ active: activeSlot === i }" @click="activeSlot = i"><b>{{ current.ordered ? `${i + 1}${['st', 'nd', 'rd'][i]}` : '已选' }}</b><small>{{ draft[i] || '待选择' }}</small></button></div>
        <input v-model="search" class="ui-input search" placeholder="搜索车手或车队" aria-label="搜索选项" />
        <div class="picker-columns"><span>{{ current.kind === 'team' ? '车队' : '车手' }}</span><span>机会</span><span>Pitcoins</span></div>
        <div class="pick-list ui-scroll"><button v-for="o in filteredOptions" :key="o.value" type="button" class="pick" :class="{ on: draft.includes(o.value) }" :disabled="draft.includes(o.value) && draft[activeSlot] !== o.value" :aria-label="`${o.value}，${displayPoints(o.points)} Pitcoins`" :aria-pressed="draft.includes(o.value)" @click="draftPick(o.value)"><img v-if="imageFor(o.value)" :src="imageFor(o.value)" @error="imageFailed" alt="" /><span v-else class="pick-initials">{{ shortName(o.value) }}</span><span class="pick-name"><b>{{ o.value }}</b><small>{{ o.team || (current.kind === 'driver' ? teamName(o.value) : '') }}</small></span><span class="chance" :style="{ '--chance': `${o.chance ?? 0}%` }" :title="o.chance === undefined ? '未设置机会值' : `机会值 ${o.chance}%`">{{ o.chance === undefined ? '—' : '⚑' }}</span><span class="pick-points">{{ displayPoints(o.points) }} <small>Pitcoins</small></span><span class="pick-add">{{ draft.includes(o.value) ? '✓' : '＋' }}</span></button><p v-if="!filteredOptions.length" class="no-results">没有匹配的选项</p></div>
        <footer class="picker-foot"><button type="button" class="ui-btn primary" :disabled="!editable" @click="savePicks">保存选择</button><button type="button" class="ui-btn ghost" @click="draft = draft.map(() => '')">清空选择</button></footer>
      </template>
    </dialog>
  </section>
</template>

<style scoped>
.multiplier-note { font-size:12px; line-height:1.6; text-align:center; color:var(--c-700); margin:0 0 12px; }
.image-unavailable { display:block; margin-top:12px; color:var(--ink-3); font-size:12px; }
.question-image { display:block; width:100%; max-height:220px; object-fit:contain; margin:16px auto 0; border-radius:12px; }
.range-option-image { display:block; max-width:100%; height:110px; object-fit:contain; margin:0 auto 12px; }
.prediction-account { flex:none; margin:0 20px 12px 16px; }
.source select { max-width:110px; }
.result-answer { width:100%; display:grid; gap:10px; color:var(--ink); font-size:14px; overflow-wrap:anywhere; }
.result-answer strong { color:var(--ink-2); font-size:13px; }
.result-choice { display:flex; align-items:center; gap:10px; padding:8px 12px; min-height:50px; border-left:3px solid #159866; background:color-mix(in srgb,#159866 10%,var(--surface)); border-radius:6px; }
.result-choice img { width:42px; height:42px; object-fit:contain; }
.my-choice { display:flex; gap:10px; align-items:center; padding:4px 12px; }
.result-choice small,.my-choice small { margin-left:auto; white-space:nowrap; color:var(--ink-2); }
.result-choice b:first-child,.my-choice b { flex:none; }
.ui-page-title-row { flex-wrap:wrap; }
.slots:not(.podium) { flex-wrap:wrap; }
.picker-slots { overflow-x:auto; justify-content:flex-start; }
.range-stops { flex-wrap:wrap; }
.option-name,.slot-name,.pick-name b { overflow-wrap:anywhere; }
.page { height:100%; display:flex; flex-direction:column; overflow:hidden; }
.completion { flex:1; min-height:0; overflow:auto; display:grid; place-items:center; padding:28px 20px; }
.completion-card { width:min(100%,620px); padding:42px 24px; box-sizing:border-box; border-radius:24px; background:var(--surface); box-shadow:var(--shadow-paper); text-align:center; animation:complete-in .35s var(--ease-out); }
.completion-mark { display:grid; place-items:center; width:76px; height:76px; margin:0 auto 24px; border-radius:50%; background:var(--c-100); color:var(--c-600); font:800 40px/1 var(--font); }
.completion-eyebrow { display:block; color:var(--ink-3); font-size:14px; font-weight:700; }
.completion h2 { margin:14px 0 18px; color:var(--c-600); font:900 clamp(32px,6cqw,58px)/1.1 var(--font-latin); letter-spacing:.05em; }
.completion p { margin:0 0 10px; font-size:17px; font-weight:800; }
.completion small { display:block; color:var(--ink-3); font-size:13px; line-height:1.6; }
.completion-progress { height:4px; max-width:240px; margin:24px auto 16px; background:var(--c-100); border-radius:4px; overflow:hidden; }
.completion-progress i { display:block; height:100%; background:var(--c-500); transform-origin:left; animation:complete-progress 2.6s linear both; }
@keyframes complete-in { from { opacity:0; transform:translateY(12px); } to { opacity:1; transform:translateY(0); } }
@keyframes complete-progress { from { transform:scaleX(0); } to { transform:scaleX(1); } }
@media (prefers-reduced-motion: reduce) { .completion-card,.completion-progress i { animation:none; } }
.head { display:flex; justify-content:space-between; align-items:center; gap:12px; }
.source { display:flex; align-items:center; gap:8px; }.notice { padding:4px 20px 8px 16px; color:var(--ink-3); font-size:var(--fs-caption); }
.wrap { flex:1; min-height:0; overflow:auto; padding:0 20px 18px 16px; }.list { display:grid; gap:12px; }
.game-wrap { flex:1; min-height:0; min-width:0; display:flex; flex-direction:column; overflow:hidden; padding:0 20px 8px 16px; }
.game-wrap > .notice { flex:none; }
.quiz-scroll { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; container:quiz-stage / size; border-radius:24px; background:var(--surface); box-shadow:var(--shadow-paper); }
.race-card { border-radius:var(--radius-l); background:#17171e center/cover; overflow:hidden; color:white; }.card-body { padding:20px 24px; background:linear-gradient(90deg,#111119ef,#11111980); }.round { font:800 11px var(--font-latin); letter-spacing:.14em; color:#ff8e83; }.race-card h2 { font:800 24px/1.3 var(--font-latin); margin:8px 0; }.race-card p,.card-foot { font-size:var(--fs-label); color:#e0dfe3; }.card-foot { margin-top:16px; display:flex; justify-content:space-between; align-items:center; gap:12px; }.locked,.scored { filter:saturate(.45); }
.race-bar { flex:none; display:flex; align-items:center; gap:16px; min-height:68px; margin-bottom:14px; }.race-title { display:flex; flex-direction:column; gap:5px; flex:1; min-width:0; }.race-title b { font:800 22px var(--font-latin); }.race-title small { color:var(--ink-3); font-size:11px; }.countdown { display:flex; gap:16px; }.countdown span { display:flex; align-items:baseline; gap:4px; }.countdown b { font:800 24px var(--font-latin); }.countdown small { color:var(--ink-3); }
.quiz { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.1fr); gap:32px; padding:36px; min-height:100%; align-content:center; }
.question-copy { display:flex; flex-direction:column; justify-content:flex-start; min-width:0; }.q-number { font:900 52px/1 var(--font-latin); color:var(--ink-3); margin-bottom:24px; }.question-copy h2 { font:900 23px/1.5 var(--font); margin-bottom:10px; overflow-wrap:anywhere; }.question-copy p { font-size:13px; color:var(--ink-3); line-height:1.7; }.answer-area { display:flex; flex-direction:column; align-items:center; justify-content:center; min-width:0; }
.slots { display:flex; justify-content:center; align-items:flex-start; gap:12px; width:100%; }.podium-place { width:150px; min-width:0; text-align:center; }.podium .podium-place { flex:1; }.podium .place-2 { margin-top:18px; }.podium .place-3 { margin-top:34px; }
.driver-slot { width:100%; height:180px; padding:0; border:0; border-radius:20px; overflow:hidden; position:relative; cursor:pointer; color:var(--ink); background:color-mix(in srgb,var(--ink) 4%,var(--surface)); }.driver-slot.filled { background:linear-gradient(150deg,color-mix(in srgb,var(--team) 45%,var(--surface)),var(--surface)); }.driver-slot img { width:100%; height:124px; object-fit:contain; object-position:bottom; }.driver-slot .team-image { padding:22px 8px; }.slot-name { display:block; font-size:11px; font-weight:800; line-height:1.25; padding:0 4px; }.slot-name small { display:block; margin-top:5px; color:var(--ink-3); font-size:10px; }.initials { display:grid; place-content:center; height:124px; font:800 32px var(--font-latin); }.add { display:flex; flex-direction:column; align-items:center; gap:18px; font:400 32px var(--font); color:var(--ink-3); }.add small { font-size:11px; }.position { display:block; margin-top:12px; color:var(--ink-3); }.position b { font:900 36px var(--font-latin); }.position small { font:500 17px var(--font-latin); }
.options { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; width:100%; position:relative; }.option { position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; min-height:90px; border:2px solid transparent; border-radius:18px; padding:16px 12px; background:color-mix(in srgb,var(--ink) 4%,var(--surface)); color:var(--ink); cursor:pointer; }.option.on { border-color:var(--c-500); background:color-mix(in srgb,var(--c-100) 35%,var(--surface)); }.option-name { font-size:14px; font-weight:800; }.option-points { font:800 17px var(--font-latin); }.option-points small { font:600 11px var(--font); }.option-image { height:90px; width:100%; background:linear-gradient(150deg,color-mix(in srgb,var(--team) 25%,transparent),transparent); border-radius:12px; display:grid; place-items:center; }.option-image img { height:100%; max-width:100%; object-fit:contain; }.option-image .team-image { padding:16px; }.radio-mark { width:17px; height:17px; border-radius:50%; border:1px solid var(--ink-3); display:grid; place-items:center; font-size:11px; font-style:normal; }.on .radio-mark { background:var(--c-500); border-color:var(--c-500); color:var(--on-accent); }.duel { gap:30px; }.duel .option-image { height:150px; }.duel .option { padding:8px 8px 14px; }.versus { position:absolute; top:42%; left:50%; transform:translate(-50%,-50%); font:900 22px var(--font-latin); }
.boost-button { display:flex; align-items:center; gap:10px; border:1px solid var(--c-200); border-radius:30px; background:var(--surface); color:var(--ink-3); padding:4px 15px 4px 4px; margin-top:30px; cursor:pointer; font-weight:800; }.boost-button b { display:grid; place-items:center; width:40px; height:40px; border-radius:50%; background:var(--ink-3); color:var(--surface); font:900 14px var(--font-latin); }.boost-button.on { border-color:var(--c-500); color:var(--c-700); }.boost-button.on b { background:var(--c-500); color:var(--on-accent); }.boost-note { font-size:10px; color:var(--ink-3); margin-top:8px; text-align:center; }button:disabled { cursor:default; }.boost-button:disabled { opacity:.45; }.option:disabled,.driver-slot:disabled { opacity:.8; }
.range-answer { width:100%; padding:24px 0; }.range-answer output { display:block; text-align:center; font:900 50px var(--font-latin); margin-bottom:35px; }.range-answer output small { display:block; margin-top:12px; font:700 14px var(--font); color:var(--ink-3); }.range-stops { display:flex; justify-content:space-between; margin-top:12px; gap:4px; }.range-stops button { background:none; border:0; padding:6px; color:var(--ink-3); cursor:pointer; font:700 12px var(--font-latin); }.range-stops button.on { color:var(--c-700); background:var(--c-100); border-radius:8px; }
.q-foot { flex:none; display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:20px; height:76px; padding-top:8px; }
.nav { display:grid; grid-template-columns:repeat(2,112px); gap:8px; }
.nav .ui-btn { width:100%; height:40px; padding:0 10px; white-space:nowrap; font-size:13px; }
.dots { display:flex; align-items:flex-start; flex-wrap:nowrap; gap:13px; position:relative; width:100%; min-width:0; height:58px; padding:12px 10px 22px; overflow-x:auto; overflow-y:hidden; scroll-behavior:auto; }
.dot { flex:none; position:relative; width:18px; height:18px; padding:0; border:2px solid var(--c-200); border-radius:50%; background:var(--surface); cursor:pointer; z-index:1; }
.dot:not(:last-child)::after { content:""; height:2px; width:13px; background:var(--c-200); position:absolute; top:6px; left:16px; }
.dot span { position:absolute; top:22px; left:50%; transform:translateX(-50%); color:var(--ink-3); font-size:9px; }
.dot.done { background:var(--c-500); border-color:var(--c-500); }.dot.on { box-shadow:0 0 0 5px var(--c-500),0 0 0 8px var(--surface); border-color:var(--surface); }.dot.boosted { background:var(--gold); }
.save-message { flex:none; height:36px; line-height:18px; margin:0; padding:0; overflow:auto; overflow-wrap:anywhere; font-size:12px; color:var(--ink-2); text-align:right; }
.empty-state { text-align:center; padding:60px 20px; }.empty-state p { margin:16px 0; }
.picker-dialog { width:min(576px,92vw); max-height:min(830px,92vh); height:830px; border:0; border-radius:22px; padding:0; color:var(--ink); background:var(--surface); box-shadow:0 24px 100px #0005; overflow:hidden; }.picker-dialog[open] { display:flex; flex-direction:column; }.picker-dialog::backdrop { background:#08080b80; backdrop-filter:blur(3px); }.picker-head { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; flex:none; }.picker-head h2 { font-size:15px; }.picker-slots { display:flex; justify-content:center; gap:14px; padding:16px; background:#15151e; flex:none; }.picker-slots button { max-width:145px; min-width:90px; border:2px solid transparent; padding:8px 10px; border-radius:14px; background:#ffffff14; color:white; cursor:pointer; }.picker-slots button.active { border-color:var(--c-500); }.picker-slots b { font:800 15px var(--font-latin); }.picker-slots small { display:block; margin-top:8px; font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.search { margin:12px 16px 8px; width:calc(100% - 32px); flex:none; }.picker-columns { display:grid; grid-template-columns:1fr 50px 76px; margin:0 16px 6px; border-radius:20px; padding:5px 20px; background:var(--c-100); color:var(--ink-3); font-size:11px; flex:none; }
.pick-list { flex:1; min-height:0; overflow:auto; padding:0 12px; }.pick { display:flex; align-items:center; gap:12px; width:100%; border:2px solid transparent; border-radius:18px; background:color-mix(in srgb,var(--ink) 3%,var(--surface)); color:var(--ink); padding:10px; margin:0 0 8px; text-align:left; cursor:pointer; }.pick.on { border-color:var(--c-500); }.pick:disabled { opacity:.55; }.pick img,.pick-initials { flex:none; width:44px; height:44px; border-radius:50%; object-fit:contain; background:var(--c-100); }.pick-initials { display:grid; place-items:center; font-size:12px; font-weight:800; }.pick-name { flex:1; min-width:0; }.pick-name b { font-size:14px; display:block; }.pick-name small { font-size:11px; color:var(--ink-3); margin-top:5px; display:block; }.pick-points { width:48px; text-align:right; flex:none; font:800 13px var(--font-latin); }.pick-points small { font:500 10px var(--font); }.chance { flex:none; display:grid; place-items:center; width:27px; height:27px; border-radius:50%; background:radial-gradient(circle,var(--surface) 58%,transparent 60%),conic-gradient(var(--c-500) var(--chance),var(--c-100) 0); font-size:14px; }.pick-add { width:30px; height:30px; flex:none; display:grid; place-items:center; border-radius:50%; background:var(--c-100); font-size:21px; }.picker-foot { padding:12px 16px; display:flex; flex-direction:column; gap:8px; flex:none; }.no-results { padding:24px; text-align:center; color:var(--ink-3); }
.option-image { display:flex; align-items:center; justify-content:center; overflow:hidden; flex:none; }
.option-image img { display:block; width:100%; height:100%; min-height:0; max-height:100%; }
@container panel (max-width:1100px) { .quiz { padding:24px; gap:22px; }.question-copy h2 { font-size:20px; }.driver-slot { height:165px; }.driver-slot img,.initials { height:110px; }.dots { gap:10px; }.dot:not(:last-child)::after { width:10px; }.race-title b { font-size:18px; } }
@container panel (max-width:800px) { .quiz { grid-template-columns:1fr; align-content:start; }.q-number { font-size:36px; margin-bottom:12px; }.answer-area { max-width:420px; width:100%; margin:auto; }.source>span { display:none; }.countdown { gap:8px; }.card-foot { align-items:flex-start; flex-direction:column; }.q-foot { grid-template-columns:minmax(0,1fr); grid-template-rows:58px 40px; gap:0; height:106px; }.nav { justify-self:end; } }
.picker-slots { justify-content:flex-start; }
.pick-points { width:64px; }
@container quiz-stage (max-width:480px) {
  .quiz { grid-template-columns:minmax(0,1fr); padding:16px; gap:16px; }
  .option { min-width:0; padding-inline:6px; }
  .option-points small { display:block; }
  .result-choice,.my-choice { gap:6px; padding-inline:6px; }
  .result-choice img { width:32px; height:32px; }
}
@container panel (max-width:600px) { .head { flex-wrap:wrap; }.race-bar { flex-wrap:wrap; gap:10px; }.race-title { flex-basis:60%; }.picker-slots button { min-width:80px; }.slots { gap:6px; }.driver-slot .slot-name { font-size:10px; } }
@container quiz-stage (max-height:380px) {
  .quiz { padding:18px 22px; gap:18px; align-content:start; }
  .q-number { font-size:36px; margin-bottom:12px; }
  .question-copy h2 { font-size:20px; }
  .driver-slot { height:124px; border-radius:14px; }
  .driver-slot img,.initials { height:78px; }
  .position { margin-top:6px; }.position b { font-size:24px; }.position small { font-size:12px; }
  .podium .place-2 { margin-top:12px; }.podium .place-3 { margin-top:24px; }
  .boost-button { margin-top:12px; }.boost-button b { width:28px; height:28px; }
  .boost-note { margin-top:4px; }
  .duel .option-image { height:86px; }.duel .option { gap:6px; }
  .range-answer { padding:10px 0; }.range-answer output { font-size:38px; margin-bottom:16px; }
}
</style>
