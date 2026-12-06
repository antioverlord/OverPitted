<script setup lang="ts">
// 数据页：积分榜（车手 / 车队）与每站成绩（正赛、排位、冲刺）。
import { computed, ref, watch } from "vue";
import type { Race, ResultRow } from "../data/types";
import { sameTeam, seasonPortraitCandidates, seasonLogoCandidates, seasonTeamColor } from "../data/season-visuals";
import { f1, picked } from "../stores/f1";
import { RESULT_YEARS, loadSeason, racesOf, season, standingsOf } from "../stores/season";
import { seasonChampions } from "../data/season-champions";
import DriverH2H from "./DriverH2H.vue";
import ImagePreview from "../ui/ImagePreview.vue";

type Kind = "race" | "qualifying" | "sprint" | "sprintQualifying";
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
const raceOptions = computed(() => races.value.filter(r => r.results.race.length || (r === selectedRace.value && Object.values(r.results).some(rows => rows.length))));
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
    { id: "qualifying" as Kind, label: "排位", rows: r.results.qualifying },
    { id: "sprint" as Kind, label: "冲刺赛", rows: r.results.sprint },
    { id: "sprintQualifying" as Kind, label: "冲刺排位", rows: r.results.sprintQualifying },
  ].filter((k) => k.rows.length > 0);
});
const activeKind = computed(() => kinds.value.find((k) => k.id === kind.value) ?? kinds.value[0]);
const rows = computed(() => activeKind.value?.rows ?? []);
const showQualiCols = computed(() => activeKind.value?.id === "qualifying" || activeKind.value?.id === "sprintQualifying");
const hasQualiStages = computed(() => rows.value.some(row => row.q1 || row.q2 || row.q3));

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
            <b>{{ shortTitle(r) }}</b>
            <small>{{ r.city }}</small>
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
            <span class="ui-eyebrow">ROUND {{ current.round }} · {{ current.country }}</span>
            <h2>{{ current.title }}</h2>
          </div>
          <div class="kinds">
            <button
              v-for="k in kinds" :key="k.id" type="button" class="ui-tab small"
              :class="{ on: k.id === activeKind?.id }" @click="kind = k.id"
            >
              {{ k.label }}
            </button>
          </div>
        </div>

        <div v-if="rows.length" class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th class="c-pos">名次</th>
                <th class="c-no">车号</th>
                <th class="c-driver">车手</th>
                <th class="c-team">车队</th>
                <template v-if="showQualiCols && hasQualiStages">
                  <th>Q1</th>
                  <th>Q2</th>
                  <th>Q3</th>
                </template>
                <th v-else-if="showQualiCols">排位时间</th>
                <template v-else>
                  <th class="c-num">圈数</th>
                  <th class="c-time">时间 / 退赛</th>
                  <th class="c-pts">积分</th>
                </template>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.code + row.pos" :class="{ podium: medal(row.pos) }">
                <td class="c-pos"><span class="pos-badge" :class="medal(row.pos)">{{ row.pos }}</span></td>
                <td class="c-no">{{ row.no }}</td>
                <td class="c-driver">
                  <span class="driver">
                    <button v-if="headshot(row)" type="button" class="image-trigger race-portrait" :style="{ '--portrait-zoom': season.year < 2024 ? 1.8 : 1.3 }"
                      :aria-label="`放大查看 ${season.year} ${row.driver} 车手头像`" @click="previewPortrait(headshot(row), row.driver, $event)">
                      <img :src="headshot(row)" :alt="row.driver" loading="lazy" @error="failedPortraits.add(headshot(row))" />
                    </button>
                    <i v-else class="avatar-fallback" :style="{ background: teamColor(row.team), color: textOn(teamColor(row.team)) }">{{ row.code || "?" }}</i>
                    <b>{{ row.driver }}</b>
                    <small>{{ row.code }}</small>
                  </span>
                </td>
                <td class="c-team">
                  <i class="swatch" :style="{ background: teamColor(row.team) }"></i>
                  {{ row.team }}
                </td>
                <template v-if="showQualiCols && hasQualiStages">
                  <td class="mono">{{ row.q1 || "—" }}</td>
                  <td class="mono">{{ row.q2 || "—" }}</td>
                  <td class="mono">{{ row.q3 || "—" }}</td>
                </template>
                <td v-else-if="showQualiCols" class="mono">{{ row.time || "—" }}</td>
                <template v-else>
                  <td class="c-num mono">{{ row.laps }}</td>
                  <td class="c-time mono">{{ row.time || "—" }}</td>
                  <td class="c-pts mono">{{ row.points }}</td>
                </template>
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
  display: block;
  font-size: var(--fs-body);
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rr-main small {
  display: block;
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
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
  overflow: auto;
  padding: 10px 20px 22px 16px;
}
.race-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 10px;
}
.race-head h2 {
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
  gap: 4px;
  flex-wrap: wrap;
}

.table-wrap {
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
  padding: 8px 10px;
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
  padding: 0 6px;
  border-radius: var(--radius-s);
  background: var(--c-100);
  font: 800 var(--fs-label)/20px var(--font-latin);
  text-align: center;
}
.pos-badge.gold {
  background: var(--gold-soft);
}
.pos-badge.silver {
  background: #eceff3;
  color: #2a2f36;
}
.pos-badge.bronze {
  background: #f3e2d0;
  color: #4a2c14;
}
.c-no {
  width: 44px;
  color: var(--ink-3);
  font-weight: 700;
}
.c-driver {
  min-width: 230px;
  width: 34%;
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
/* 车手头像给足尺寸，别裁成小方块。 */
.race-portrait,
.avatar-fallback {
  width: 84px;
  height: 92px;
  border-radius: 11px;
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
  font: 800 18px/1 var(--font-latin);
  color: #fff;
  font-style: normal;
}
.driver b {
  font-size: var(--fs-strong);
  font-weight: 800;
}
.driver small {
  font: 800 var(--fs-caption)/1 var(--font-latin);
  color: var(--ink-3);
}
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
