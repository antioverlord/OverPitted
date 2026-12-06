import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/lib/race-calendar.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { raceWeekendBounds, raceWeekendState, raceCalendar, selectedCalendarRace } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const at = value => Date.parse(value);
const session = (key, startUtc, endUtc) => ({ key, name: key, label: key, startUtc, endUtc, order: 1 });
const race = (round, slug, start, end) => ({ round, slug, title: `${slug} Grand Prix`, sessions: start ? [session('race', start, end)] : [], startDate: '', endDate: '' });
const weekend = { ...race(3, 'round-three'), startDate: '2026-03-06T00:00:00.000Z', endDate: '2026-03-08T23:59:59.999Z', sessions: [
  session('race', '2026-03-08T04:00:00Z', '2026-03-08T06:00:00Z'),
  session('fp1', '2026-03-06T01:30:00Z', '2026-03-06T02:30:00Z'),
  session('qualifying', '2026-03-07T05:00:00Z', '2026-03-07T06:00:00Z'),
] };

test('weekend begins at FP1, stays current between sessions, and ends after the final session', () => {
  assert.deepEqual(raceWeekendBounds(weekend), { start: at('2026-03-06T01:30:00Z'), end: at('2026-03-08T06:00:00Z') });
  assert.equal(raceWeekendState(weekend, at('2026-03-06T00:30:00Z')), 'future');
  assert.equal(raceWeekendState(weekend, at('2026-03-06T01:30:00Z')), 'current');
  assert.equal(raceWeekendState(weekend, at('2026-03-06T01:45:00Z')), 'current');
  const gap = at('2026-03-07T10:00:00Z');
  assert.equal(weekend.sessions.some(s => gap >= at(s.startUtc) && gap <= at(s.endUtc)), false);
  assert.equal(raceWeekendState(weekend, gap), 'current');
  assert.equal(raceWeekendState(weekend, at('2026-03-08T06:00:00Z')), 'current');
  assert.equal(raceWeekendState(weekend, at('2026-03-08T06:00:00.001Z')), 'past');
});

test('calendar starts at current, then next and other future rounds, then past rounds', () => {
  const races = [
    race(5, 'five', '2026-03-22T04:00:00Z', '2026-03-22T06:00:00Z'),
    race(1, 'one', '2026-02-08T04:00:00Z', '2026-02-08T06:00:00Z'),
    weekend,
    race(4, 'four', '2026-03-15T04:00:00Z', '2026-03-15T06:00:00Z'),
    race(2, 'two', '2026-02-22T04:00:00Z', '2026-02-22T06:00:00Z'),
  ];
  const original = races.map(r => r.round);
  const current = raceCalendar(races, at('2026-03-07T10:00:00Z'));
  assert.equal(current.current.slug, 'round-three');
  assert.equal(current.next.slug, 'four');
  assert.equal(current.focus.slug, 'round-three');
  assert.deepEqual(current.ordered.map(r => r.round), [3, 4, 5, 1, 2]);
  assert.deepEqual(races.map(r => r.round), original);
  const between = raceCalendar(races, at('2026-03-09T10:00:00Z'));
  assert.equal(between.current, undefined);
  assert.equal(between.next.slug, 'four');
  assert.deepEqual(between.ordered.map(r => r.round), [4, 5, 1, 2, 3]);
});

test('before season only first upcoming is next; completed season has no focus labels and defaults to last round', () => {
  const races = [weekend, race(4, 'four', '2026-03-15T04:00:00Z', '2026-03-15T06:00:00Z')];
  const before = raceCalendar(races, at('2026-01-01T00:00:00Z'));
  assert.equal(before.current, undefined);
  assert.equal(before.next.slug, weekend.slug);
  assert.equal(selectedCalendarRace(races, '', at('2026-01-01T00:00:00Z')).slug, weekend.slug);
  const finished = raceCalendar(races, at('2026-12-31T00:00:00Z'));
  assert.equal(finished.current, undefined);
  assert.equal(finished.next, undefined);
  assert.equal(finished.focus, undefined);
  assert.deepEqual(finished.ordered.map(r => r.round), [3, 4]);
  assert.equal(selectedCalendarRace(races, '', at('2026-12-31T00:00:00Z')).slug, 'four');
});

test('date fallback covers the last day and malformed dates do not become a live weekend', () => {
  const dates = { ...race(1, 'dates'), startDate: '2026-03-06', endDate: '2026-03-08' };
  assert.equal(raceWeekendState(dates, at('2026-03-05T23:59:59Z')), 'future');
  assert.equal(raceWeekendState(dates, at('2026-03-08T23:59:59Z')), 'current');
  assert.equal(raceWeekendState(dates, at('2026-03-09T00:00:00Z')), 'past');
  const invalidSessions = { ...dates, sessions: [session('invalid', 'invalid', 'invalid')] };
  assert.equal(raceWeekendState(invalidSessions, at('2026-03-07T12:00:00Z')), 'current');
  assert.equal(raceWeekendState({ ...dates, startDate: '', endDate: '' }), 'unknown');
  assert.equal(raceCalendar([{ ...dates, startDate: 'bad', endDate: 'bad' }]).focus, undefined);
  const partial = { ...weekend, sessions: [...weekend.sessions, session('bad', 'bad', 'bad')] };
  assert.deepEqual(raceWeekendBounds(partial), raceWeekendBounds(weekend));
});

test('explicit race selection survives empty loading lists, absent seasons, and round changes', () => {
  const intent = 'australia';
  const yearA = [race(1, 'bahrain'), race(3, 'australia')];
  const yearB = [race(1, 'australia'), race(2, 'bahrain')];
  assert.equal(selectedCalendarRace(yearA, intent).round, 3);
  assert.equal(selectedCalendarRace([], intent), undefined);
  assert.equal(selectedCalendarRace([race(1, 'bahrain')], intent), undefined);
  assert.equal(selectedCalendarRace(yearB, intent).round, 1);
  assert.equal(selectedCalendarRace(yearA, intent).round, 3);
  assert.equal(selectedCalendarRace(yearA, 'AUSTRALIA').slug, intent);
  assert.equal(selectedCalendarRace(yearA, 'unknown-race'), undefined);
});

test('bundled Abu Dhabi R23 is current during Sunday break and no later round is marked next', () => {
  const snapshot = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
  const calendar = raceCalendar(snapshot.races, at('2026-12-06T08:00:00Z'));
  assert.equal(calendar.current.slug, 'abu-dhabi');
  assert.equal(calendar.current.round, 23);
  assert.equal(calendar.next, undefined);
  assert.equal(calendar.ordered[0].slug, 'abu-dhabi');
  assert.equal(calendar.ordered[1].round, 1);
});
