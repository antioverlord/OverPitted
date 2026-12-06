<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { Race, ResultRow, StandingDriver } from "../data/types";
import { compareDrivers, driverStats, position, qualifyingGap } from "../data/h2h";
import { sameTeam, seasonPortraitCandidates } from "../data/season-visuals";
import { f1 } from "../stores/f1";
import { season } from "../stores/season";
import H2HPoints from "./H2HPoints.vue";
import ImagePreview from "../ui/ImagePreview.vue";

const props = defineProps<{ races: Race[]; drivers: StandingDriver[]; year: number; colors: Record<string, string> }>();
const left = ref("");
const right = ref("");
const imagePreview = ref<InstanceType<typeof ImagePreview>>();
const previewPortrait = (index: number, event: MouseEvent) => imagePreview.value?.open({
  src: portraits.value[index] || '', name: index === 0 ? left.value : right.value, year: props.year, kind: 'portrait',
}, event.currentTarget as HTMLElement);
const options = computed(() => {
  const names = new Map(props.drivers.map((d) => [d.name, { name: d.name, team: d.team, points: d.points }]));
  for (const r of props.races) for (const d of [...r.results.race, ...r.results.qualifying]) {
    if (!names.has(d.driver)) names.set(d.driver, { name: d.driver, team: d.team, points: "—" });
  }
  return [...names.values()];
});
watch([options, () => season.loading], ([items, loading]) => {
  if (!items.length && loading && season.year === props.year) return;
  if (!items.some((d) => d.name === left.value)) left.value = items[0]?.name ?? "";
  if (right.value === left.value || !items.some((d) => d.name === right.value)) {
    const team = items.find((d) => d.name === left.value)?.team;
    right.value = (items.find((d) => d.name !== left.value && d.team === team) ?? items.find((d) => d.name !== left.value))?.name ?? "";
  }
}, { immediate: true });
const pair = computed(() => [left.value, right.value].map((name) => options.value.find((d) => d.name === name)));
const failedPortraits = ref(new Set<string>());
const portraits = computed(() => [left.value, right.value].map((name) => {
  const driver = props.year === f1.data.season ? f1.data.drivers.find((d) => d.name === name) : undefined;
  const team = options.value.find((d) => d.name === name)?.team ?? "";
  const results = props.races.flatMap((r) => [...r.results.race, ...r.results.qualifying])
    .filter((d) => d.driver === name && sameTeam(d.team, team));
  const candidates = seasonPortraitCandidates(props.year, name, team, [
    driver && sameTeam(driver.team, team) ? driver.headshot : "", ...results.map(d => d.img),
  ]);
  return candidates.find((src): src is string => !!src && !failedPortraits.value.has(src)) ?? "";
}));
const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("");
const stats = computed(() => [driverStats(props.races, left.value), driverStats(props.races, right.value)]);
const comparison = computed(() => compareDrivers(props.races, left.value, right.value));
type Stat = ReturnType<typeof driverStats>;
type Metric = { label: string; values: (string | number)[]; rates?: string[]; lower?: boolean };
const rate = (n: number, total: number) => total ? (100 * n / total).toFixed(1) + '%' : '—';
const statMetric = (label: string, key: keyof Stat, denominator?: keyof Stat, lower = false): Metric => ({
  label, values: stats.value.map(s => String(s[key])), lower,
  rates: denominator ? stats.value.map(s => rate(Number(s[key]), Number(s[denominator]))) : undefined,
});
const groups = computed(() => [
  { title: '赛季与正赛', items: [
    { label: '积分榜总分', values: pair.value.map(d => d?.points ?? '—') },
    statMetric('正赛记录', 'races'), statMetric('正赛冠军 / 胜率', 'wins', 'races'),
    statMetric('领奖台 / 领奖台率', 'podiums', 'races'), statMetric('积分完赛 / 比例', 'pointsFinishes', 'races'),
    statMetric('正赛所得积分', 'racePoints'), statMetric('场均正赛积分', 'pointsPerRace'),
    statMetric('最佳正赛名次', 'best', undefined, true), statMetric('平均正赛名次', 'raceAverage', undefined, true),
    statMetric('获列名次 / 比例', 'classified', 'races'), statMetric('正赛完成圈数', 'laps'),
  ] as Metric[] },
  { title: '排位表现', items: [
    statMetric('排位记录', 'qualifying'), statMetric('排位第一 / 比例', 'qualiWins', 'qualifying'),
    { label: '进入 Q3 / 比例', values: stats.value.map(s => s.q3Available ? s.q3 : '—'), rates: stats.value.map(s => s.q3Available ? rate(s.q3, s.qualifying) : '—') },
    statMetric('最佳排位', 'bestQuali', undefined, true), statMetric('平均排位', 'qualiAverage', undefined, true),
  ] as Metric[] },
  { title: '冲刺赛', items: [
    statMetric('冲刺记录', 'sprints'), statMetric('冲刺积分', 'sprintPoints'),
    statMetric('冲刺冠军 / 胜率', 'sprintWins', 'sprints'), statMetric('冲刺领奖台 / 比例', 'sprintPodiums', 'sprints'),
    statMetric('冲刺排位第一', 'sprintQualiWins'), statMetric('平均冲刺名次', 'sprintAverage', undefined, true),
  ] as Metric[] },
  { title: '退赛与未发车', items: [
    statMetric('正赛 DNF / 比例', 'dnfs', 'races', true), statMetric('未发车 DNS', 'dns', undefined, true), statMetric('取消资格 DSQ', 'dsq', undefined, true),
  ] as Metric[] },
]);
const metricWidth = (m: Metric, i: number) => {
  const a = Number(m.values[0]), b = Number(m.values[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '0%';
  return Math.max(0, Number(m.values[i])) / Math.max(1, a, b) * 100 + '%';
};
const metricBetter = (m: Metric, i: number) => {
  const a = Number(m.values[i]), b = Number(m.values[1 - i]);
  return Number.isFinite(a) && Number.isFinite(b) && (m.lower ? a < b : a > b);
};
const resultKind = ref<'race' | 'qualifying' | 'sprint' | 'sprintQualifying'>('race');
const resultKinds = [{ id: 'race', label: '正赛' }, { id: 'qualifying', label: '排位' }, { id: 'sprint', label: '冲刺赛' }, { id: 'sprintQualifying', label: '冲刺排位' }] as const;
const resultRows = computed(() => comparison.value.rows.filter(r => r[resultKind.value].some(Boolean)));
const isQualifying = computed(() => resultKind.value === 'qualifying' || resultKind.value === 'sprintQualifying');
const gapLabel = (rows: (ResultRow | undefined)[]) => {
  const gap = qualifyingGap(rows[0], rows[1]);
  return gap ? gap.stage + ' · ' + (gap.seconds > 0 ? '+' : '') + gap.seconds.toFixed(3) + 's' : '—';
};
const color = (index: number) => props.colors[pair.value[index]?.team ?? ""] ?? "var(--c-400)";
const place = (r?: ResultRow) => r ? (position(r) === null ? r.pos || "—" : `P${r.pos}`) : "—";
const ahead = (rows: (ResultRow | undefined)[], index: number) => {
  const a = position(rows[index]), b = position(rows[1 - index]);
  return a !== null && b !== null && a < b;
};
</script>

<template>
  <div class="h2h ui-scroll">
    <div v-if="options.length < 2" class="ui-empty">{{ year }} 赛季暂无足够的车手成绩可供对比。</div>
    <template v-else>
      <div class="drivers">
        <div class="driver" :style="{ '--team': color(0) }">
          <button v-if="portraits[0]" type="button" class="portrait image-trigger" :aria-label="`放大查看 ${year} ${left} 车手头像`" @click="previewPortrait(0, $event)">
            <img :key="portraits[0]" :src="portraits[0]" :alt="left" @error="failedPortraits.add(portraits[0]!)" />
          </button>
          <span v-else class="portrait"><b :aria-label="left">{{ initials(left) }}</b></span>
          <span>车手 A</span>
          <select v-model="left" class="ui-input" aria-label="H2H 车手 A">
            <option v-for="d in options" :key="d.name" :value="d.name" :disabled="d.name === right">{{ d.name }}</option>
          </select>
          <small>{{ pair[0]?.team }}</small>
        </div>
        <b class="versus">VS</b>
        <div class="driver" :style="{ '--team': color(1) }">
          <button v-if="portraits[1]" type="button" class="portrait image-trigger" :aria-label="`放大查看 ${year} ${right} 车手头像`" @click="previewPortrait(1, $event)">
            <img :key="portraits[1]" :src="portraits[1]" :alt="right" @error="failedPortraits.add(portraits[1]!)" />
          </button>
          <span v-else class="portrait"><b :aria-label="right">{{ initials(right) }}</b></span>
          <span>车手 B</span>
          <select v-model="right" class="ui-input" aria-label="H2H 车手 B">
            <option v-for="d in options" :key="d.name" :value="d.name" :disabled="d.name === left">{{ d.name }}</option>
          </select>
          <small>{{ pair[1]?.team }}</small>
        </div>
      </div>
      <div class="duels">
        <section v-for="kind in (['qualifying', 'race'] as const)" :key="kind" class="duel">
          <span>{{ kind === 'qualifying' ? '排位对决' : '正赛对决' }}</span>
          <div class="score"><b :style="{ borderColor: color(0) }">{{ comparison[kind].left }}</b><small>:</small><b :style="{ borderColor: color(1) }">{{ comparison[kind].right }}</b></div>
          <small>{{ comparison[kind].counted }} 场可比较<span v-if="comparison[kind].tied"> · {{ comparison[kind].tied }} 场同名次</span></small>
        </section>
      </div>
      <div v-if="comparison.sprint.counted || comparison.sprintQualifying.counted" class="sprint-duels">
        <span>冲刺对决 <b>{{ comparison.sprint.left }} : {{ comparison.sprint.right }}</b>（{{ comparison.sprint.counted }} 场）</span>
        <span>冲刺排位 <b>{{ comparison.sprintQualifying.left }} : {{ comparison.sprintQualifying.right }}</b>（{{ comparison.sprintQualifying.counted }} 场）</span>
      </div>
      <section v-for="group in groups" :key="group.title" class="metric-group">
        <h2>{{ group.title }}</h2>
        <div class="metrics">
          <div v-for="metric in group.items" :key="metric.label" class="metric">
            <div class="metric-value" :class="{ better: metricBetter(metric, 0) }"><b>{{ metric.values[0] }}</b><small v-if="metric.rates">{{ metric.rates[0] }}</small><i class="mini-bar"><i :style="{ width: metricWidth(metric, 0), background: '#087f8c' }" /></i></div>
            <span>{{ metric.label }}</span>
            <div class="metric-value" :class="{ better: metricBetter(metric, 1) }"><b>{{ metric.values[1] }}</b><small v-if="metric.rates">{{ metric.rates[1] }}</small><i class="mini-bar"><i :style="{ width: metricWidth(metric, 1), background: '#b65a12' }" /></i></div>
          </div>
        </div>
      </section>
      <p class="note">比例以该车手对应场次的结果记录数为分母（包含 DNS/DSQ）；积分完赛按正赛积分大于 0 统计。排位第一依据排位结果，不包含发车罚退。Q3 使用 Q3 时间或最终前十名次推定，无分节数据的历史赛季显示 —。对决和平均名次仅比较官方数字名次，缺席、NC、DSQ 不计，同名次不计胜负。</p>
      <div class="gap-summary"><b>同节排位平均时间差（A − B）</b><strong>{{ comparison.qualifyingGap === null ? '—' : (comparison.qualifyingGap > 0 ? '+' : '') + comparison.qualifyingGap.toFixed(3) + 's' }}</strong><small>{{ comparison.qualifyingGapCount }} 场 · 比较双方都有有效时间的最后同一节；负值表示 A 更快</small></div>
      <H2HPoints :points="comparison.trend" :left="left" :right="right" />
      <div class="round-head"><h2>逐站成绩 <small>{{ year }}</small></h2><div class="result-tabs"><button v-for="k in resultKinds" :key="k.id" class="ui-chip" :class="{ on: resultKind === k.id }" @click="resultKind = k.id">{{ k.label }}</button></div></div>
      <div class="results">
        <table>
          <thead><tr><th>分站</th><th>{{ left }}<small>{{ isQualifying ? '排位时间 / Q1 / Q2 / Q3' : '时间或状态 / 积分' }}</small></th><th>{{ right }}<small>{{ isQualifying ? '排位时间 / Q1 / Q2 / Q3' : '时间或状态 / 积分' }}</small></th><th>{{ isQualifying ? '同节时间差 A − B' : '本站积分差 A − B' }}</th></tr></thead>
          <tbody><tr v-for="r in resultRows" :key="r.slug">
            <th><small>R{{ String(r.round).padStart(2, '0') }}</small>{{ r.title }}</th>
            <td v-for="(row, i) in r[resultKind]" :key="i" :class="{ ahead: ahead(r[resultKind], i) }"><b>{{ place(row) }}</b>
              <template v-if="isQualifying">
                <small v-if="!row">无该场次成绩</small>
                <small v-else-if="row.time && !row.q1 && !row.q2 && !row.q3">排位 {{ row.time }}</small>
                <template v-else><small>Q1 {{ row.q1 || '—' }}</small><small>Q2 {{ row.q2 || '—' }}</small><small>Q3 {{ row.q3 || '—' }}</small></template>
              </template>
              <template v-else><small>{{ row?.time || '—' }}</small><small>{{ row ? (row.points || '0') + ' 分 · ' + (row.laps || '—') + ' 圈' : '未参赛' }}</small></template>
            </td>
            <td>{{ isQualifying ? gapLabel(r[resultKind]) : (Number(r[resultKind][0]?.points) || 0) - (Number(r[resultKind][1]?.points) || 0) }}</td>
          </tr></tbody>
        </table>
        <p v-if="!resultRows.length" class="ui-empty">本赛季暂无这类场次的对比成绩。</p>
      </div>
    </template>
    <ImagePreview ref="imagePreview" />
  </div>
</template>

<style scoped>
.h2h { flex: 1; min-height: 0; padding: 16px 20px 24px 16px; overflow: auto; }
.image-trigger { padding: 0; border: 0; color: inherit; font: inherit; cursor: zoom-in; }
.image-trigger:focus-visible { outline: 3px solid var(--c-500); outline-offset: 3px; }
.drivers { display: grid; grid-template-columns: minmax(0, 1fr) 60px minmax(0, 1fr); align-items: center; gap: 14px; }
.driver { display: grid; grid-template-columns: 88px minmax(0, 1fr); column-gap: 14px; row-gap: 8px; padding: 16px; border-top: 4px solid var(--team); background: var(--surface); border-radius: var(--radius-m); box-shadow: var(--shadow-paper); }
.driver > :not(.portrait) { grid-column: 2; }
.driver .portrait { grid-column: 1; grid-row: 1 / 4; align-self: stretch; min-height: 100px; overflow: hidden; display: grid; place-items: center; border-radius: 10px; background: linear-gradient(145deg, color-mix(in srgb, var(--team) 12%, var(--surface)), color-mix(in srgb, var(--team) 55%, var(--surface))); }
.portrait img { width: 100%; height: 112px; object-fit: cover; object-position: center top; }
.portrait b { font: 800 26px var(--font-latin); color: var(--ink); }
@container panel (max-width: 1000px) {
  .driver { grid-template-columns: 64px minmax(0, 1fr); padding: 12px; column-gap: 10px; }
  .portrait img { height: 96px; }
}
.driver span, .driver small { font-size: var(--fs-caption); color: var(--ink-3); font-weight: 700; }
.driver select { width: 100%; font-weight: 800; font-size: var(--fs-body); }
.versus { text-align: center; color: var(--ink-3); font: 800 20px var(--font-latin); }
.duels { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin: 16px 0; }
.duel { background: var(--surface); border: 1px solid var(--c-100); border-radius: var(--radius-m); text-align: center; padding: 16px; }
.duel > span { font-size: var(--fs-label); font-weight: 800; }
.duel > small { color: var(--ink-3); font-size: var(--fs-caption); }
.score { display: flex; justify-content: center; align-items: center; gap: 32px; margin: 10px 0; font: 800 36px var(--font-latin); }
.score small { font-size: 20px; color: var(--ink-3); }
.score b { border-bottom: 3px solid; padding-bottom: 4px; min-width: 2ch; }
.metrics { border-radius: var(--radius-m); background: var(--surface); overflow: hidden; }
.metric { display: grid; grid-template-columns: 1fr 1fr 1fr; text-align: center; align-items: center; padding: 10px; border-bottom: 1px solid var(--c-100); }
.metric span { font-size: var(--fs-label); color: var(--ink-2); }
.metric b { font: 700 18px/1.4 var(--font-latin); }
.note { color: var(--ink-3); font-size: var(--fs-caption); line-height: 1.7; margin: 12px 0 20px; }
.results { overflow: auto; border-radius: var(--radius-m); background: var(--surface); }
table { width: 100%; border-collapse: collapse; font-size: var(--fs-label); }
th, td { padding: 12px 10px; text-align: center; border-bottom: 1px solid var(--c-100); }
th:first-child { text-align: left; }
thead { background: var(--c-100); }
table small { display: block; color: var(--ink-3); font-size: var(--fs-caption); margin-top: 4px; font-weight: 500; }
td.ahead { background: color-mix(in srgb, var(--c-500) 8%, transparent); }
td.ahead b { color: var(--c-600); }

.metric-group { margin: 20px 0; }.metric-group h2, .round-head h2 { font-size: 17px; margin-bottom: 12px; }
.metric { grid-template-columns: minmax(0, 1fr) minmax(150px, 1fr) minmax(0, 1fr); gap: 18px; padding: 12px 20px; }
.metric-value { display: grid; gap: 4px; }.metric-value small { font: 12px system-ui; color: var(--ink-3); }.metric-value.better b { font-weight: 900; }
.mini-bar { display: block; width: 100%; height: 4px; background: var(--c-100); border-radius: 4px; overflow: hidden; }.mini-bar i { display: block; height: 100%; }
.sprint-duels { display: flex; justify-content: space-around; flex-wrap: wrap; gap: 16px; padding: 14px; border-radius: 10px; background: var(--surface); font-size: 13px; }
.gap-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; padding: 18px; background: var(--surface); border-radius: 12px; font-size: 13px; }.gap-summary strong { font: 700 20px var(--font-latin); }.gap-summary small { color: var(--ink-3); }
.round-head { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; align-items: center; margin: 16px 0; }.result-tabs { display: flex; gap: 6px; flex-wrap: wrap; }.round-head h2 { margin: 0; }.round-head small { color: var(--ink-3); font-size: 12px; }
</style>
