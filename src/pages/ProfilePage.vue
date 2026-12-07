<script setup lang="ts">
// 介绍页：车手与车队的资料。一行两位，同队排在一起，卡片底边是车队主色。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Driver, Team } from "../data/types";
import { driverPic, teamPic, ZH_NAME } from "../data/pic";
import { f1 } from "../stores/f1";
import { contentImage } from '../data/content-overrides';
import { loadSeason, racesOf } from "../stores/season";
import { ui } from "../stores/ui";
import Icon from "../ui/Icon.vue";
import HallOfFame from "./HallOfFame.vue";

type Tab = "drivers" | "teams" | "circuits" | "hallOfFame";
const circuitTarget = ui.circuitTarget;
ui.circuitTarget = null;
const tab = ref<Tab>(circuitTarget ? "circuits" : "drivers");
const active = ref<{ kind: "drivers" | "teams"; id: string } | null>(null);

const drivers = computed(() => f1.data.drivers);
const teams = computed(() => f1.data.teams);

/** 官网给每队算的"可访问色"，卡片色带、号码图、P 值都用它。 */
const colorOf = (team: string) =>
  f1.data.teamAccents?.[team] ?? f1.data.teamColors?.[team] ?? "var(--c-400)";
const cardColors = (team: string) => ({
  "--team": f1.data.teamColors?.[team] ?? "#777777",
  "--team-dark": f1.data.teamAccents?.[team] ?? "#333333",
});
const failedLogos = ref(new Set<string>());
const logoOf = (team: string) => {
  return [contentImage(f1.data.season, 'team-logo', team), f1.data.teamLogos?.[team] || '']
    .find(url => url && !failedLogos.value.has(url)) || '';
};
const teamPoints = (name: string) =>
  Number(f1.data.standings.teams.find((t) => t.team === name)?.points ?? 0) ||
  Number(teams.value.find((t) => t.name === name)?.season.points ?? 0);

const failedPhotos = ref(new Set<string>());
const driverImg = (d: Driver) => [driverPic(d), d.headshot].find(url => url && !failedPhotos.value.has(url)) || '';
const teamImg = (t: Team) => [teamPicOf(t), t.carImage].find(url => url && !failedPhotos.value.has(url)) || '';
const teamPicOf = (t: Team) => teamPic(t);

/** 车队按积分降序；队内两位正式车手在前，第三位起（替补）整体排到最后。 */
const driverRows = computed(() => {
  const sortedTeams = [...teams.value].sort((a, b) => teamPoints(b.name) - teamPoints(a.name));
  const main: { d: Driver; reserve: boolean }[] = [];
  const reserve: { d: Driver; reserve: boolean }[] = [];
  const used = new Set<string>();
  for (const t of sortedTeams) {
    const members = drivers.value
      .filter((d) => d.team === t.name)
      .sort((a, b) => Number(b.points) - Number(a.points));
    members.forEach((d, i) => {
      (i < 2 ? main : reserve).push({ d, reserve: i >= 2 });
      used.add(d.slug);
    });
  }
  for (const d of drivers.value) if (!used.has(d.slug)) reserve.push({ d, reserve: true });
  return [...main, ...reserve];
});

const teamRows = computed(() =>
  [...teams.value].sort((a, b) => teamPoints(b.name) - teamPoints(a.name)),
);

const activeDriver = computed(() =>
  active.value?.kind === "drivers" ? drivers.value.find((d) => d.slug === active.value?.id) : undefined,
);
const activeTeam = computed(() =>
  active.value?.kind === "teams" ? teams.value.find((t) => t.slug === active.value?.id) : undefined,
);

const openDriver = (d: Driver) => (active.value = { kind: "drivers", id: d.slug });
const openTeam = (t: Team) => (active.value = { kind: "teams", id: t.slug });
const close = () => (active.value = null);

const onKey = (e: KeyboardEvent) => {
  if (e.key === "Escape" && active.value) {
    e.stopPropagation();
    close();
  }
};
onMounted(() => window.addEventListener("keydown", onKey, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));

const pair = (label: string, value: string | number) => ({ label, value: String(value ?? "—") });

const driverSeason = (d: Driver) => [
  pair("年度名次", d.season.position || d.position || "—"),
  pair("赛季积分", d.points || d.season.points),
  pair("参赛场次", d.season.races),
  pair("分站冠军", d.season.wins),
  pair("领奖台", d.season.podiums),
  pair("杆位", d.season.poles),
  pair("前十", d.season.top10),
  pair("最快圈", d.season.fastestLaps),
  pair("退赛", d.season.dnfs),
  pair("冲刺赛", d.season.sprintRaces),
  pair("冲刺积分", d.season.sprintPoints),
  pair("冲刺冠军", d.season.sprintWins),
];

const driverCareer = (d: Driver) => [
  pair("出赛场次", d.career.entries),
  pair("生涯积分", d.career.points),
  pair("最佳完赛", d.career.highestFinish || "—"),
  pair("领奖台", d.career.podiums),
  pair("最佳发车", d.career.highestGrid || "—"),
  pair("杆位", d.career.poles),
  pair("世界冠军", d.career.championships),
  pair("退赛", d.career.dnfs),
];

const teamSeason = (t: Team) => [
  pair("年度名次", t.season.position),
  pair("赛季积分", t.season.points),
  pair("参赛场次", t.season.races),
  pair("分站冠军", t.season.wins),
  pair("领奖台", t.season.podiums),
  pair("杆位", t.season.poles),
  pair("前十", t.season.top10),
  pair("最快圈", t.season.fastestLaps),
  pair("退赛", t.season.dnfs),
];

const teamCareer = (t: Team) => [
  pair("出赛场次", t.career.entries),
  pair("队史积分", t.career.points),
  pair("最佳完赛", t.career.highestFinish || "—"),
  pair("领奖台", t.career.podiums),
  pair("最佳发车", t.career.highestGrid || "—"),
  pair("杆位", t.career.poles),
  pair("世界冠军", t.career.championships),
];

const teamInfo = (t: Team) => [
  pair("全名", t.profile.fullName || "—"),
  pair("基地", t.profile.base || "—"),
  pair("领队", t.profile.teamChief || "—"),
  pair("技术总监", t.profile.technicalChief || "—"),
  pair("底盘", t.profile.chassis || "—"),
  pair("动力单元", t.profile.powerUnit || "—"),
  pair("储备车手", t.profile.reserveDriver || "—"),
  pair("首次参赛", t.profile.firstEntry || "—"),
];

const zhName = (name: string) => ZH_NAME[name] ?? "";

// ---- 赛道
interface Circuit {
  name: string;
  city: string;
  country: string;
  length: string;
  laps: string;
  distance: string;
  firstGP: string;
  fastestLap: string;
  fastestLapDriver: string;
  fastestLapYear: string;
  trackImage: string;
  photo: string;
  photoSource: string;
  photoCredit: string;
}
const circuitYear = circuitTarget?.year ?? f1.data.season;
if (circuitYear !== f1.data.season) void loadSeason(circuitYear);
const circuits = computed(() => racesOf(circuitYear).map((r) => ({ slug: r.slug, title: r.title, city: r.city, country: r.country })));
const circuitSlug = ref(circuitTarget?.slug ?? f1.data.races[0]?.slug ?? "");
const circuit = ref<Circuit | null>(null);
const circuitBusy = ref(false);
const circuitError = ref("");
const circuitList = ref<HTMLElement>();
watch([tab, circuits, circuitSlug], async () => {
  if (tab.value !== "circuits") return;
  await nextTick();
  circuitList.value?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
}, { immediate: true });

watch(
  circuitSlug,
  async (slug, _previous, onCleanup) => {
    if (!slug) return;
    const abort = new AbortController();
    onCleanup(() => abort.abort());
    circuitBusy.value = true;
    circuitError.value = "";
    try {
      const res = await fetch(`/f1/circuit?year=${circuitYear}&slug=${encodeURIComponent(slug)}`, { signal: abort.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      circuit.value = (await res.json()) as Circuit;
    } catch (e) {
      if (abort.signal.aborted) return;
      circuit.value = null;
      circuitError.value = String((e as Error)?.message ?? e);
    } finally {
      if (!abort.signal.aborted) circuitBusy.value = false;
    }
  },
  { immediate: true },
);
</script>

<template>
  <section class="page">
    <header class="ui-page-header">
      <span class="ui-page-eyebrow">{{ tab === 'hallOfFame' ? 'WORLD CHAMPIONS · HALL OF FAME' : `${tab === 'circuits' ? circuitYear : f1.data.season} SEASON · PROFILE` }}</span>
      <div class="ui-page-title-row">
        <h1 class="ui-page-title">介绍</h1>
        <span v-if="tab !== 'hallOfFame'" class="ui-tag light">{{ drivers.length }} 车手</span>
        <span v-if="tab !== 'hallOfFame'" class="ui-tag light">{{ teams.length }} 车队</span>
      </div>
    </header>

    <div class="tabs">
      <button type="button" class="ui-tab" :class="{ on: tab === 'drivers' }" @click="tab = 'drivers'">车手</button>
      <button type="button" class="ui-tab" :class="{ on: tab === 'teams' }" @click="tab = 'teams'">车队</button>
      <button type="button" class="ui-tab" :class="{ on: tab === 'circuits' }" @click="tab = 'circuits'">赛道</button>
      <button type="button" class="ui-tab" :class="{ on: tab === 'hallOfFame' }" @click="tab = 'hallOfFame'">名人堂</button>
    </div>

    <HallOfFame v-if="tab === 'hallOfFame'" />

    <div v-if="tab === 'circuits'" class="circuits">
      <aside ref="circuitList" class="track-list ui-scroll">
        <button
          v-for="c in circuits" :key="c.slug" type="button" class="track-item"
          :class="{ on: c.slug === circuitSlug }" :data-circuit="c.slug" @click="circuitSlug = c.slug"
        >
          <span class="tno">{{ c.title.replace(" Grand Prix", "") }}</span>
          <small>{{ c.city }}</small>
        </button>
      </aside>

      <section class="track-body ui-scroll">
        <p v-if="circuitBusy" class="ui-muted">正在读取赛道信息…</p>
        <p v-else-if="circuitError" class="ui-error">{{ circuitError }}</p>
        <template v-else-if="circuit">
          <div class="track-head">
            <div class="track-map">
              <img v-if="circuit.trackImage" :src="circuit.trackImage" alt="" />
            </div>
            <div class="track-title">
              <span class="ui-eyebrow">{{ circuit.country }} · {{ circuit.city }}</span>
              <h2>{{ circuit.name || circuit.city }}</h2>
              <p class="ui-muted">{{ circuit.firstGP ? `首次举办 ${circuit.firstGP}` : "" }}</p>
            </div>
          </div>

          <ul class="track-facts">
            <li><small>赛道长度</small><b>{{ circuit.length || "—" }} km</b></li>
            <li><small>圈数</small><b>{{ circuit.laps || "—" }}</b></li>
            <li><small>比赛距离</small><b>{{ circuit.distance || "—" }} km</b></li>
            <li><small>首次举办</small><b>{{ circuit.firstGP || "—" }}</b></li>
          </ul>

          <h3 class="ui-label">最快圈</h3>
          <ul class="track-facts">
            <li><small>时间</small><b>{{ circuit.fastestLap || "—" }}</b></li>
            <li><small>车手</small><b>{{ circuit.fastestLapDriver || "—" }}</b></li>
            <li><small>年份</small><b>{{ circuit.fastestLapYear || "—" }}</b></li>
          </ul>

          <div v-if="circuit.photo" class="track-photo">
            <h3 class="ui-label">赛道实景</h3>
            <img :src="circuit.photo" :alt="`${circuit.name || circuit.city} 赛道实景`" loading="lazy" />
            <a v-if="circuit.photoSource" :href="circuit.photoSource" target="_blank" rel="noreferrer" class="ui-muted">图片来源 · {{ circuit.photoCredit }}</a>
          </div>
        </template>
      </section>
    </div>

    <div v-if="tab === 'drivers'" class="grid ui-scroll">
      <button
        v-for="row in driverRows" :key="row.d.slug" type="button" class="card driver"
        :class="{ reserve: row.reserve }" :style="cardColors(row.d.team)"
        @click="openDriver(row.d)"
      >
        <span class="pic">
          <img v-if="driverImg(row.d)" :src="driverImg(row.d)" :alt="row.d.name" loading="lazy" @error="failedPhotos.add(driverImg(row.d))" />
          <i v-else class="no-pic">{{ row.d.code || row.d.name.slice(0, 2) }}</i>
          <i
            v-if="row.d.numberImage" class="num-img" aria-hidden="true"
            :style="{
              maskImage: `url(${row.d.numberImage})`,
              WebkitMaskImage: `url(${row.d.numberImage})`,
            }"
          ></i>
          <b v-else class="no">{{ row.d.number || "—" }}</b>
        </span>
        <span class="meta">
          <b class="name">{{ row.d.name }}</b>
          <small>{{ row.d.team }}</small>
          <span class="row">
            <i class="pos">P{{ row.d.position || "—" }}</i>
            <i class="dots">·</i>
            <i class="pts">{{ row.d.points }} pts</i>
            <i v-if="row.reserve" class="reserve-tag">替补</i>
          </span>
        </span>
        <i class="team-line" aria-hidden="true"></i>
      </button>
    </div>

    <div v-else-if="tab === 'teams'" class="grid teams ui-scroll">
      <button
        v-for="t in teamRows" :key="t.slug" type="button" class="card team"
        :style="cardColors(t.name)" @click="openTeam(t)"
      >
        <span class="car">
          <img v-if="teamImg(t)" :src="teamImg(t)" :alt="t.name" loading="lazy" @error="failedPhotos.add(teamImg(t))" />
          <i v-else class="no-pic">{{ t.name.slice(0, 2) }}</i>
        </span>
        <span class="meta">
          <b class="name">{{ t.name }}</b>
          <small>{{ t.profile.fullName || t.profile.base }}</small>
          <span class="row">
            <i class="pos">P{{ t.season.position }}</i>
            <i class="dots">·</i>
            <i class="pts">{{ t.season.points }} pts</i>
          </span>
        </span>
        <span class="profile-logo" aria-hidden="true">
          <img v-if="logoOf(t.name)" :src="logoOf(t.name)" alt="" @error="failedLogos.add(logoOf(t.name))" />
          <b v-else>{{ t.name.slice(0, 2) }}</b>
        </span>
        <i class="team-line" aria-hidden="true"></i>
      </button>
    </div>

    <!-- 详情 -->
    <div v-if="active" class="detail" data-overlay @click.self="close">
      <div class="sheet ui-scroll" role="dialog" :aria-label="activeDriver?.name ?? activeTeam?.name">
        <button type="button" class="close ui-btn ghost" aria-label="关闭" @click="close">
          <Icon name="close" :size="16" />
        </button>

        <template v-if="activeDriver">
          <header class="who-head" :style="{ '--team': colorOf(activeDriver.team) }">
            <span class="pic big">
              <img v-if="driverImg(activeDriver)" :src="driverImg(activeDriver)" :alt="activeDriver.name" @error="failedPhotos.add(driverImg(activeDriver))" />
              <i v-else class="no-pic">{{ activeDriver.code }}</i>
              <i
                v-if="activeDriver.numberImage" class="num-img big" aria-hidden="true"
                :style="{
                  maskImage: `url(${activeDriver.numberImage})`,
                  WebkitMaskImage: `url(${activeDriver.numberImage})`,
                }"
              ></i>
            </span>
            <div>
              <span class="ui-eyebrow">{{ activeDriver.nationality }} · {{ activeDriver.team }}</span>
              <h2>{{ activeDriver.name }}</h2>
              <p class="ui-muted">
                <template v-if="zhName(activeDriver.name)">{{ zhName(activeDriver.name) }} · </template>
                车号 {{ activeDriver.number || "—" }}
                <template v-if="activeDriver.dob"> · 生日 {{ activeDriver.dob }}</template>
                <template v-if="activeDriver.pob"> · {{ activeDriver.pob }}</template>
              </p>
            </div>
          </header>

          <h3 class="ui-label">{{ f1.data.season }} 赛季</h3>
          <ul class="stats">
            <li v-for="s in driverSeason(activeDriver)" :key="'s' + s.label">
              <small>{{ s.label }}</small><b>{{ s.value }}</b>
            </li>
          </ul>

          <h3 class="ui-label">职业生涯</h3>
          <ul class="stats">
            <li v-for="s in driverCareer(activeDriver)" :key="'c' + s.label">
              <small>{{ s.label }}</small><b>{{ s.value }}</b>
            </li>
          </ul>
        </template>

        <template v-else-if="activeTeam">
          <header class="who-head" :style="{ '--team': colorOf(activeTeam.name) }">
            <span class="car big">
              <img v-if="teamImg(activeTeam)" :src="teamImg(activeTeam)" :alt="activeTeam.name" @error="failedPhotos.add(teamImg(activeTeam))" />
              <i v-else class="no-pic">{{ activeTeam.name.slice(0, 2) }}</i>
            </span>
            <div>
              <span class="ui-eyebrow">{{ activeTeam.profile.base }}</span>
              <h2>{{ activeTeam.name }}</h2>
              <p class="ui-muted">{{ activeTeam.profile.fullName }}</p>
            </div>
          </header>

          <h3 class="ui-label">车手</h3>
          <p class="driver-line">{{ activeTeam.drivers.join(" · ") || "—" }}</p>

          <h3 class="ui-label">{{ f1.data.season }} 赛季</h3>
          <ul class="stats">
            <li v-for="s in teamSeason(activeTeam)" :key="'ts' + s.label">
              <small>{{ s.label }}</small><b>{{ s.value }}</b>
            </li>
          </ul>

          <h3 class="ui-label">队史</h3>
          <ul class="stats">
            <li v-for="s in teamCareer(activeTeam)" :key="'tc' + s.label">
              <small>{{ s.label }}</small><b>{{ s.value }}</b>
            </li>
          </ul>

          <h3 class="ui-label">车队资料</h3>
          <ul class="info">
            <li v-for="s in teamInfo(activeTeam)" :key="'ti' + s.label">
              <small>{{ s.label }}</small><span>{{ s.value }}</span>
            </li>
          </ul>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.page {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.tabs {
  flex: none;
  display: flex;
  gap: 6px;
  padding: 0 20px 10px 16px;
  border-bottom: 1px solid var(--c-100);
}

/* ---- 赛道 */
.circuits {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.track-list {
  flex: none;
  width: 210px;
  overflow: auto;
  padding: 8px 8px 16px;
  border-right: 1px solid var(--c-100);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.track-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius-m);
  background: none;
  text-align: left;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
}
.track-item:hover {
  background: var(--c-100);
}
.track-item.on {
  background: var(--surface);
  box-shadow: var(--shadow-paper), inset 0 0 0 2px var(--c-500);
}
.tno {
  font-size: var(--fs-body);
  font-weight: 800;
}
.track-item small {
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
}
.track-body {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 14px 20px 22px 16px;
}
.track-head {
  display: flex;
  gap: 18px;
  align-items: center;
  padding: 14px;
  border-radius: var(--radius-l);
  background: var(--surface);
  box-shadow: var(--shadow-paper);
}
.track-map {
  flex: none;
  width: 220px;
  height: 150px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-m);
  background: #141416;
  overflow: hidden;
}
.track-map img {
  max-width: 92%;
  max-height: 92%;
  object-fit: contain;
  filter: brightness(1.15);
}
.track-title h2 {
  margin: 3px 0;
  font: 800 var(--fs-heading)/1.2 var(--font);
}
.track-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.track-facts li {
  padding: 10px 12px;
  border-radius: var(--radius-m);
  background: var(--surface);
  box-shadow: var(--shadow-paper);
}
.track-facts small {
  display: block;
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--ink-3);
}
.track-facts b {
  display: block;
  margin-top: 3px;
  font: 800 var(--fs-number)/1.15 var(--font-latin);
}
.track-photo {
  margin-top: 12px;
  border-radius: var(--radius-l);
  overflow: hidden;
  box-shadow: var(--shadow-paper);
}
.track-photo img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 440px;
  object-fit: contain;
}
.track-photo h3 { padding: 12px 12px 0; }
.track-photo a { display: block; padding: 10px 12px; font-size: var(--fs-caption); }

/* 一行两位 */
.grid {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 12px 20px 22px 16px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-content: start;
}
.card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  /* button 作为 grid item 时行高会按 min-content 算，给个下限托住图片。 */
  min-height: 208px;
  padding: 14px 14px 16px;
  border: 0;
  border-radius: var(--radius-l);
  isolation: isolate;
  background: var(--team-dark);
  box-shadow: var(--shadow-paper);
  font: inherit;
  color: #fff;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  transition: transform var(--dur-base) var(--ease-out), box-shadow var(--dur-base) var(--ease-out);
}
.card::before, .card::after { content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none; }
.card.driver {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(120px, 42%);
  min-height: 250px;
  padding: 22px;
  gap: 12px;
}
.card.driver .meta { grid-column: 1; grid-row: 1; }
.card.driver .pic { grid-column: 2; grid-row: 1; width: 100%; height: 216px; min-width: 0; }
.card.driver .num-img { width: 60px; height: 48px; bottom: 4px; right: 0; }
.card.driver::before {
  background: var(--team);
  mask: url('/patterns/driver.webp') right center / auto 100% no-repeat;
}
.card.driver::after {
  background: linear-gradient(269.74deg, transparent 20.12%, var(--team-dark) 89.81%);
}
.card.team {
  background: var(--team);
  display: grid;
  grid-template-columns: minmax(0, 1fr) 56px;
  grid-template-rows: auto minmax(120px, 1fr);
  align-items: start;
  gap: 18px 16px;
  min-height: 290px;
  padding: 24px;
}
.card.team .meta { grid-column: 1; grid-row: 1; min-width: 0; }
.card.team .car { grid-column: 1 / -1; grid-row: 2; width: 100%; height: 100%; max-height: 190px; min-height: 0; min-width: 0; }
.profile-logo { grid-column: 2; grid-row: 1; display: flex; align-items: center; justify-content: center; width: 56px; height: 56px; padding: 8px; border-radius: 12px; background: #0002; }
.profile-logo img { display: block; width: 100%; height: 100%; min-width: 0; object-fit: contain; }
.card.team::before { background: linear-gradient(315deg, transparent 0%, var(--team-dark) 100%); }
.card.team::after {
  background: var(--team);
  opacity: .7;
  mask: url('/patterns/team.webp') right bottom / auto 75% no-repeat;
}
.card .pic, .card .car { background: transparent; }
.card .car { display: flex; align-items: center; justify-content: center; }
.card .car img { display: block; width: 100%; max-width: 100%; min-width: 0; height: 100%; object-fit: contain; }
.card .meta small, .card .pts, .card .pos, .card .dots { color: #fff; }
.card .meta small { opacity: .85; }
.card .num-img { background: #fff; }
.card .no { color: #fff; -webkit-text-stroke: 0; }
.card .no-pic { color: #fff; }
.card .reserve-tag { background: #ffffff26; color: #fff; }
.card .team-line { display: none; }
.card .name { white-space: normal; overflow-wrap: anywhere; font: 700 clamp(20px, 1.6vw, 28px)/1.25 var(--font-latin); letter-spacing: -.025em; }
.card .meta small { white-space: normal; font: 400 13px/1.5 var(--font); }
.card .row { flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.card .pos, .card .pts { font: 700 14px/1.5 var(--font-latin); }
.card .dots { opacity: .55; }
@container panel (max-width: 1100px) {
  .card.driver { padding: 18px; min-height: 230px; }
  .card.driver .pic { height: 195px; }
  .card .name { font-size: 19px; }
  .card.team { padding: 20px; grid-template-columns: minmax(0, 1fr) 44px; }
  .profile-logo { width: 44px; height: 44px; }
}
.card:hover {
  transform: translateY(-3px);
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.06), 0 14px 26px -16px rgba(var(--shadow-rgb), 0.42);
}
.card:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}
/* 底边：车队主色 */
.team-line {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 4px;
  background: var(--team, var(--c-400));
}
.card.reserve {
  opacity: 0.78;
}

.pic {
  position: relative;
  flex: none;
  width: 148px;
  height: 180px;
  border-radius: var(--radius-m);
  background: linear-gradient(180deg, var(--c-100), var(--c-50));
  overflow: hidden;
}
.pic img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: bottom;
}
.no-pic {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font: 800 var(--fs-section)/1 var(--font-latin);
  color: var(--c-400);
  font-style: normal;
}
/* 车号：优先用官网那张号码图（白色版）当遮罩，填车队色。 */
.num-img {
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 66px;
  height: 56px;
  background: var(--team, var(--c-600));
  -webkit-mask-size: contain;
  mask-size: contain;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  -webkit-mask-position: center;
  mask-position: center;
  filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.28));
  pointer-events: none;
}
.num-img.big {
  width: 86px;
  height: 73px;
  right: 0;
  bottom: 2px;
}
/* 没有号码图时退回斜体数字。 */
.no {
  position: absolute;
  right: 1px;
  bottom: -8px;
  font-family: var(--font-latin);
  font-weight: 900;
  font-size: 46px;
  line-height: 0.85;
  font-style: italic;
  letter-spacing: -0.03em;
  color: var(--team, var(--c-600));
  -webkit-text-stroke: 2px var(--surface);
  paint-order: stroke fill;
  transform: skewX(-7deg);
  text-shadow: 0 3px 8px rgba(0, 0, 0, 0.22);
}
.car {
  position: relative;
  min-width: 0;
  flex: none;
  width: 190px;
  height: 109px;
  border-radius: var(--radius-m);
  background: linear-gradient(180deg, var(--c-100), var(--c-50));
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}
.car img {
  min-width: 0;
  max-width: 100%;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
}
.name {
  display: block;
  font-size: var(--fs-section);
  font-weight: 800;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta small {
  display: block;
  font-size: var(--fs-label);
  font-weight: 600;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-style: normal;
}
.pos {
  font: 800 var(--fs-body)/1 var(--font-latin);
  color: var(--team, var(--c-700));
  font-style: normal;
}
.pts {
  font: 800 var(--fs-body)/1 var(--font-latin);
  color: var(--ink-2);
  font-style: normal;
}
.dots {
  color: var(--c-300);
  font-style: normal;
}
.reserve-tag {
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--c-100);
  color: var(--ink-3);
  font: 800 9px/15px var(--font);
  font-style: normal;
}

/* 详情 */
.detail {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  justify-content: flex-end;
  background: rgba(10, 8, 9, 0.32);
  backdrop-filter: blur(2px);
}
.sheet {
  position: relative;
  width: min(540px, 94%);
  height: 100%;
  box-sizing: border-box;
  overflow: auto;
  padding: 22px 24px 32px;
  background: var(--surface);
  box-shadow: -18px 0 40px -24px rgba(var(--c-900-rgb), 0.5);
  animation: sheet-in var(--dur-base) var(--ease-out);
}
@keyframes sheet-in {
  from {
    transform: translateX(24px);
    opacity: 0.4;
  }
}
@media (prefers-reduced-motion: reduce) {
  .sheet {
    animation: none;
  }
}
.close {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 34px;
  height: 34px;
  padding: 0;
}
.who-head {
  display: flex;
  gap: 16px;
  align-items: flex-end;
  padding-right: 40px;
  padding-bottom: 14px;
  border-bottom: 3px solid var(--team, var(--c-400));
}
.who-head > div { min-width: 0; }
.pic.big {
  width: 118px;
  height: 142px;
  flex: none;
  border-radius: var(--radius-m);
}
.car.big {
  width: 172px;
  height: 98px;
  flex: none;
  border-radius: var(--radius-m);
}
.who-head h2 {
  margin: 3px 0;
  font: 700 24px/1.25 var(--font-latin);
  overflow-wrap: anywhere;
  letter-spacing: 0.01em;
}
.who-head p {
  font-size: var(--fs-label);
  font-weight: 600;
  line-height: 1.5;
}
.sheet .ui-label {
  margin: 20px 0 10px;
}

.stats {
  margin: 0 0 6px;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.stats li {
  padding: 11px 13px;
  border-radius: var(--radius-m);
  background: var(--c-50);
}
.stats small {
  display: block;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}
.stats b {
  display: block;
  margin-top: 4px;
  font: 700 19px/1.3 var(--font-latin);
}
.info {
  margin: 0;
  padding: 0;
  list-style: none;
}
.info li {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 2px;
  font-size: var(--fs-body);
}
.info li + li {
  border-top: 1px solid var(--c-100);
}
.info small {
  flex: none;
  font-weight: 700;
  color: var(--ink-3);
}
.info span {
  text-align: right;
  font-weight: 700;
}
.driver-line {
  margin: 0 0 12px;
  font-size: var(--fs-strong);
  font-weight: 700;
  line-height: 1.5;
}

@container panel (max-width: 760px) {
  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .pic {
    width: 68px;
  }
  .car {
    width: 104px;
  }
}
</style>
