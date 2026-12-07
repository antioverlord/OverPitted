/** 按年份取赛程 / 结果 / 积分榜。前端复用已加载内容，桌面接口持久保存已完成分站。 */
import { reactive } from "vue";
import type { Race, StandingDriver, StandingTeam } from "../data/types";
import { f1, markCurrentDataChanged } from "./f1";
import { hasF1Service } from './runtime';
import { applyScheduleOverrides } from '../data/content-overrides';

export interface SeasonData {
  year: number;
  races: Race[];
  standings: { drivers: StandingDriver[]; teams: StandingTeam[] };
  /** 该赛季车队颜色：官网结果表里的，历史车队用内置表补。 */
  teamColors?: Record<string, string>;
  /** 官网加载失败，仅有随包日程；网络恢复后允许重新请求成绩。 */
  resultsUnavailable?: boolean;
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
  if (year === f1.data.season || season.cache[year] && !season.cache[year].resultsUnavailable) {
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
      season.cache[year].resultsUnavailable = true;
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

/** 补齐读取失败的官方成绩；不覆盖当前车手、车队等介绍资料。 */
export async function retrySeasonResults(year: number): Promise<void> {
  season.loading = true;
  season.error = "";
  try {
    if (!hasF1Service) throw new Error('历史成绩补齐请在桌面客户端使用');
    const res = await fetch(`/f1/season?year=${year}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as SeasonData;
    if (data.year !== year || !Array.isArray(data.races)) throw new Error('官网成绩返回异常，请稍后重试');
    if (year === f1.data.season) {
      markCurrentDataChanged();
      for (const race of f1.data.races) {
        const updated = data.races.find(item => item.raceId === race.raceId);
        if (updated) {
          race.results = updated.results;
          race.resultSources = updated.resultSources;
          race.resultHeaders = updated.resultHeaders;
          race.resultNotes = updated.resultNotes;
          race.resultsProvisional = updated.resultsProvisional;
          race.raceResultCheckedAt = updated.raceResultCheckedAt;
          race.raceResultIncomplete = updated.raceResultIncomplete;
          race.resultsIncomplete = updated.resultsIncomplete;
        }
      }
    } else season.cache[year] = data;
  } catch (e) {
    if (season.year === year) season.error = String((e as Error)?.message ?? e);
  } finally {
    if (season.year === year) season.loading = false;
  }
}

export const racesOf = (year: number): Race[] =>
  applyScheduleOverrides(year, year === f1.data.season ? f1.data.races : (season.cache[year]?.races ?? []));

export const standingsOf = (year: number) =>
  year === f1.data.season
    ? f1.data.standings
    : (season.cache[year]?.standings ?? { drivers: [] as StandingDriver[], teams: [] as StandingTeam[] });

export const SCHEDULE_YEARS = [2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018];
export const RESULT_YEARS = Array.from({ length: 2026 - 1950 + 1 }, (_, i) => 2026 - i);
