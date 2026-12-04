/**
 * 把官网赛程/赛果变成服务器上的比赛（round）与标准答案。
 * 题目结构与客户端 src/stores/predict.ts 保持一致：8 题，领奖台一题选三位。
 */
import { fetchSeason } from "./f1-fetch.mjs";

const asNum = (s) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const seconds = (t) => {
  const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(t ?? "");
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
};
const bucketOf = (n, cuts, labels) =>
  n <= cuts[0] ? labels[0] : n <= cuts[1] ? labels[1] : n <= cuts[2] ? labels[2] : labels[3];

const DNF_OPTIONS = ["0–1 人", "2–3 人", "4–5 人", "6 人以上"];
const TIME_OPTIONS = ["1:20:00 以内", "1:20:00 – 1:30:00", "1:30:00 – 1:40:00", "1:40:00 以上"];
const YES_NO = ["会", "不会"];

/** 车手/车队分值：积分榜越靠前（越热门）分越低。 */
function driverPoints(name, list) {
  const idx = list.findIndex((d) => d.name === name);
  if (idx < 0) return 30;
  return Math.round(10 + (idx / Math.max(1, list.length - 1)) * 30);
}
function teamPoints(name, list) {
  const idx = list.findIndex((t) => t.team === name);
  if (idx < 0) return 20;
  return Math.round(10 + (idx / Math.max(1, list.length - 1)) * 20);
}

const byPoints = (options) => options.sort((a, b) => a.points - b.points || a.value.localeCompare(b.value));
const flat = (values, points = 10) => values.map((value) => ({ value, points }));

/** 排位赛开始就是截止时间。 */
export function deadlineOf(race) {
  const quali = race.sessions.find((s) => s.key === "qualifying");
  return quali?.startUtc ?? race.sessions[0]?.startUtc ?? race.startDate;
}

function roster(race, data) {
  const rows = race.results.race;
  const drivers = rows.length
    ? rows.map((r) => r.driver)
    : (data.standings?.drivers ?? []).map((d) => d.name);
  const teams = rows.length
    ? [...new Set(rows.map((r) => r.team))]
    : (data.standings?.teams ?? []).map((t) => t.team);
  return { drivers: [...new Set(drivers)].filter(Boolean), teams: [...new Set(teams)].filter(Boolean) };
}

/** 生成该站题目（答案为空时不能结算）。 */
export function buildQuestions(race, data) {
  const { drivers, teams } = roster(race, data);
  const rows = race.results.race;
  const quali = race.results.qualifying;
  const finishers = rows
    .filter((r) => /^\d+$/.test(r.pos))
    .sort((a, b) => asNum(a.pos) - asNum(b.pos));
  const winner = finishers[0];
  const podium = finishers.slice(0, 3).map((r) => r.driver);
  const pole = quali[0]?.driver ?? "";

  const teamPts = new Map();
  for (const r of rows) teamPts.set(r.team, (teamPts.get(r.team) ?? 0) + Number(r.points || 0));
  const topTeam = [...teamPts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  const dnf = rows.filter((r) => r.pos === "NC").length;
  const poleWins = pole && winner ? (pole === winner.driver ? "会" : "不会") : "";

  const gridPos = new Map(quali.map((r, i) => [r.driver, i + 1]));
  const fromBack = finishers.some((r) => (gridPos.get(r.driver) ?? 99) >= 10 && asNum(r.pos) <= 5);
  const p10Top5 = winner ? (fromBack ? "会" : "不会") : "";

  const winTime = seconds(winner?.time ?? "");
  const timeBucket = Number.isFinite(winTime) ? bucketOf(winTime, [4800, 5400, 6000], TIME_OPTIONS) : "";

  const driverOptions = byPoints(drivers.map((d) => ({ value: d, points: driverPoints(d, data.standings.drivers) })));
  const teamOptions = byPoints(teams.map((t) => ({ value: t, points: teamPoints(t, data.standings.teams) })));

  const q = (id, label, kind, multi, options, answer) => ({
    id,
    label,
    points: 10,
    multi,
    options: options.map((o) => o.value),
    optionPoints: Object.fromEntries(options.map((o) => [o.value, o.points])),
    answer,
  });

  return [
    q("podium", "领奖台上的车手", "driver", 3, driverOptions, podium),
    q("pole", "谁拿排位赛杆位？", "driver", 1, driverOptions, pole ? [pole] : []),
    q("winningTeam", "冠军车属于哪支车队？", "team", 1, teamOptions, winner ? [winner.team] : []),
    q("topTeam", "本站积分最多的车队是？", "team", 1, teamOptions, topTeam ? [topTeam] : []),
    q("dnf", "正赛有多少人没能完赛？", "choice", 1, flat(DNF_OPTIONS), winner ? [bucketOf(dnf, [1, 3, 5], DNF_OPTIONS)] : []),
    q("poleWins", "杆位车手会赢下正赛吗？", "choice", 1, flat(YES_NO), poleWins ? [poleWins] : []),
    q("p10Top5", "有人从第 10 位或更后发车、最终进入前 5 吗？", "choice", 1, flat(YES_NO), p10Top5 ? [p10Top5] : []),
    q("raceTime", "冠军完赛用时落在哪一档？", "choice", 1, flat(TIME_OPTIONS), timeBucket ? [timeBucket] : []),
  ];
}

/** 该赛季每一站 → 一条比赛记录（不含 id/published，由服务器补）。 */
export async function f1Rounds(season, { log = () => {} } = {}) {
  const data = await fetchSeason(season, { log });
  return data.races.map((race) => ({
    slug: race.slug,
    title: race.title || race.officialName || race.slug,
    round: race.round,
    city: race.city,
    country: race.country,
    deadline: deadlineOf(race),
    questions: buildQuestions(race, data),
    hasResult: race.results.race.length > 0,
  }));
}

/** 抓一遍赛果，算出每站的标准答案（没有成绩的站给 null）。 */
export async function f1Results(season, { log = () => {} } = {}) {
  const data = await fetchSeason(season, { log });
  const out = {};
  for (const race of data.races) {
    if (!race.results.race.length) continue;
    const qs = buildQuestions(race, data);
    if (qs.some((x) => !x.answer.length)) continue;
    out[race.slug] = Object.fromEntries(qs.map((x) => [x.id, x.answer]));
  }
  return out;
}

/** 一题得分：命中的选项按该选项分值计（双倍题由调用方乘 2）。 */
export function scoreQuestion(q, picked, correct) {
  const list = Array.isArray(picked) ? picked : picked == null ? [] : [picked];
  const truth = Array.isArray(correct) ? correct : correct == null ? [] : [correct];
  return list.filter((v) => truth.includes(v)).reduce((n, v) => n + (q.optionPoints?.[v] ?? q.points ?? 0), 0);
}
