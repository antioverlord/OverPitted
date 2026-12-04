<script setup lang="ts">
// 日程页：左边是 23 站的赛历，右边是选中那站的完整时间表（练习赛 → 正赛）。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Race } from "../data/types";
import {
  f1, localZone, localStamp, nextSession, picked, raceOver, raceWindow, sessionState, trackStamp,
} from "../stores/f1";
import { SCHEDULE_YEARS, loadSeason, racesOf, season } from "../stores/season";
import { go, openCircuit } from "../stores/ui";
import Icon from "../ui/Icon.vue";

const races = computed(() => racesOf(season.year));
const now = ref(Date.now());
let timer = 0;
onMounted(() => {
  timer = window.setInterval(() => (now.value = Date.now()), 30000);
});
onBeforeUnmount(() => window.clearInterval(timer));

/** 默认选中下一场没跑完的分站，否则最后一站。 */
const fallback = () => {
  const next = races.value.find((r) => !raceOver(r)) ?? races.value[races.value.length - 1];
  return next?.slug ?? "";
};
const selectedSlug = ref(picked.slug || fallback());
watch(
  () => picked.slug,
  (s) => {
    if (s && s !== selectedSlug.value) selectedSlug.value = s;
  },
);
const selected = computed<Race | undefined>(() => {
  const key = (selectedSlug.value || "").trim().toLowerCase();
  if (key) {
    const hit = races.value.find((r) => r.slug === key || r.title.toLowerCase().includes(key));
    if (hit) return hit;
  }
  return races.value[0];
});
const pickedRace = (race: Race) => {
  selectedSlug.value = race.slug;
  picked.slug = race.slug;
};

/** 选中的那一站在长列表里滚到可见位置。 */
const listEl = ref<HTMLElement>();
const revealSelected = async () => {
  await nextTick();
  listEl.value?.querySelector<HTMLElement>(".race.on")?.scrollIntoView({ block: "nearest" });
};
watch(selectedSlug, revealSelected);
onMounted(revealSelected);

const upcoming = computed(() => races.value.find((r) => nextSession(r, now.value)));
const doneCount = computed(() => races.value.filter((r) => r.results.race.length > 0).length);

function stateOf(race: Race) {
  if (race.sessions.some((s) => sessionState(s, now.value) === "live")) return "live";
  if (raceOver(race, now.value)) return "done";
  return "next";
}
const stateText: Record<string, string> = { done: "已结束", live: "进行中", next: "未开始", soon: "未开始" };

/** 下一站才给的倒计时：天/小时/分钟都带上。 */
const countdownTo = (iso: string): string => {
  const ms = Date.parse(iso) - now.value;
  if (ms <= 0) return "已开始";
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (d > 0) return `${d}天${h}小时${m}分`;
  if (h > 0) return `${h}小时${m}分`;
  return `${m}分`;
};
/** 当前选中的这一站是不是「下一站」。 */
const isFocus = computed(() => !!focusRace.value && selected.value?.slug === focusRace.value.slug);

/** 正在跑的那一站，没有就是下一场要跑的；赛季跑完了就没有。 */
const focusRace = computed<Race | undefined>(() => {
  const live = races.value.find((r) => stateOf(r) === "live");
  if (live) return live;
  return races.value.find((r) => !raceOver(r, now.value));
});
const focusSlug = computed(() => focusRace.value?.slug ?? "");
const focusState = computed(() => (focusRace.value ? stateOf(focusRace.value) : "next"));

/** 列表把这一站提到第一位，其余仍按轮次排。 */
const listRaces = computed(() => {
  const all = races.value;
  const focus = focusRace.value;
  if (!focus) return all;
  return [focus, ...all.filter((r) => r.slug !== focus.slug)];
});

const openResults = () => {
  if (!selected.value) return;
  picked.slug = selected.value.slug;
  go("data");
};

/** 城市/国家名里偶尔带下划线或连字符（Sao_Paulo、Barcelona-Catalunya），显示时统一换空格。 */
const nice = (s: string) => (s ?? "").replace(/[_-]+/g, " ").trim();

// ---- 年份切换：2018–2027（数组按年份从大到小，+1 是更早的年份）
const shiftYear = (dir: number) => {
  const i = SCHEDULE_YEARS.indexOf(season.year) + dir;
  const next = SCHEDULE_YEARS[i];
  if (next === undefined) return;
  void loadSeason(next).then(() => {
    selectedSlug.value = "";
    picked.slug = "";
  });
};
watch(races, (list) => {
  if (!list.length) return;
  if (!list.some((r) => r.slug === selectedSlug.value)) selectedSlug.value = fallback();
});
</script>

<template>
  <section class="page">
    <header class="head">
      <span class="ui-eyebrow">{{ season.year }} SEASON · CALENDAR</span>
      <div class="head-row">
        <h1>日程</h1>
        <span class="ui-tag light">{{ races.length }} 站</span>
        <span class="ui-tag light">已完赛 {{ doneCount }}</span>
        <span v-if="upcoming" class="ui-tag">下一站 R{{ String(upcoming.round).padStart(2, "0") }}</span>
        <div class="year-nav">
          <button type="button" class="ui-btn ghost small" aria-label="上一年" @click="shiftYear(1)">‹</button>
          <b>{{ season.year }}</b>
          <button type="button" class="ui-btn ghost small" aria-label="下一年" @click="shiftYear(-1)">›</button>
        </div>
      </div>
      <p v-if="season.loading" class="ui-muted">正在抓取 {{ season.year }} 赛季…</p>
      <p v-else-if="season.error" class="ui-error">{{ season.error }}</p>
    </header>

    <div class="split">
      <aside ref="listEl" class="races ui-scroll" aria-label="赛历">
        <button
          v-for="race in listRaces" :key="race.slug" type="button" class="race"
          :class="{ on: race.slug === selectedSlug, focus: race.slug === focusSlug }"
          @click="pickedRace(race)"
        >
          <span class="rno">R{{ String(race.round).padStart(2, "0") }}</span>
          <span class="rmain">
            <span class="rtitle">
              <b>{{ race.title.replace(" Grand Prix", "") }}</b>
              <i v-if="race.slug === focusSlug" class="focus-tag" :class="focusState">
                {{ focusState === "live" ? "进行中" : "下一站" }}
              </i>
            </span>
            <small>{{ nice(race.city) }} · {{ raceWindow(race) }}</small>
          </span>
          <i v-if="race.sprint" class="tag-sprint" title="冲刺周末">S</i>
          <i class="dot" :class="stateOf(race)" :title="stateText[stateOf(race)]"></i>
        </button>
      </aside>

      <section v-if="selected" class="detail ui-scroll">
        <header class="race-head">
          <span class="ui-eyebrow">{{ nice(selected.country) }} · {{ nice(selected.city) }}</span>
          <h2>{{ selected.title }}</h2>
          <p class="official">{{ selected.officialName }}</p>
          <div class="pills">
            <span class="ui-tag light">{{ raceWindow(selected) }}</span>
            <span class="ui-tag dark">{{ selected.tz }}</span>
            <span v-if="selected.sprint" class="ui-tag gold">冲刺周末</span>
            <span class="ui-tag" :class="stateOf(selected) === 'done' ? 'light' : 'gold'">
              {{ stateText[stateOf(selected)] }}
            </span>
          </div>
        </header>

        <div v-if="selected.sessions.length" class="legend">
          <span>场次</span>
          <span>赛道时间</span>
          <span>本地时间</span>
          <span>距现在</span>
        </div>

        <ul v-if="selected.sessions.length" class="sessions">
          <li v-for="s in selected.sessions" :key="s.key" class="session" :class="sessionState(s, now)">
            <div class="what">
              <b>{{ s.label }}</b>
              <small>{{ s.name }}</small>
            </div>
            <div class="when">
              <span>{{ trackStamp(s.startUtc, selected).date }}</span>
              <b>{{ trackStamp(s.startUtc, selected).time }}</b>
            </div>
            <div class="when">
              <span>{{ localStamp(s.startUtc).date }}</span>
              <b>{{ localStamp(s.startUtc).time }}</b>
            </div>
            <span class="state-dot">
              <template v-if="isFocus && sessionState(s, now) === 'next'">{{ countdownTo(s.startUtc) }}</template>
              <template v-else>{{ stateText[sessionState(s, now)] }}</template>
            </span>
          </li>
        </ul>

        <div v-if="!selected.sessions.length" class="ui-empty">
          <template v-if="selected.startDate">
            {{ season.year }} 这一站没有场次时间，只有日期：{{ raceWindow(selected) }}
          </template>
          <template v-else>
            {{ season.year }} 这一站官网没有赛程页，只有比赛结果，点下面的按钮去数据页看。
          </template>
        </div>

        <footer class="foot">
          <button type="button" class="ui-btn" @click="openCircuit(selected.slug, season.year)">
            赛道介绍
          </button>
          <button type="button" class="ui-btn primary" @click="openResults">
            <Icon name="chart" :size="16" />
            查看该站结果
          </button>
          <span v-if="selected.results.race.length" class="ui-muted">
            已有正赛成绩 · {{ selected.results.race.length }} 位车手
          </span>
          <span v-else class="ui-muted">本站还没有成绩</span>
        </footer>
      </section>
    </div>
  </section>
</template>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.head {
  flex: none;
  padding: 12px 20px 10px 16px;
}
.head-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 4px 0 4px;
  flex-wrap: wrap;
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
.head h1 {
  font: 800 var(--fs-title)/1.1 var(--font);
}
.head p {
  font-size: var(--fs-label);
  font-weight: 600;
  max-width: 62ch;
}

.split {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 0;
  border-top: 1px solid var(--c-100);
}

/* 左列：赛历 */
.races {
  flex: none;
  width: 258px;
  overflow: auto;
  padding: 8px 8px 16px;
  border-right: 1px solid var(--c-100);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.race {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius-m);
  background: none;
  text-align: left;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  transition: background var(--dur-fast);
}
.race:hover {
  background: var(--c-100);
}
.race.on {
  background: var(--surface);
  box-shadow: var(--shadow-paper), inset 0 0 0 2px var(--c-500);
}
/* 置顶的下一站 / 进行中：左边一条强调色，名字后面挂个徽标。 */
.race.focus {
  background: color-mix(in oklab, var(--c-100) 70%, var(--surface));
}
.race.focus::before {
  content: "";
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 2px;
  background: var(--c-500);
}
.focus-tag {
  display: inline-block;
  flex: 0 0 auto;
  margin-left: 4px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--c-500);
  color: var(--on-accent);
  font: 800 10px/16px var(--font);
  font-style: normal;
  white-space: nowrap;
  vertical-align: 1px;
}
.focus-tag.live {
  background: var(--ok);
  color: #fff;
}
.rno {
  flex: none;
  width: 26px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--c-700);
}
.rmain {
  flex: 1;
  min-width: 0;
}
/* 标题一行放不下就省略，徽标始终跟在后面不被截断。 */
.rtitle {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.rtitle b {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--fs-body);
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rmain small {
  display: block;
  margin-top: 2px;
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag-sprint {
  flex: none;
  width: 16px;
  height: 16px;
  border-radius: 5px;
  background: var(--gold);
  color: var(--ink);
  font: 800 10px/16px var(--font-latin);
  font-style: normal;
  text-align: center;
}
.dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--c-300);
}
/* 已结束用中性灰，进行中才用绿色，免得深色主题里两队绿撞色。 */
.dot.done {
  background: var(--ink-3);
}
.dot.live {
  background: var(--ok);
  box-shadow: 0 0 0 3px rgba(47, 158, 104, 0.18);
}
.dot.next {
  background: var(--c-200);
}

/* 右列：时间表 */
.detail {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: 14px 20px 22px 16px;
}
.race-head h2 {
  margin: 2px 0 2px;
  font: 800 22px/1.2 var(--font);
}
.official {
  font-size: var(--fs-caption);
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--ink-3);
}
.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.legend,
.session {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) 132px 132px 132px;
  align-items: center;
  gap: 18px;
}
.legend {
  margin: 18px 0 8px;
  padding: 0 16px;
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink-3);
  letter-spacing: 0.06em;
}
.sessions {
  margin: 0;
  padding: 0;
  list-style: none;
  background: var(--surface);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-paper);
  overflow: hidden;
}
.session {
  padding: 13px 16px;
  position: relative;
}
.session + .session {
  border-top: 1px solid var(--c-100);
}
.what b {
  display: block;
  font-size: var(--fs-strong);
  font-weight: 800;
}
.what small {
  display: block;
  margin-top: 2px;
  font-size: var(--fs-label);
  font-weight: 600;
  color: var(--ink-3);
}
.when span {
  display: block;
  margin-bottom: 2px;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}
.when b {
  font: 800 19px/1.2 var(--font-latin);
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
}
.state-dot {
  justify-self: end;
  font-size: var(--fs-label);
  font-weight: 800;
  color: var(--ink-3);
  white-space: nowrap;
}
.session.live {
  background: linear-gradient(90deg, color-mix(in oklab, var(--c-100) 70%, #fff), transparent);
}
.session.live .state-dot {
  color: var(--ok);
}
.session.done .state-dot {
  color: var(--c-600);
}

.foot {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}
.foot .ui-muted {
  font-size: var(--fs-label);
  font-weight: 600;
}

@container panel (max-width: 760px) {
  .races {
    width: 196px;
  }
  .legend,
  .session {
    grid-template-columns: minmax(0, 1.5fr) 94px 94px;
    gap: 12px;
  }
  .legend span:last-child,
  .state-dot {
    display: none;
  }
}
</style>
