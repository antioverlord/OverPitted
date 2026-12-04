import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/data/season-champions.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { seasonChampions } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const standings = (lead = 1) => ({
  drivers: [{ pos: '1', name: 'Champion', points: String(100 + lead) }, { pos: '2', name: 'Runner-up', points: '100' }],
  teams: [{ pos: '1', team: 'Winning team', points: String(100 + lead) }, { pos: '2', team: 'Other team', points: '100' }],
});
const weekend = (race = false, sprint = false) => ({ sprint: true, results: { race: race ? [{}] : [], sprint: sprint ? [{}] : [] } });
const winners = { driver: 'Champion', team: 'Winning team' };
const undecided = { driver: '', team: '' };

test('historical final standings ignore current races and respect tied points', () => {
  assert.deepEqual(seasonChampions(2021, 2026, [], standings(0)), winners);
  assert.deepEqual(seasonChampions(1950, 2026, [], standings()), { driver: 'Champion', team: '' });
  assert.deepEqual(seasonChampions(2024, 2026, [], { drivers: [], teams: [] }), undecided);
});
test('current season requires results, not elapsed race dates', () => {
  assert.deepEqual(seasonChampions(2026, 2026, [], standings(500)), undecided);
  assert.deepEqual(seasonChampions(2026, 2026, [weekend()], standings(25)), undecided);
  assert.deepEqual(seasonChampions(2026, 2026, [weekend()], standings(34)), { driver: 'Champion', team: '' });
  assert.deepEqual(seasonChampions(2026, 2026, [weekend()], standings(59)), winners);
});
test('sprint points count separately and equality does not clinch early', () => {
  assert.deepEqual(seasonChampions(2026, 2026, [weekend(false, true)], standings(25)), undecided);
  assert.deepEqual(seasonChampions(2026, 2026, [weekend(false, true)], standings(44)), winners);
  assert.deepEqual(seasonChampions(2026, 2026, [weekend(true, false)], standings(8)), undecided);
  assert.deepEqual(seasonChampions(2026, 2026, [weekend(true, true)], standings(0)), winners);
});
