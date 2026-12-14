/**
 * 本地预测存档与 Pitcoins：新预测使用官网题库和公布答案，旧版本八题保留原规则。
 * 官网题目、选项、积分及离线缓存见 predict-official.ts。
 */
import { reactive } from "vue";
import type { F1Data, Race } from "../data/types";
import { f1 } from "./f1";
import { completeQuestion, gameFor, officialQuestions, publishedAnswer, roundFor, scoreOfficial } from "./predict-official";
import { INITIAL_PITCOINS, readPitcoins, writePitcoins } from './pitcoins';

export interface Option {
  value: string;
  /** 猜中这一项得多少分。 */
  points: number;
  chance?: number;
  team?: string;
  image?: string;
}

export interface Question {
  id: string;
  label: string;
  hint?: string;
  image?: string;
  /** 车手/车队题用带图卡片，其余用文字选项。 */
  kind: "driver" | "team" | "choice";
  /** 要选几项（1 或 3）。 */
  multi: number;
  /** 选项，已按分值从小到大排好（热门在前、冷门在后）。 */
  options: Option[];
  /** 正确答案；空数组表示比赛还没成绩，暂时不能结算。 */
  answer: string[];
  originalLabel?: string;
  presentation?: "podium" | "picker" | "duel" | "range" | "choices";
  ordered?: boolean;
  official?: boolean;
  locked?: boolean;
}

export interface Entry {
  /** 多选题用 "|" 拼接。 */
  answers: Record<string, string>;
  /** 双倍题（只有一题）。 */
  boost: string;
  at: number;
  settled: boolean;
  /** 猜中的项数。 */
  score: number;
  /** 猜中的项总数（含领奖台 3 位）。 */
  total: number;
  reward: number;
  /** 官网题目与旧版本的本地八题分开结算，防止历史记录被新题库改写。 */
  officialQuestions?: Question[];
}

interface Snapshot {
  entries: Record<string, Entry>;
  coins: number;
}

const KEY = "overpitted.predict";

const read = (): Snapshot => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Snapshot>;
    return { entries: raw.entries ?? {}, coins: readPitcoins(localStorage) };
  } catch {
    return { entries: {}, coins: INITIAL_PITCOINS };
  }
};

export const predict = reactive<Snapshot>(read());

export function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ entries: predict.entries }));
    writePitcoins(localStorage, predict.coins);
  } catch {
    /* 隐私模式写不了，忽略 */
  }
}

// ---- 分值：按积分榜排名，越靠前（越热门）分值越低
export function driverPoints(name: string, data: F1Data = f1.data): number {
  const list = data.standings.drivers;
  const idx = list.findIndex((d) => d.name === name);
  if (idx < 0) return 30;
  const span = Math.max(1, list.length - 1);
  return Math.round(10 + (idx / span) * 30);
}
export function teamPoints(name: string, data: F1Data = f1.data): number {
  const list = data.standings.teams;
  const idx = list.findIndex((t) => t.team === name);
  if (idx < 0) return 20;
  const span = Math.max(1, list.length - 1);
  return Math.round(10 + (idx / span) * 20);
}
const FLAT = 10;

// ---- 成绩 → 答案
const asNum = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const seconds = (t: string) => {
  const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(t ?? "");
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
};
const bucketOf = (n: number, cuts: [number, number, number], labels: string[]) =>
  n <= cuts[0] ? labels[0] : n <= cuts[1] ? labels[1] : n <= cuts[2] ? labels[2] : labels[3];

const DNF_OPTIONS = ["0–1 人", "2–3 人", "4–5 人", "6 人以上"];
const TIME_OPTIONS = ["1:20:00 以内", "1:20:00 – 1:30:00", "1:30:00 – 1:40:00", "1:40:00 以上"];
const YES_NO = ["会", "不会"];

const byPoints = (list: Option[]) => [...list].sort((a, b) => a.points - b.points || a.value.localeCompare(b.value));
const flat = (values: string[]): Option[] => values.map((value) => ({ value, points: FLAT }));

/** 该站参赛车手 / 车队（没有成绩时退回全季名单）。 */
function roster(race: Race, data: F1Data) {
  const rows = race.results.race;
  const drivers = rows.length ? rows.map((r) => r.driver) : data.drivers.map((d) => d.name);
  const teams = rows.length ? [...new Set(rows.map((r) => r.team))] : data.teams.map((t) => t.name);
  return { drivers: [...new Set(drivers)], teams: [...new Set(teams)] };
}

/** 生成这一站的题目（含正确答案；没有成绩时 answer 为空）。 */
export function questionsFor(race: Race, data: F1Data = f1.data): Question[] {
  const { drivers, teams } = roster(race, data);
  const rows = race.results.race;
  const quali = race.results.qualifying;
  const finishers = rows.filter((r) => /^\d+$/.test(r.pos)).sort((a, b) => asNum(a.pos) - asNum(b.pos));
  const winner = finishers[0];
  const podium = finishers.slice(0, 3).map((r) => r.driver);
  const pole = quali[0]?.driver ?? "";

  const teamPts = new Map<string, number>();
  for (const r of rows) teamPts.set(r.team, (teamPts.get(r.team) ?? 0) + Number(r.points || 0));
  const topTeam = [...teamPts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  const dnf = rows.filter((r) => r.pos === "NC").length;
  const poleWins = pole && winner ? (pole === winner.driver ? "会" : "不会") : "";

  const gridPos = new Map(quali.map((r, i) => [r.driver, i + 1]));
  const fromBack = finishers.some((r) => (gridPos.get(r.driver) ?? 99) >= 10 && asNum(r.pos) <= 5);
  const p10Top5 = winner ? (fromBack ? "会" : "不会") : "";

  const winTime = seconds(winner?.time ?? "");
  const timeBucket = Number.isFinite(winTime) ? bucketOf(winTime, [4800, 5400, 6000], TIME_OPTIONS) : "";

  const driverOptions = byPoints(drivers.map((d) => ({ value: d, points: driverPoints(d, data) })));
  const teamOptions = byPoints(teams.map((t) => ({ value: t, points: teamPoints(t, data) })));

  return [
    {
      id: "podium",
      label: "领奖台上的车手",
      hint: "选三位，猜中一位就得该车手的分值",
      kind: "driver",
      multi: 3,
      options: driverOptions,
      answer: podium,
    },
    {
      id: "pole",
      label: "谁拿排位赛杆位？",
      kind: "driver",
      multi: 1,
      options: driverOptions,
      answer: pole ? [pole] : [],
    },
    {
      id: "winningTeam",
      label: "冠军车属于哪支车队？",
      kind: "team",
      multi: 1,
      options: teamOptions,
      answer: winner ? [winner.team] : [],
    },
    {
      id: "topTeam",
      label: "本站积分最多的车队是？",
      kind: "team",
      multi: 1,
      options: teamOptions,
      answer: topTeam ? [topTeam] : [],
    },
    {
      id: "dnf",
      label: "正赛有多少人没能完赛？",
      hint: "含退赛、未发车与因故未跑完全程",
      kind: "choice",
      multi: 1,
      options: flat(DNF_OPTIONS),
      answer: winner ? [bucketOf(dnf, [1, 3, 5], DNF_OPTIONS)] : [],
    },
    {
      id: "poleWins",
      label: "杆位车手会赢下正赛吗？",
      kind: "choice",
      multi: 1,
      options: flat(YES_NO),
      answer: poleWins ? [poleWins] : [],
    },
    {
      id: "p10Top5",
      label: "有人从第 10 位或更后发车、最终进入前 5 吗？",
      kind: "choice",
      multi: 1,
      options: flat(YES_NO),
      answer: p10Top5 ? [p10Top5] : [],
    },
    {
      id: "raceTime",
      label: "冠军完赛用时落在哪一档？",
      kind: "choice",
      multi: 1,
      options: flat(TIME_OPTIONS),
      answer: timeBucket ? [timeBucket] : [],
    },
  ];
}

/** 排位赛开始就是截止时间；没有排位场次时退回第一场练习赛。 */
export function deadlineOf(race: Race): string {
  const officialRound = roundFor(race);
  if (officialRound) return officialRound.deadline;
  const quali = race.sessions.find((s) => s.key === "qualifying");
  return quali?.startUtc ?? race.sessions[0]?.startUtc ?? race.startDate;
}

export type Phase = "open" | "locked" | "scored";

export function phaseOf(race: Race, now = Date.now()): Phase {
  const entry = predict.entries[race.slug];
  if (entry?.settled) return "scored";
  if (race.results.race.length) return "scored";
  if (gameFor(race)?.questions.some(q => q.Answer?.length)) return "locked";
  return now < Date.parse(deadlineOf(race)) ? "open" : "locked";
}

export const PHASE_TEXT: Record<Phase, string> = { open: "可作答", locked: "已锁定", scored: "已结算" };

/** 提交/修改：截止前可以反复覆盖；已经结算的站不再改。 */
export function saveEntry(race: Race, answers: Record<string, string>, boost: string): void {
  const old = predict.entries[race.slug];
  if (old?.settled) return;
  const qs = questionsFor(race);
  const total = qs.reduce((s, q) => s + q.answer.length, 0) || qs.reduce((s, q) => s + q.multi, 0);
  predict.entries[race.slug] = {
    answers,
    boost: Object.keys(answers).includes(boost) ? boost : "",
    at: Date.now(),
    settled: false,
    score: 0,
    total,
    reward: 0,
  };
  save();
}

export function saveOfficialEntry(race: Race, answers: Record<string, string>, boost: string): boolean {
  const game = gameFor(race);
  if (!game || phaseOf(race) !== "open") return false;
  // 存档只接受官网基准分，页面展示的奖励不能作为结算输入。
  const questions = officialQuestions(game);
  if (!questions.length || questions.some(q => q.locked || !completeQuestion(q, answers[q.id]))) return false;
  const clean = Object.fromEntries(questions.map((q) => [q.id, answers[q.id]!]));
  predict.entries[race.slug] = {
    answers: clean, boost: questions.some((q) => q.id === boost) ? boost : "",
    at: Date.now(), settled: false, score: 0, total: questions.reduce((sum, q) => sum + q.multi, 0), reward: 0,
    officialQuestions: questions,
  };
  save();
  return true;
}

/** 赛后保留提交时的题目与分值，只补入同一题号的官网答案。 */
export function reviewQuestions(race: Race): Question[] {
  const game = gameFor(race);
  const entry = predict.entries[race.slug];
  if (!entry?.officialQuestions || phaseOf(race) === 'open') return game ? officialQuestions(game) : [];
  return entry.officialQuestions.map(q => {
    if (entry.settled && q.answer?.length >= q.multi) return q;
    const latest = game?.questions.find(item => `official:${item.Id}` === q.id);
    return { ...q, answer: latest ? publishedAnswer(latest) : [] };
  });
}

/** 官方题按提交快照结算，旧八题沿用全中额外加 50 的规则。 */
export function settleAll(): number {
  let gained = 0;
  let changed = false;
  for (const race of f1.data.races) {
    const entry = predict.entries[race.slug];
    if (!entry || entry.settled) continue;
    if (entry.officialQuestions) {
      if (Date.now() < Date.parse(deadlineOf(race)) || !gameFor(race)) continue;
      const qs = reviewQuestions(race);
      if (!qs.length || qs.some(q => q.answer.length < q.multi)) continue;
      Object.assign(entry, scoreOfficial(qs, entry.answers, entry.boost), { settled: true, officialQuestions: qs });
      changed = true;
      predict.coins += entry.reward;
      gained += entry.reward;
      continue;
    }
    if (!race.results.race.length) continue;
    const qs = questionsFor(race);
    if (qs.some((q) => !q.answer.length)) continue;

    let hits = 0;
    let total = 0;
    let reward = 0;
    for (const q of qs) {
      total += q.answer.length;
      const picked = String(entry.answers[q.id] ?? "").split("|").filter(Boolean);
      const matched = picked.filter((p) => q.answer.includes(p));
      hits += matched.length;
      for (const m of matched) {
        const base = q.options.find((o) => o.value === m)?.points ?? 0;
        reward += entry.boost === q.id ? base * 2 : base;
      }
    }
    if (hits === total) reward += 50;

    entry.score = hits;
    entry.total = total;
    entry.reward = reward;
    entry.settled = true;
    changed = true;
    predict.coins += reward;
    gained += reward;
  }
  if (changed) save();
  return gained;
}

/** 已结算场次（按轮次排序）。 */
export function settledRaces(): { race: Race; entry: Entry; total: number; correct: number }[] {
  const out: { race: Race; entry: Entry; total: number; correct: number }[] = [];
  for (const race of f1.data.races) {
    const entry = predict.entries[race.slug];
    if (!entry?.settled) continue;
    const total = entry.total || questionsFor(race).reduce((s, q) => s + q.answer.length, 0);
    out.push({ race, entry, total, correct: entry.score });
  }
  return out;
}

export const totalCoins = () => predict.coins;

