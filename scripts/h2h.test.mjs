import { test } from "node:test";
import assert from "node:assert/strict";
import { compareDrivers, driverStats, qualifyingGap } from "../src/data/h2h.ts";

const row = (driver, pos, time = "") => ({ driver, pos, time });
const race = (round, raceRows, qualiRows = []) => ({ slug: String(round), round, title: `Round ${round}`, results: { race: raceRows, qualifying: qualiRows } });

test("H2H excludes missing/unclassified results and counts ties separately", () => {
  const races = [
    race(1, [row("A", "2"), row("B", "1")], [row("A", "1"), row("B", "2")]),
    race(2, [row("A", "NC", "DNF"), row("B", "4")]),
    race(3, [row("A", "3")]),
    race(4, [row("A", "1"), row("B", "DSQ")]),
    race(5, [row("A", "2"), row("B", "2")]),
    race(6, [row("A", "10", "DNF"), row("B", "11", "DNF")]),
  ];
  const result = compareDrivers(races, "A", "B");
  assert.deepEqual(result.race, { left: 1, right: 1, tied: 1, counted: 3 });
  assert.deepEqual(result.qualifying, { left: 1, right: 0, tied: 0, counted: 1 });
  const stats = driverStats(races, "A");
  assert.equal(stats.wins, 1);
  assert.equal(stats.podiums, 4);
  assert.equal(stats.dnfs, 2);
  assert.equal(stats.raceAverage, "3.6");
  assert.equal(stats.qualiAverage, "1.0");
  assert.equal(stats.best, 1);
});

test("empty seasons have no invented results or averages", () => {
  assert.equal(driverStats([], "A").raceAverage, "—");
  assert.equal(driverStats([], "A").best, "—");
  assert.equal(compareDrivers([], "A", "B").race.counted, 0);
  assert.equal(compareDrivers([race(1, [row("A", "1")])], "A", "A").race.counted, 0);
});

test("sprint points, finish rates and cumulative gaps use the correct sessions", () => {
  const first = race(1, [
    { ...row("A", "1"), points: "25", laps: "58" },
    { ...row("B", "3"), points: "15", laps: "58" },
  ], [{ ...row("A", "1"), q3: "1:20.100" }, { ...row("B", "2"), q3: "1:20.300" }]);
  first.results.sprint = [{ ...row("A", "2"), points: "7" }, { ...row("B", "1"), points: "8" }];
  first.results.sprintQualifying = [row("A", "2"), row("B", "1")];
  const second = race(2, [{ ...row("A", "DNS"), points: "0" }, { ...row("B", "1"), points: "25" }]);
  const stats = driverStats([first, second], "A");
  assert.equal(stats.racePoints, 25);
  assert.equal(stats.sprintPoints, 7);
  assert.equal(stats.pointsPerRace, "12.50");
  assert.equal(stats.pointsFinishes, 1);
  assert.equal(stats.dns, 1);
  assert.equal(stats.dnfs, 0);
  assert.equal(stats.q3, 1);
  assert.equal(stats.laps, 58);
  assert.equal(stats.sprintPodiums, 1);
  const result = compareDrivers([second, first], "A", "B");
  assert.deepEqual(result.trend.map(r => [r.round, r.left, r.right, r.cumulativeGap]), [[1, 32, 23, 9], [2, 0, 25, -16]]);
  assert.equal(result.sprint.right, 1);
  assert.equal(result.sprintQualifying.right, 1);
});

test("qualifying gaps compare only matching valid sessions", () => {
  const a = { q1: "1:21.000", q2: "1:20.100", q3: "1:19.000" };
  const b = { q1: "1:22.000", q2: "1:20.300", q3: "DNF" };
  const gap = qualifyingGap(a, b);
  assert.equal(gap.stage, "Q2");
  assert.ok(Math.abs(gap.seconds + .2) < 1e-9);
  assert.equal(qualifyingGap({ q3: "1:19.000" }, { q1: "1:22.000" }), null);
  assert.equal(driverStats([race(1, [], [{ ...row("A", "1"), q1: "1:22.000" }])], "A").q3Available, false);
});

test('historical qualifying compares single-session times without mixing Q stages', () => {
  const gap = qualifyingGap({ time: '1:22.340' }, { time: '1:22.540' });
  assert.equal(gap.stage, '排位');
  assert.ok(Math.abs(gap.seconds + .2) < 1e-9);
  assert.equal(qualifyingGap({ time: '1:22.340', q1: '1:22.340' }, { time: '1:22.540' }), null);
  assert.equal(qualifyingGap({ time: 'DNQ' }, { time: '1:22.540' }), null);
});
