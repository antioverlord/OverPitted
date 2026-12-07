import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { createGameServer } from '../server/app.mjs';

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-multipliers-'));
  let now = Date.parse('2026-12-07T10:00:00Z'), server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'isolated-multiplier-admin', clock: () => now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await start();
  const request = async (path, method = 'GET', body, token, status = 200) => {
    const response = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  return { request, admin: (path, method, body, status = 200) => request('/admin' + path, method, body, 'isolated-multiplier-admin', status),
    restart: async () => { await stop(); await start(); }, deadline: () => { now = Date.parse('2026-12-07T12:00:00Z'); } };
}
const draft = () => ({ title: '活动日大奖赛', season: 2026, deadline: '2026-12-07T12:00:00Z', multiplier: 10, questions: [
  { id: 'podium', label: '领奖台', points: 10, multiplier: 3, options: ['A', 'B', 'C', 'D'], kind: 'driver', presentation: 'podium', multi: 3, ordered: true },
  { id: 'winner', label: '获胜者', points: 20, options: ['A', 'B'], optionPoints: { A: 0, B: 25 } },
] });

test('activity and question multipliers compose with podium/boost, credit all entries once, survive corrections and restart', async t => {
  const f = await fixture(t);
  const alice = await f.request('/register', 'POST', { name: 'ActivityAlice', password: 'activity-test-password' });
  const bob = await f.request('/register', 'POST', { name: 'ActivityBob', password: 'activity-test-password' });
  let r = await f.admin('/rounds', 'POST', draft(), 201);
  r = await f.admin(`/rounds/${r.id}/publish`, 'POST', { revision: r.revision });
  for (const p of [alice, bob]) await f.request(`/rounds/${r.id}/entry`, 'PUT', { revision: r.revision, answers: { podium: ['A', 'B', 'C'], winner: 'B' }, boost: 'podium', multiplier: 100 }, p.token);
  const endpoint = `/rounds/${r.id}/multipliers`;
  const payload = { revision: r.revision, multiplier: 10, questions: [{ id: 'podium', multiplier: 2 }, { id: 'winner', multiplier: 1 }] };
  await f.request('/admin' + endpoint, 'PUT', payload, alice.token, 401);
  r = await f.admin(endpoint, 'PUT', payload);
  await f.admin(endpoint, 'PUT', payload, 409);
  const visible = (await f.request('/state', 'GET', undefined, alice.token)).rounds[0];
  assert.equal(visible.mine.answers.winner, 'B');
  assert.equal(visible.multiplier, 10); assert.equal(visible.questions[0].multiplier, 2);
  await f.admin(`/rounds/${r.id}`, 'PUT', { ...r, multiplier: 2 }, 409);
  await f.admin(`/rounds/${r.id}`, 'PUT', { ...r, questions: r.questions.map(q => ({ ...q, points: 1000 })) }, 409);
  await f.admin(`/rounds/${r.id}/images`, 'PUT', { revision: r.revision, image: '', multiplier: 100, questions: r.questions.map(q => ({ id: q.id })) }, 400);
  f.deadline();
  const settle = async answers => { r = await f.admin(`/rounds/${r.id}/settle`, 'POST', { revision: r.revision, answers }); };
  await settle({ podium: ['A', 'B', 'C'], winner: 'B' });
  let state = await f.request('/state', 'GET', undefined, alice.token);
  // 3 correct podium places × 10 × positional 2 × boost 2 × question 2 × round 10, plus 25 × 10.
  assert.equal(state.points, 2650);
  assert.equal(state.economy.coins, 12650);
  assert.ok(state.leaderboard.every(row => row.points === 2650));
  assert.equal(state.rounds[0].mine.score.correct, 4);
  await settle({ podium: ['A', 'B', 'C'], winner: 'B' });
  assert.equal((await f.request('/economy', 'GET', undefined, alice.token)).coins, 12650);
  await f.admin(endpoint, 'PUT', { ...payload, revision: r.revision }, 409);
  await settle({ podium: ['A', 'B', 'C'], winner: 'A' });
  state = await f.request('/state', 'GET', undefined, alice.token);
  assert.equal(state.points, 2400);
  assert.equal(state.economy.coins, 12400);
  await f.restart();
  state = await f.request('/state', 'GET', undefined, alice.token);
  assert.equal(state.points, 2400);
  assert.equal(state.economy.coins, 12400);
  assert.equal(state.rounds[0].multiplier, 10);
});

test('legacy rounds default to x1 and multiplier APIs reject invalid values and changes outside their contract', async t => {
  const f = await fixture(t);
  const initial = draft(); delete initial.multiplier; delete initial.questions[0].multiplier;
  const r = await f.admin('/rounds', 'POST', initial, 201);
  assert.equal(r.multiplier, 1); assert.ok(r.questions.every(q => q.multiplier === 1));
  for (const multiplier of [0, -1, 1.5, 101, '10', null]) {
    await f.admin('/rounds', 'POST', { ...initial, multiplier }, 400);
    await f.admin('/rounds', 'POST', { ...initial, questions: initial.questions.map(q => ({ ...q, multiplier })) }, 400);
  }
  const valid = { revision: r.revision, multiplier: 10, questions: r.questions.map(q => ({ id: q.id, multiplier: 1 })) };
  const endpoint = `/rounds/${r.id}/multipliers`;
  for (const patch of [{ questions: [] }, { points: 500 }, { multiplier: null }, { questions: [{ id: 'fake', multiplier: 1 }, valid.questions[1]] }, { questions: [{ id: 'podium', multiplier: 1, options: ['X'] }, valid.questions[1]] }]) {
    await f.admin(endpoint, 'PUT', { ...valid, ...patch }, 400);
  }
  assert.equal((await f.admin('/rounds'))[0].revision, r.revision);
});

test('player option rewards show combined multipliers and retain zero-point options', async () => {
  const compiled = await build({ entryPoints: ['src/data/prediction-media.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
  const { communityQuestion } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  const q = { ...draft().questions[1], multiplier: 3 };
  assert.deepEqual(communityQuestion(q, undefined, 10).options.map(o => o.points), [0, 750]);
  assert.deepEqual(communityQuestion(draft().questions[1]).options.map(o => o.points), [0, 25]);
});

test('uploaded images must be strictly smaller than one megabyte', async t => {
  const f = await fixture(t);
  const image = Buffer.alloc(1_000_000);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(image);
  await f.admin('/media', 'POST', { dataUrl: 'data:image/png;base64,' + image.toString('base64') }, 400);
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  assert.match((await f.admin('/media', 'POST', { dataUrl: 'data:image/png;base64,' + tiny.toString('base64') }, 201)).url, /^\/media\//);
});
