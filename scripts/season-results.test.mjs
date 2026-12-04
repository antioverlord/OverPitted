import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRaceSessionResults } from '../plugins/f1-fetch.mjs';

const table = (head, cells) => `<table><thead><tr>${head.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody><tr>${cells.map(x => `<td>${x}</td>`).join('')}</tr></tbody></table>`;
const result = table(['Pos', 'No', 'Driver', 'Team', 'Time', 'Pts'], ['1', '44', 'Lewis HamiltonHAM', 'Mercedes', '1:20:00.000', '25']);
const qualifying = table(['Pos', 'No', 'Driver', 'Team', 'Q1', 'Q2', 'Q3'], ['1', '44', 'Lewis HamiltonHAM', 'Mercedes', '1:20.100', '1:19.100', '1:18.100']);
const base = 'https://www.formula1.com/en/results/2023/races/1207/azerbaijan/';
const race = { raceId: 1207, slug: 'azerbaijan' };
const links = ['qualifying', 'sprint-results', 'sprint-qualifying'].map(k => `<a href="${base}${k}">${k}</a>`).join('');

test('discovers qualifying and both sprint sessions from the race page, not the season index', async () => {
  const seen = [];
  const { results, complete } = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => {
    seen.push(url);
    return url.endsWith('race-result') ? result + links + '<a href="/en/results/2024/races/999/other/qualifying">Other year</a>' : url.endsWith('sprint-results') ? result : qualifying;
  } });
  assert.equal(complete, true);
  assert.equal(seen.length, 4);
  assert.equal(results.qualifying[0].q3, '1:18.100');
  assert.equal(results.sprintQualifying[0].q1, '1:20.100');
  assert.equal(results.sprint[0].points, '25');
});
test('old cache is supplemented without losing existing results; failures remain retryable', async () => {
  const existing = { race: [{ driver: 'Saved', pos: '1' }], sprint: [{ driver: 'Saved sprint', pos: '2' }] };
  const first = await fetchRaceSessionResults(2023, race, { existing, fetchHtml: async url => {
    if (url.endsWith('race-result')) return links;
    if (url.endsWith('sprint-qualifying')) throw Error('offline');
    return qualifying;
  } });
  assert.equal(first.complete, false);
  assert.deepEqual(first.results.race, existing.race);
  assert.deepEqual(first.results.sprint, existing.sprint);
  assert.equal(first.results.qualifying.length, 1);
  const seen = [];
  const second = await fetchRaceSessionResults(2023, race, { existing: first.results, fetchHtml: async url => {
    seen.push(url); return url.endsWith('race-result') ? links : qualifying;
  } });
  assert.equal(second.complete, true);
  assert.deepEqual(seen, [base + 'race-result', base + 'sprint-qualifying']);
});
test('cancelled rounds do not invent results; historical single-session times are retained', async () => {
  const cancelled = await fetchRaceSessionResults(2023, race, { fetchHtml: async () => '<table><tbody><tr><td>No results available</td></tr></tbody></table>' });
  assert.equal(cancelled.results.race.length, 0);
  const old = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => url.endsWith('race-result') ? result + `<a href="${base}qualifying">Qualifying</a>` : table(['Pos', 'Driver', 'Team', 'Time'], ['1', 'Driver A', 'Team A', '1:22.340']) });
  assert.equal(old.results.qualifying[0].time, '1:22.340');
  assert.equal(old.results.qualifying[0].q1, '');
});
