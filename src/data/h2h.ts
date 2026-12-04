import type { Race, ResultRow } from "./types";

export const position = (row?: ResultRow): number | null =>
  row && /^[1-9]\d*$/.test(row.pos) ? Number(row.pos) : null;

const points = (row?: ResultRow) => Number(row?.points) || 0;
const total = (rows: ResultRow[]) => rows.reduce((sum, row) => sum + points(row), 0);
const lapSeconds = (value?: string) => {
  const match = /^(?:(\d+):)?(\d{1,2}\.\d+)$/.exec(value?.trim() ?? "");
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2]) : null;
};

/** 只比较双方都有有效时间的同一节排位，优先 Q3，再 Q2 / Q1。 */
export function qualifyingGap(a?: ResultRow, b?: ResultRow) {
  for (const key of ["q3", "q2", "q1"] as const) {
    const left = lapSeconds(a?.[key]), right = lapSeconds(b?.[key]);
    if (left !== null && right !== null) return { stage: key.toUpperCase(), seconds: left - right };
  }
  // 早期排位只有单一 Time 栏，不能与现代 Q1/Q2/Q3 混比。
  if (a && b && ![a, b].some(row => row.q1 || row.q2 || row.q3)) {
    const left = lapSeconds(a.time), right = lapSeconds(b.time);
    if (left !== null && right !== null) return { stage: '排位', seconds: left - right };
  }
  return null;
}

export function driverStats(races: Race[], name: string) {
  const race = races.flatMap((r) => r.results.race.filter((d) => d.driver === name));
  const quali = races.flatMap((r) => r.results.qualifying.filter((d) => d.driver === name));
  const sprint = races.flatMap((r) => (r.results.sprint ?? []).filter((d) => d.driver === name));
  const sprintQuali = races.flatMap((r) => (r.results.sprintQualifying ?? []).filter((d) => d.driver === name));
  const positions = (rows: ResultRow[]) => rows.map(position).filter((p): p is number => p !== null);
  const average = (rows: ResultRow[]) => {
    const p = positions(rows);
    return p.length ? (p.reduce((a, b) => a + b, 0) / p.length).toFixed(1) : "—";
  };
  return {
    races: race.length,
    wins: race.filter((r) => position(r) === 1).length,
    podiums: race.filter((r) => position(r) !== null && position(r)! <= 3).length,
    qualiWins: quali.filter((r) => position(r) === 1).length,
    dnfs: race.filter((r) => /DNF|retired/i.test(`${r.pos} ${r.time}`)).length,
    raceAverage: average(race), qualiAverage: average(quali),
    best: positions(race).length ? Math.min(...positions(race)) : "—",
    qualifying: quali.length,
    bestQuali: positions(quali).length ? Math.min(...positions(quali)) : "—",
    q3: quali.filter((r) => lapSeconds(r.q3) !== null || (position(r) !== null && position(r)! <= 10)).length,
    q3Available: races.some((r) => r.results.qualifying.some((d) => lapSeconds(d.q2) !== null || lapSeconds(d.q3) !== null)),
    pointsFinishes: race.filter((r) => points(r) > 0).length,
    classified: positions(race).length,
    dns: race.filter((r) => /\bDNS\b|did not start/i.test(`${r.pos} ${r.time}`)).length,
    dsq: race.filter((r) => /\bDSQ\b|disqualified/i.test(`${r.pos} ${r.time}`)).length,
    laps: race.reduce((sum, r) => sum + (Number(r.laps) || 0), 0),
    racePoints: total(race),
    sprintPoints: total(sprint),
    pointsPerRace: race.length ? (total(race) / race.length).toFixed(2) : "—",
    sprints: sprint.length,
    sprintWins: sprint.filter((r) => position(r) === 1).length,
    sprintPodiums: sprint.filter((r) => position(r) !== null && position(r)! <= 3).length,
    sprintQualiWins: sprintQuali.filter((r) => position(r) === 1).length,
    sprintAverage: average(sprint),
  };
}

export function compareDrivers(races: Race[], left: string, right: string) {
  const rows = [...races].sort((a, b) => a.round - b.round).map((r) => ({
    slug: r.slug, round: r.round, title: r.title.replace(" Grand Prix", ""),
    race: [left, right].map((name) => r.results.race.find((d) => d.driver === name)),
    qualifying: [left, right].map((name) => r.results.qualifying.find((d) => d.driver === name)),
    sprint: [left, right].map((name) => (r.results.sprint ?? []).find((d) => d.driver === name)),
    sprintQualifying: [left, right].map((name) => (r.results.sprintQualifying ?? []).find((d) => d.driver === name)),
  })).filter((r) => [...r.race, ...r.qualifying, ...r.sprint, ...r.sprintQualifying].some(Boolean));
  const score = (kind: "race" | "qualifying" | "sprint" | "sprintQualifying") => {
    const result = { left: 0, right: 0, tied: 0, counted: 0 };
    for (const r of rows) {
      const a = position(r[kind][0]), b = position(r[kind][1]);
      if (a === null || b === null || left === right) continue;
      result.counted++;
      if (a < b) result.left++;
      else if (a > b) result.right++;
      else result.tied++;
    }
    return result;
  };
  let cumulativeLeft = 0, cumulativeRight = 0;
  const trend = rows.filter((r) => [...r.race, ...r.sprint].some(Boolean)).map((r) => {
    const a = points(r.race[0]) + points(r.sprint[0]);
    const b = points(r.race[1]) + points(r.sprint[1]);
    cumulativeLeft += a;
    cumulativeRight += b;
    return { round: r.round, title: r.title, left: a, right: b, gap: a - b, cumulativeLeft, cumulativeRight, cumulativeGap: cumulativeLeft - cumulativeRight };
  });
  const gaps = rows.map((r) => qualifyingGap(r.qualifying[0], r.qualifying[1])).filter((g) => g !== null);
  return {
    rows, trend, race: score("race"), qualifying: score("qualifying"), sprint: score("sprint"), sprintQualifying: score("sprintQualifying"),
    qualifyingGap: gaps.length ? gaps.reduce((sum, g) => sum + g.seconds, 0) / gaps.length : null,
    qualifyingGapCount: gaps.length,
  };
}
