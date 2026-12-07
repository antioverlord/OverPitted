<script setup lang="ts">
// 数据页：积分榜（车手 / 车队）与完整比赛周末成绩。
import { computed, ref, watch } from "vue";
import type { Race, ResultRow } from "../data/types";
import { sameTeam, seasonPortraitCandidates, seasonLogoCandidates, seasonTeamColor } from "../data/season-visuals";
import { f1, picked } from "../stores/f1";
import { RESULT_YEARS, loadSeason, retrySeasonResults, racesOf, season, standingsOf } from "../stores/season";
import { hasF1Service } from '../stores/runtime';
import { seasonChampions } from "../data/season-champions";
import DriverH2H from "./DriverH2H.vue";
import ImagePreview from "../ui/ImagePreview.vue";
import CountryFlag from "../ui/CountryFlag.vue";

type Kind = "race" | "qualifying" | "qualifying1" | "qualifying2" | "sprint" | "sprintQualifying" | "practice1" | "practice2" | "practice3" | "practice4" | "warmup" | "startingGrid" | "sprintStartingGrid" | "fastestLaps" | "pitStops";
type Tab = "standings" | "races" | "h2h";

/** 深链：?tab=races 直接打开分站成绩。 */
const params = typeof location === "undefined" ? null : new URLSearchParams(location.search);
const tab = ref<Tab>(params?.get("tab") === "h2h" ? "h2h" : params?.get("tab") === "races" ? "races" : "standings");

// 日程允许预览下一年，成绩页只接受已经开放的赛季。
if (!RESULT_YEARS.includes(season.year)) void loadSeason(RESULT_YEARS[0]!);

const races = computed(() => racesOf(season.year));
const selectedRace = computed(() => {
  const key = picked.slug.trim().toLowerCase();
  return key ? races.value.find(r => r.slug.toLowerCase() === key || r.title.toLowerCase().includes(key)) : undefined;
});
const raceOptions = computed(() => races.value.filter(r => r.resultsIncomplete || Object.values(r.results).some(rows => Array.isArray(rows) && rows.length)));
const current = computed<Race | undefined>(() => {
  if (picked.slug.trim()) return selectedRace.value;
  return raceOptions.value[raceOptions.value.length - 1] ?? races.value[0];
});
const selectedRaceLabel = ref('');
watch(() => [picked.slug, selectedRace.value] as const, ([slug, race], previous) => {
  if (race) selectedRaceLabel.value = race.title;
  else if (slug !== previous?.[0]) selectedRaceLabel.value = slug;
}, { immediate: true });
const kind = ref<Kind>("race");
const kinds = computed<{ id: Kind; label: string; rows: ResultRow[] }[]>(() => {
  const r = current.value;
  if (!r) return [];
  return [
    { id: "race" as Kind, label: "正赛", rows: r.results.race },
    { id: "qualifying" as Kind, label: r.results.qualifying1?.length || r.results.qualifying2?.length ? "综合排位" : "排位", rows: r.results.qualifying },
    { id: "qualifying1" as Kind, label: "排位 1", rows: r.results.qualifying1 ?? [] },
    { id: "qualifying2" as Kind, label: "排位 2", rows: r.results.qualifying2 ?? [] },
    { id: "sprint" as Kind, label: "冲刺赛", rows: r.results.sprint },
    { id: "sprintQualifying" as Kind, label: "冲刺排位", rows: r.results.sprintQualifying },
    { id: "practice1" as Kind, label: "练习赛 1", rows: r.results.practice1 ?? r.results.practice ?? [] },
    { id: "practice2" as Kind, label: "练习赛 2", rows: r.results.practice2 ?? [] },
    { id: "practice3" as Kind, label: "练习赛 3", rows: r.results.practice3 ?? [] },
    { id: "practice4" as Kind, label: "练习赛 4", rows: r.results.practice4 ?? [] },
    { id: "warmup" as Kind, label: "热身赛", rows: r.results.warmup ?? [] },
    { id: "startingGrid" as Kind, label: "发车格", rows: r.results.startingGrid ?? [] },
    { id: "sprintStartingGrid" as Kind, label: "冲刺发车格", rows: r.results.sprintStartingGrid ?? [] },
    { id: "fastestLaps" as Kind, label: "最快圈", rows: r.results.fastestLaps ?? [] },
    { id: "pitStops" as Kind, label: "进站时间", rows: r.results.pitStops ?? [] },
  ].filter((k) => k.rows.length > 0);
});
const activeKind = computed(() => kinds.value.find((k) => k.id === kind.value) ?? kinds.value[0]);
const rows = computed(() => activeKind.value?.rows ?? []);
const isPitStops = computed(() => activeKind.value?.id === 'pitStops');
const isGrid = computed(() => activeKind.value?.id === 'startingGrid' || activeKind.value?.id === 'sprintStartingGrid');
const officialHeaders = computed(() => activeKind.value && current.value?.resultHeaders?.[activeKind.value.id]);
const normalizedHeader = (header: string) => header.toLowerCase().replace(/[\s./]/g, '');
const showRaceNumber = computed(() => !officialHeaders.value?.length || officialHeaders.value.some(header => ['no', 'number'].includes(normalizedHeader(header))));
const resultsUnavailable = computed(() => season.cache[season.year]?.resultsUnavailable === true);
type ResultColumn = { key: string; label: string; index?: number };
const resultColumns = computed<ResultColumn[]>(() => {
  const id = activeKind.value?.id;
  if (officialHeaders.value?.length) {
    const labels: Record<string, [string, string]> = {
      laps: ['laps', '圈数'], lap: ['lap', isPitStops.value ? '进站圈' : '所在圈'],
      timeofday: ['timeOfDay', isPitStops.value ? '进站时刻' : '完成时刻'],
      time: ['time', isPitStops.value ? '进站用时' : id === 'fastestLaps' ? '最快圈时间' : isGrid.value || id?.startsWith('qualifying') ? '排位时间' : '用时'],
      timegap: ['time', id?.startsWith('practice') || id === 'warmup' ? '最快圈 / 差距' : '用时 / 差距'],
      timeretired: ['time', '时间 / 退赛'], avgspeed: ['avgSpeed', '平均速度 (km/h)'],
      total: ['total', '累计用时'], gap: ['gap', '差距'], pts: ['points', '积分'], points: ['points', '积分'],
      q1: ['q1', 'Q1'], q2: ['q2', 'Q2'], q3: ['q3', 'Q3'],
    };
    return officialHeaders.value.flatMap((header, index) => {
      const normalized = normalizedHeader(header);
      if (['pos', 'position', 'no', 'number', 'driver', 'team', 'car', 'stops'].includes(normalized)) return [];
      const match = labels[normalized];
      return [{ key: match?.[0] || `source-${index}`, label: match?.[1] || header, index }];
    });
  }
  if (id?.startsWith('qualifying') || id === 'sprintQualifying') {
    const columns: { key: keyof ResultRow; label: string }[] = rows.value.some(row => row.q1 || row.q2 || row.q3)
      ? [{ key: 'q1', label: 'Q1' }, { key: 'q2', label: 'Q2' }, { key: 'q3', label: 'Q3' }]
      : [{ key: 'time', label: '排位时间' }];
    if (rows.value.some(row => row.laps)) columns.push({ key: 'laps', label: '圈数' });
    return columns;
  }
  if (id?.startsWith('practice') || id === 'warmup') return rows.value.some(row => row.gap)
    ? [{ key: 'time', label: '最快圈' }, { key: 'gap', label: '差距' }, { key: 'laps', label: '圈数' }]
    : [{ key: 'time', label: '最快圈 / 差距' }, { key: 'laps', label: '圈数' }];
  if (isGrid.value) return [{ key: 'time', label: '排位时间' }];
  if (id === 'fastestLaps') return [
    { key: 'lap', label: '所在圈' }, { key: 'timeOfDay', label: '完成时刻' },
    { key: 'time', label: '最快圈时间' }, { key: 'avgSpeed', label: '平均速度 (km/h)' },
  ];
  if (id === 'pitStops') return [
    { key: 'lap', label: '进站圈' }, { key: 'timeOfDay', label: '进站时刻' },
    { key: 'time', label: '进站用时' }, { key: 'total', label: '累计用时' },
  ];
  return [{ key: 'laps', label: '圈数' }, { key: 'time', label: '时间 / 退赛' }, { key: 'points', label: '积分' }];
});
const resultValue = (row: ResultRow, column: ResultColumn) => column.index !== undefined
  ? row.cells[column.index] ?? '' : row[column.key as keyof ResultRow] || '—';

// picked.slug 变化时切到那一站
watch(
  () => picked.slug,
  (s) => {
    if (s) {
      tab.value = "races";
      kind.value = "race";
    }
  },
  { immediate: true },
);

const pickRace = (r: Race) => {
  picked.slug = r.slug;
  kind.value = "race";
};

const teamColor = (team: string) => seasonTeamColor(season.year, team);
const imagePreview = ref<InstanceType<typeof ImagePreview>>();
const previewPortrait = (src: string, name: string, event: MouseEvent) => imagePreview.value?.open({ src, name, year: season.year, kind: 'portrait' }, event.currentTarget as HTMLElement);
const logoBackground = (team: string) => season.year >= 2024 ? teamColor(team) : 'var(--c-100)';
const previewTeam = (src: string, team: string, event: MouseEvent) => imagePreview.value?.open({ src, name: team, year: season.year, kind: 'logo', background: logoBackground(team) }, event.currentTarget as HTMLElement);
const medal = (pos: string) => (pos === "1" ? "gold" : pos === "2" ? "silver" : pos === "3" ? "bronze" : "");
const failedPortraits = ref(new Set<string>());
const driverImage = (name: string, code = "", fallback = "", team = "") => {
  const currentDriver = season.year === f1.data.season
    ? f1.data.drivers.find((d) => d.name === name && sameTeam(d.team, team)) : undefined;
  const candidates = seasonPortraitCandidates(season.year, name, team, [
    fallback, currentDriver?.headshot ?? "",
    ...races.value.flatMap((r) => [...r.results.race, ...r.results.qualifying])
      .filter((r) => r.driver === name && sameTeam(r.team, team)).map((r) => r.img),
  ]);
  return candidates.find((url) => url && !failedPortraits.value.has(url)) || "";
};
const headshot = (row: ResultRow) => driverImage(row.driver, row.code, row.img, row.team);

const standingsDrivers = computed(() => standingsOf(season.year).drivers);
const standingsTeams = computed(() => standingsOf(season.year).teams);
const failedLogos = ref(new Set<string>());
const teamLogos = computed(() => Object.fromEntries(standingsTeams.value.map(({ team }) => {
  const remote = races.value.flatMap((race) => [...race.results.race, ...race.results.qualifying])
    .filter(row => sameTeam(row.team, team)).map(row => row.teamLogo);
  if (season.year === f1.data.season) remote.push(f1.data.teamLogos?.[team] ?? "");
  return [team, seasonLogoCandidates(season.year, team, remote).find(url => !failedLogos.value.has(url)) ?? ""];
})));
const resultLogo = (row: ResultRow) => teamLogos.value[row.team] || (row.teamLogo && !failedLogos.value.has(row.teamLogo) ? row.teamLogo : '');
const h2hColors = computed(() => Object.fromEntries(standingsTeams.value.map((t) => [t.team, teamColor(t.team)])));
const driverMax = computed(() => Math.max(1, ...standingsDrivers.value.map((d) => Number(d.points) || 0)));
const teamMax = computed(() => Math.max(1, ...standingsTeams.value.map((t) => Number(t.points) || 0)));
const leader = computed(() => standingsDrivers.value[0]);

const champions = computed(() => seasonChampions(season.year, f1.data.season, races.value, standingsOf(season.year)));
const wdc = computed(() => champions.value.driver);
const wcc = computed(() => champions.value.team);
const isWdc = (name: string) => !!wdc.value && name === wdc.value;
const isWcc = (team: string) => !!wcc.value && team === wcc.value;

const shortTitle = (r: Race) => r.title.replace(" Grand Prix", "");
const pad2 = (n: number) => String(n).padStart(2, "0");

/** 车队色上的文字色：亮的用深字，暗的用白字。 */const textOn = (hex: string) => {
  const h = (hex || "").replace("#", "");
  if (h.length < 6) return "#fff";
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.58 ? "#12100F" : "#FFFFFF";
};
/** 领跑标签：用领跑车手的车队底色，不跟主题走。 */
const leaderTag = computed(() => {
  const d = leader.value;
  if (!d) return null;
  const bg = teamColor(d.team);
  return { bg, fg: textOn(bg), text: `领跑 ${d.name} · ${d.points} 分` };
});

// ---- 年份切换：1950–2026（车队榜 1958 起；数组按年份从大到小，+1 是更早的年份）
const shiftYear = (dir: number) => {
  const i = RESULT_YEARS.indexOf(season.year) + dir;
  const next = RESULT_YEARS[i];
  if (next === undefined) return;
  void loadSeason(next);
};
</script>

<template>
  <section class="page">
    <header class="head ui-page-header">
      <span class="ui-page-eyebrow">{{ season.year }} SEASON · RESULTS</span>
      <div class="head-row ui-page-title-row">
        <h1 class="ui-page-title">数据</h1>
        <span class="ui-tag light">{{ raceOptions.length }} 站有成绩</span>
        <span
          v-if="leaderTag" class="ui-tag leader"
          :style="{ background: leaderTag.bg, color: leaderTag.fg }"
        >{{ leaderTag.text }}</span>
        <span v-if="wdc" class="ui-tag gold">WDC {{ wdc }}</span>
        <span v-if="wcc" class="ui-tag gold">WCC {{ wcc }}</span>
        <div class="year-nav">
          <button type="button" class="ui-btn ghost small" aria-label="上一年" @click="shiftYear(1)">‹</button>
          <b>{{ season.year }}</b>
          <button type="button" class="ui-btn ghost small" aria-label="下一年" @click="shiftYear(-1)">›</button>
        </div>
      </div>
      <p v-if="season.loading" class="ui-muted">正在抓取 {{ season.year }} 赛季…</p>
      <p v-else-if="season.error" class="ui-error">{{ season.error }}</p>
      <button v-if="resultsUnavailable && hasF1Service" type="button" class="ui-btn ghost small retry-season" :disabled="season.loading" @click="retrySeasonResults(season.year)">{{ season.loading ? '正在加载…' : '重新加载成绩' }}</button>
    </header>

    <div class="tabs">
      <button type="button" class="ui-tab" :class="{ on: tab === 'standings' }" @click="tab = 'standings'">积分榜</button>
      <button type="button" class="ui-tab" :class="{ on: tab === 'races' }" @click="tab = 'races'">分站成绩</button>
      <button type="button" class="ui-tab" :class="{ on: tab === 'h2h' }" @click="tab = 'h2h'">H2H 车手对比</button>
    </div>

    <!-- 积分榜 -->
    <div v-if="tab === 'standings'" class="cols ui-scroll">
      <section class="card">
        <h2 class="ui-label">车手积分榜 <small>{{ standingsDrivers.length }}</small></h2>
        <ol class="board">
          <li v-for="d in standingsDrivers" :key="d.code + d.pos" :class="{ champ: isWdc(d.name) }">
            <span class="pos" :class="medal(d.pos)">{{ d.pos }}</span>
            <span class="who">
              <b :class="{ gold: isWdc(d.name) }">
                <button v-if="driverImage(d.name, d.code, '', d.team)" type="button" class="image-trigger standing-portrait-trigger"
                  :aria-label="`放大查看 ${season.year} ${d.name} 车手头像`" @click="previewPortrait(driverImage(d.name, d.code, '', d.team), d.name, $event)">
                  <img class="standing-portrait" :src="driverImage(d.name, d.code, '', d.team)" :alt="`${season.year} ${d.name}`" loading="lazy" @error="failedPortraits.add(driverImage(d.name, d.code, '', d.team))" />
                </button>
                <i class="code-chip" :style="{ background: teamColor(d.team), color: textOn(teamColor(d.team)) }">{{ d.code || d.name.slice(0, 2) }}</i>
                <span class="entry-name">{{ d.name }}</span>
                <i v-if="isWdc(d.name)" class="wc">WDC</i>
              </b>
              <small>{{ d.team }} · {{ d.nationality }}</small>
              <i class="bar">
                <i :style="{ width: `${(Number(d.points) / driverMax) * 100}%`, background: teamColor(d.team) }"></i>
              </i>
            </span>
            <span class="pts">{{ d.points }}</span>
          </li>
        </ol>
      </section>

      <section class="card">
        <h2 class="ui-label">车队积分榜 <small>{{ standingsTeams.length }}</small></h2>
        <ol class="board teams">
          <li v-for="t in standingsTeams" :key="t.team" :class="{ champ: isWcc(t.team) }">
            <span class="pos" :class="medal(t.pos)">{{ t.pos }}</span>
            <span class="who">
              <b :class="{ gold: isWcc(t.team) }">
                <button v-if="teamLogos[t.team] && !failedLogos.has(teamLogos[t.team]!)" type="button" class="image-trigger team-logo"
                  :aria-label="`放大查看 ${season.year} ${t.team} 车队标志`" :style="{ background: season.year >= 2024 ? teamColor(t.team) : 'transparent' }"
                  @click="previewTeam(teamLogos[t.team]!, t.team, $event)">
                  <img :src="teamLogos[t.team]" :alt="`${season.year} ${t.team}`" @error="failedLogos.add(teamLogos[t.team]!)" />
                </button>
                <span v-else class="team-logo" :style="{ background: teamColor(t.team), color: textOn(teamColor(t.team)) }">{{ t.team.slice(0, 2) }}</span>
                <span class="entry-name">{{ t.team }}</span>
                <i v-if="isWcc(t.team)" class="wc">WCC</i>
              </b>
              <i class="bar">
                <i :style="{ width: `${(Number(t.points) / teamMax) * 100}%`, background: teamColor(t.team) }"></i>
              </i>
            </span>
            <span class="pts">{{ t.points }}</span>
          </li>
        </ol>
      </section>
    </div>

    <!-- 分站成绩 -->
    <DriverH2H v-else-if="tab === 'h2h'" :races="races" :drivers="standingsDrivers" :year="season.year" :colors="h2hColors" />
    <div v-else class="races-view">
      <aside class="race-list ui-scroll" aria-label="分站">
        <button
          v-for="r in raceOptions" :key="r.slug" type="button" class="rr"
          :class="{ on: r.slug === current?.slug }" @click="pickRace(r)"
        >
          <span class="rr-round">R{{ pad2(r.round) }}</span>
          <span class="rr-main">
            <b><span>{{ shortTitle(r) }}</span><CountryFlag :race="r" :year="season.year" /></b>
            <small><span>{{ r.city || r.country }}</span></small>
          </span>
          <i v-if="r.sprint" class="rr-s" title="冲刺周末">S</i>
        </button>
      </aside>

      <div class="race-body ui-scroll">
        <div v-if="picked.slug && !current && !season.loading" class="ui-empty selected-race-missing">
          {{ season.year }} 赛季没有「{{ selectedRaceLabel || picked.slug }}」的比赛记录。请选择其他分站，或切换年份继续查看这一站。
        </div>
        <div v-else-if="!raceOptions.length && !current && !season.loading" class="ui-empty">
          {{ season.year }} 赛季还没有比赛结果，等这一站跑完再来。
        </div>
        <div v-if="current" class="race-head">
          <div>
            <span class="ui-eyebrow">ROUND {{ current.round }} · {{ current.city || current.country }}</span>
            <h2><span>{{ current.title }}</span></h2>
          </div>
          <div class="kinds">
            <button
              v-for="k in kinds" :key="k.id" type="button" class="ui-tab small"
              :class="{ on: k.id === activeKind?.id }" :aria-pressed="k.id === activeKind?.id" @click="kind = k.id"
            >
              {{ k.label }}
            </button>
          </div>
        </div>

        <div v-if="current?.resultsIncomplete" class="results-incomplete" role="status">
          <span>部分官方成绩暂时未能加载，已保留现有记录。</span>
          <button v-if="hasF1Service" type="button" class="ui-btn ghost small" :disabled="season.loading" @click="retrySeasonResults(season.year)">{{ season.loading ? '正在补齐…' : '重试补齐' }}</button>
        </div>
        <div v-if="activeKind" class="result-meta">
          <span>{{ activeKind.label }} · {{ rows.length }} {{ isPitStops ? '条进站记录' : '位车手' }}</span>
          <span v-if="activeKind.id === 'race' && current?.resultsProvisional" class="result-provisional" role="status">官方成绩仍待最终裁定</span>
        </div>

        <div v-if="rows.length" class="table-wrap" tabindex="0" :aria-label="`${activeKind?.label}成绩表，可横向滚动查看全部列`">
          <table class="tbl">
            <thead>
              <tr>
                <th class="c-pos">{{ isPitStops ? '进站次数' : isGrid ? '发车位' : '名次' }}</th>
                <th v-if="showRaceNumber" class="c-no">车号</th>
                <th class="c-driver">车手</th>
                <th class="c-team">车队</th>
                <th v-for="col in resultColumns" :key="col.key" :class="{ 'c-pts': col.key === 'points' }">{{ col.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in rows" :key="`${activeKind?.id}-${row.no}-${row.driver}-${index}`">
                <td class="c-pos"><span class="pos-badge">{{ (isPitStops ? row.stops : row.pos) || '—' }}</span></td>
                <td v-if="showRaceNumber" class="c-no">{{ row.no }}</td>
                <td class="c-driver">
                  <span class="driver">
                    <button v-if="headshot(row)" type="button" class="image-trigger race-portrait" :style="{ '--portrait-zoom': season.year < 2024 ? 1.8 : 1.3 }"
                      :aria-label="`放大查看 ${season.year} ${row.driver} 车手头像`" @click="previewPortrait(headshot(row), row.driver, $event)">
                      <img :src="headshot(row)" :alt="row.driver" loading="lazy" @error="failedPortraits.add(headshot(row))" />
                    </button>
                    <i v-else class="avatar-fallback" :style="{ background: teamColor(row.team), color: textOn(teamColor(row.team)) }">{{ row.code || "?" }}</i>
                    <b>{{ row.driver }}</b>
                  </span>
                </td>
                <td class="c-team">
                  <span class="result-team">
                    <button v-if="resultLogo(row)" type="button" class="image-trigger result-team-logo" :style="{ background: logoBackground(row.team) }"
                      :aria-label="`放大查看 ${season.year} ${row.team} 车队标志`" @click="previewTeam(resultLogo(row), row.team, $event)">
                      <img :src="resultLogo(row)" :alt="row.team" loading="lazy" @error="failedLogos.add(resultLogo(row))" />
                    </button>
                    <i v-else class="swatch" :style="{ background: teamColor(row.team) }"></i>
                    {{ row.team }}
                  </span>
                </td>
                <td v-for="col in resultColumns" :key="col.key" class="mono" :class="{ 'c-pts': col.key === 'points' }">{{ resultValue(row, col) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else-if="current && !season.loading" class="ui-empty">这一站还没有该场次的数据</div>
      </div>
    </div>
    <ImagePreview ref="imagePreview" />
  </section>
</template>

<style scoped>
.standing-portrait { width:52px; height:58px; object-fit:cover; object-position:center top; border-radius:8px; flex:none; background:var(--c-100); }
.image-trigger { padding: 0; border: 0; font: inherit; cursor: zoom-in; color: inherit; }
.image-trigger:focus-visible { outline: 3px solid var(--c-500); outline-offset: 3px; }
.standing-portrait-trigger { display: inline-flex; flex: none; width: 52px; height: 58px; border-radius: 8px; background: none; }
.page {
  --fs-caption: 13px;
  --fs-label: 14px;
  --fs-body: 15px;
  --fs-strong: 16px;
  --fs-number: 22px;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.year-nav {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 2px;
}
.year-nav b {
  min-width: 4ch;
  text-align: center;
  font: 800 var(--fs-number)/1 var(--font-latin);
}
.head p {
  font-size: var(--fs-label);
  font-weight: 600;
}
.tabs {
  flex: none;
  display: flex;
  gap: 6px;
  padding: 0 20px 10px 16px;
  border-bottom: 1px solid var(--c-100);
}

/* 积分榜 */
.cols {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px;
  padding: 12px 20px 22px 16px;
  align-content: start;
}
.card {
  min-width: 0;
}
.board {
  margin: 0;
  padding: 0;
  list-style: none;
  background: var(--surface);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-paper);
  overflow: hidden;
}
.board li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
}
.board li + li {
  border-top: 1px solid var(--c-100);
}
.board li.champ {
  background: linear-gradient(90deg, color-mix(in srgb, var(--gold) 16%, transparent), transparent 70%);
}
.pos {
  flex: none;
  width: 22px;
  text-align: center;
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink-3);
}
.pos.gold {
  color: var(--gold);
}
.pos.silver {
  color: #9aa3ad;
}
.pos.bronze {
  color: #b87333;
}
.who {
  flex: 1;
  min-width: 0;
}
.who b {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fs-body);
  font-weight: 800;
  line-height: 1.35;
}
.entry-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* 车手缩写小色块：历史车手没有头像，用它补一个身份色。 */
.code-chip {
  flex: none;
  padding: 1px 4px;
  border-radius: 4px;
  color: #fff;
  font: 800 11px/1.4 var(--font-latin);
  font-style: normal;
  letter-spacing: 0.02em;
}
.who b.gold {
  color: var(--gold);
}
.team-logo { width: 76px; height: 58px; flex: none; display: inline-flex; align-items: center; justify-content: center; border-radius: 9px; font-size: 14px; }
.team-logo img { width: 66px; height: 48px; object-fit: contain; }
/* WDC / WCC 徽标：金底深字。 */
.wc {
  flex: none;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--gold);
  color: #3a2410;
  font: 800 11px/19px var(--font-latin);
  letter-spacing: 0.04em;
  font-style: normal;
}
.who small {
  display: block;
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
}
.bar {
  display: block;
  height: 6px;
  margin-top: 6px;
  border-radius: 3px;
  background: var(--c-100);
  overflow: hidden;
}
.bar > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  transition: width var(--dur-stage) var(--ease-out);
}
.pts {
  flex: none;
  font: 800 var(--fs-number)/1 var(--font-latin);
}

/* 分站成绩：左侧竖列表 + 右侧表格 */
.races-view {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border-top: 1px solid var(--c-100);
}
.race-list {
  flex: none;
  width: 208px;
  overflow: auto;
  padding: 8px 8px 16px;
  border-right: 1px solid var(--c-100);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.rr {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-m);
  background: none;
  text-align: left;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  transition: background var(--dur-fast);
}
.rr:hover {
  background: var(--c-100);
}
.rr.on {
  background: var(--surface);
  box-shadow: var(--shadow-paper), inset 0 0 0 2px var(--c-500);
}
.rr-round {
  flex: none;
  width: 34px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--c-700);
}
.rr-main {
  flex: 1;
  min-width: 0;
}
.rr-main b {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-body);
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rr-main small {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rr-main b > span, .rr-main small > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.rr-s {
  flex: none;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  background: var(--gold);
  color: #3a2410;
  font: 800 9px/15px var(--font-latin);
  font-style: normal;
  text-align: center;
}

.race-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  padding: 10px 20px 22px 16px;
}
.race-head {
  flex: none;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 10px;
}
.race-head h2 {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 3px 0 0;
  font: 800 var(--fs-heading)/1.2 var(--font);
}
/* ROUND 那一行放大一点，别用 eyebrow 的 10px。 */
.race-head .ui-eyebrow {
  font-size: 13px;
  letter-spacing: 0.16em;
}
.kinds {
  display: flex;
  width: 100%;
  gap: 4px;
  flex-wrap: wrap;
}
.result-meta { display: flex; flex: none; align-items: center; flex-wrap: wrap; gap: 5px 16px; padding: 0 0 10px; color: var(--ink-3); font-size: 12px; font-weight: 600; }
.results-incomplete { display: flex; flex: none; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 0; font-size: 13px; color: var(--ink-2); }

.table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.tbl {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  background: var(--surface);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-paper);
  overflow: hidden;
  font-size: var(--fs-body);
}
.tbl th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--c-100);
  padding: 8px 10px;
  text-align: left;
  font: 800 var(--fs-caption)/1.2 var(--font);
  color: var(--c-700);
  letter-spacing: 0.04em;
  white-space: nowrap;
}
.tbl td {
  padding: 12px 10px;
  border-top: 1px solid var(--c-100);
  vertical-align: middle;
  white-space: nowrap;
}
.tbl tbody tr:hover {
  background: color-mix(in srgb, var(--c-50) 70%, var(--surface));
}
.c-pos {
  width: 56px;
}
.pos-badge {
  display: inline-block;
  min-width: 24px;
  font: 600 var(--fs-label)/24px var(--font-latin);
}
.c-no {
  width: 44px;
  color: var(--ink-3);
  font-weight: 700;
}
.c-driver {
  min-width: 190px;
}
.c-team {
  min-width: 150px;
  color: var(--ink-2);
  font-weight: 700;
}
.driver {
  display: flex;
  align-items: center;
  gap: 10px;
}
/* 与官网成绩表一致的小头像和紧凑行距，点击仍可放大。 */
.race-portrait,
.avatar-fallback {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--c-100);
  flex: none;
}
.race-portrait img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  transform: scale(var(--portrait-zoom));
  transform-origin: center 12%;
}
.avatar-fallback {
  display: grid;
  place-items: center;
  font: 700 9px/1 var(--font-latin);
  color: #fff;
  font-style: normal;
}
.driver b {
  font-size: var(--fs-body);
  font-weight: 600;
}
.result-team { display: flex; align-items: center; gap: 8px; font-weight: 500; }
.result-team-logo { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 24px; height: 24px; border-radius: 50%; }
.result-team-logo img { width: 20px; height: 20px; object-fit: contain; }
.swatch {
  display: inline-block;
  width: 3px;
  height: 14px;
  margin-right: 6px;
  border-radius: 2px;
  vertical-align: -2px;
}
.mono {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.c-pts {
  text-align: right;
}
.c-time {
  min-width: 110px;
}

@container panel (max-width: 900px) {
  .cols {
    grid-template-columns: minmax(0, 1fr);
  }
  .race-list {
    width: 176px;
  }
}
</style>
