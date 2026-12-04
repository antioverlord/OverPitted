/** 按年份取赛程 / 结果 / 积分榜。当前赛季用随包快照，其它年份现抓并缓存到内存。 */
import { reactive } from "vue";
import type { Race, StandingDriver, StandingTeam } from "../data/types";
import { f1 } from "./f1";
import { hasF1Service } from './runtime';

export interface SeasonData {
  year: number;
  races: Race[];
  standings: { drivers: StandingDriver[]; teams: StandingTeam[] };
  /** 该赛季车队颜色：官网结果表里的，历史车队用内置表补。 */
  teamColors?: Record<string, string>;
}

const params = typeof location === "undefined" ? null : new URLSearchParams(location.search);
const y = Number(params?.get("year") ?? NaN);
const initial = Number.isFinite(y) && y >= 1950 && y <= 2027 ? y : f1.data.season;

export const season = reactive({
  year: initial,
  loading: false,
  error: "",
  cache: {} as Record<number, SeasonData>,
});

/** 启动时如果 URL 指定了别的年份，先把那一年的数据拉下来。 */
export async function initSeason(): Promise<void> {
  if (season.year !== f1.data.season) await loadSeason(season.year);
}

export async function loadSeason(year: number): Promise<void> {
  season.year = year;
  season.error = "";
  if (year === f1.data.season || season.cache[year]) {
    season.loading = false;
    return;
  }
  season.loading = true;
  season.error = "";
  try {
    if (!hasF1Service) throw new Error('网页未提供实时官网数据接口');
    const res = await fetch(`/f1/season?year=${year}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    season.cache[year] = (await res.json()) as SeasonData;
  } catch (e) {
    try {
      const saved = await fetch(`/schedules/${year}.json`);
      if (!saved.ok) throw e;
      season.cache[year] = await saved.json() as SeasonData;
      if (season.year === year) season.error = hasF1Service
        ? '当前无法连接官网，已显示随包保存的官方日程；比赛成绩需联网加载。'
        : '此网页显示随包保存的官方日程；历史比赛成绩请在桌面客户端查看。';
    } catch {
      if (season.year === year) season.error = String((e as Error)?.message ?? e);
    }
  } finally {
    if (season.year === year) season.loading = false;
  }
}

export const racesOf = (year: number): Race[] =>
  year === f1.data.season ? f1.data.races : (season.cache[year]?.races ?? []);

export const standingsOf = (year: number) =>
  year === f1.data.season
    ? f1.data.standings
    : (season.cache[year]?.standings ?? { drivers: [] as StandingDriver[], teams: [] as StandingTeam[] });

export const SCHEDULE_YEARS = [2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018];
export const RESULT_YEARS = Array.from({ length: 2026 - 1950 + 1 }, (_, i) => 2026 - i);
