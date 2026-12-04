import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createGameServer } from '../server/app.mjs';

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-hunao-'));
  let now = Date.parse('2026-12-03T10:00:00Z');
  let server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'test-admin', clock: () => now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await start();
  const request = async (path, method = 'GET', data, token, status = 200) => {
    const response = await fetch(base + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const admin = (path, method, data, status) => request('/admin' + path, method, data, 'test-admin', status);
  const publish = async draft => {
    const round = await admin('/rounds', 'POST', draft, 201);
    return admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
  };
  return { dataDir, request, admin, publish, stop, start, setTime: time => { now = Date.parse(time); } };
}

const baseRound = { title: 'Hunao GP', season: 2026, deadline: '2026-12-03T12:00:00Z' };
const questions = [
  { id: 'podium', label: 'Podium', points: 10, options: ['A', 'B', 'C', 'D'], kind: 'driver', presentation: 'podium', multi: 3, ordered: true, hint: 'Top three', optionPoints: { A: 5, B: 10, C: 15, D: 20 }, optionChances: { A: 80, B: 60, C: 40, D: 20 }, optionTeams: { A: 'T1', B: 'T2', C: 'T3', D: 'T4' } },
  { id: 'team', label: 'Team', points: 7, options: ['T1', 'T2'], kind: 'team', presentation: 'picker' },
  { id: 'duel', label: 'Duel', points: 4, options: ['A', 'B'], kind: 'driver', presentation: 'duel' },
  { id: 'range', label: 'Count', points: 6, options: ['1', '2', '3'], kind: 'choice', presentation: 'range' },
  { id: 'choice', label: 'Safety car', points: 8, options: ['Yes', 'No'], kind: 'choice', presentation: 'choices' },
];
const truth = { podium: ['A', 'B', 'C'], team: 'T1', duel: 'A', range: '2', choice: 'Yes' };

test('Hunao matches official layouts and scoring; official rewards never enter the rankings', async t => {
  const f = await fixture(t);
  const alice = await f.request('/register', 'POST', { name: 'Alice', password: 'alice-password' });
  const bob = await f.request('/register', 'POST', { name: 'Bob', password: 'bob-password' });
  let round = await f.publish({ ...baseRound, questions });
  assert.equal(round.source, 'hunao');
  assert.deepEqual(round.questions.map(q => q.presentation), ['podium', 'picker', 'duel', 'range', 'choices']);
  assert.deepEqual(round.questions[0].optionChances, questions[0].optionChances);
  const submit = (answers, boost, token = alice.token, status = 200) => f.request(`/rounds/${round.id}/entry`, 'PUT', { revision: round.revision, answers, boost, points: 999999 }, token, status);
  await submit({ ...truth, podium: ['A', 'A', 'C'] }, '', alice.token, 400);
  await submit({ ...truth, podium: ['A', 'B'] }, '', alice.token, 400);
  await submit(truth, ['podium', 'team'], alice.token, 400);
  await submit(truth, 'missing', alice.token, 400);
  await submit(truth, 'podium');
  await submit({ ...truth, podium: ['B', 'A', 'C'] }, 'duel', bob.token);
  for (const changes of [
    { source: 'official' },
    { questions: questions.map(q => q.id === 'podium' ? { ...q, optionPoints: { ...q.optionPoints, A: 50 } } : q) },
    { questions: questions.map(q => q.id === 'choice' ? { ...q, hint: 'Changed' } : q) },
  ]) await f.admin(`/rounds/${round.id}`, 'PUT', { ...baseRound, questions, ...changes, revision: round.revision }, 409);
  round = await f.admin(`/rounds/${round.id}`, 'PUT', { ...baseRound, questions, title: 'Renamed GP', revision: round.revision });

  let official = await f.publish({ ...baseRound, title: 'Official', source: 'official', questions: [{ id: 'winner', label: 'Winner', points: 1000, options: ['A', 'B'] }] });
  await f.request(`/rounds/${official.id}/entry`, 'PUT', { revision: official.revision, answers: { winner: 'A' }, boost: 'winner' }, alice.token);
  let previous = await f.publish({ ...baseRound, title: 'Previous season', season: 2025, questions: [{ id: 'winner', label: 'Winner', points: 10, options: ['A', 'B'] }] });
  await f.request(`/rounds/${previous.id}/entry`, 'PUT', { revision: previous.revision, answers: { winner: 'A' } }, alice.token);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).points, 0);
  await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: truth }, 409);
  f.setTime(round.deadline);
  await submit(truth, 'podium', alice.token, 409);
  for (const answers of [
    { ...truth, podium: ['A', 'A', 'C'] },
    { ...truth, podium: ['A', 'B'] },
    { ...truth, team: ['T1', 'T2'] },
  ]) await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers }, 400);
  round = await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: truth });
  official = await f.admin(`/rounds/${official.id}/settle`, 'POST', { revision: official.revision, answers: { winner: 'A' } });
  previous = await f.admin(`/rounds/${previous.id}/settle`, 'POST', { revision: previous.revision, answers: { winner: 'A' } });
  let state = await f.request('/state', 'GET', undefined, alice.token);
  assert.deepEqual(state.leaderboard.map(row => [row.name, row.points, row.correct, row.total]), [['Alice', 145, 7, 7], ['Bob', 74, 7, 7]]);
  assert.equal(state.points, 155, 'personal Hunao points span seasons');
  assert.deepEqual(state.rounds.find(r => r.id === round.id).mine.score, { points: 145, correct: 7, total: 7 });
  assert.equal((await f.request('/state')).rounds.find(r => r.id === round.id).mine, null);
  assert.ok(JSON.parse(readFileSync(join(f.dataDir, 'game.json'), 'utf8')).entries.every(e => !Object.hasOwn(e, 'score')), 'calculated scores are not persisted');
  assert.deepEqual(state.rounds.find(r => r.id === official.id).leaderboard, []);
  assert.equal((await f.request('/state')).points, 0, 'anonymous cannot read personal rewards');
  assert.equal((await f.request('/state?season=2025', 'GET', undefined, alice.token)).leaderboard[0].points, 10);

  round = await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: truth });
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).points, 155, 'settlement is derived rather than accumulated');
  round = await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { ...truth, podium: ['B', 'A', 'C'] } });
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).points, 125, 'answer corrections replace the former reward');

  await f.stop();
  const database = JSON.parse(readFileSync(join(f.dataDir, 'game.json'), 'utf8'));
  // Imported databases may still contain legacy F1 rounds and pre-metadata manual rounds.
  database.rounds.push({ ...official, id: 'legacy-f1', source: 'f1' });
  database.entries.push({ userId: alice.user.id, roundId: 'legacy-f1', answers: { winner: 'A' }, at: 1 });
  const legacy = database.rounds.find(r => r.id === previous.id);
  delete legacy.source;
  for (const q of legacy.questions) for (const key of ['kind', 'presentation', 'multi', 'ordered']) delete q[key];
  writeFileSync(join(f.dataDir, 'game.json'), JSON.stringify(database));
  await f.start();
  state = await f.request('/state', 'GET', undefined, alice.token);
  assert.equal(state.points, 125);
  assert.equal(state.rounds.find(r => r.id === round.id).mine.boost, 'podium');
  assert.deepEqual(state.rounds.find(r => r.id === 'legacy-f1').leaderboard, []);
  assert.equal(state.leaderboard.length, 2);
  assert.equal((await f.request('/state?season=2025')).leaderboard[0].points, 10);
});

test('question metadata and option scores are constrained before publication', async t => {
  const f = await fixture(t);
  for (const invalid of [
    { ...questions[0], multi: 2 }, { ...questions[0], ordered: false }, { ...questions[0], kind: 'team' },
    { ...questions[1], kind: 'choice' }, { ...questions[2], options: ['A', 'B', 'C'] },
    { ...questions[3], kind: 'driver' }, { ...questions[4], multi: 2 },
    { ...questions[4], ordered: true }, { ...questions[4], multi: 0 },
    { ...questions[4], optionPoints: { Yes: -1 } }, { ...questions[4], optionPoints: { Yes: 1001 } },
    { ...questions[4], optionPoints: { Yes: 1.5 } }, { ...questions[4], optionPoints: { Fake: 10 } },
    { ...questions[4], optionChances: { Yes: 101 } }, { ...questions[4], optionTeams: { Yes: 23 } },
    { ...questions[4], hint: 'x'.repeat(501) }, { ...questions[4], options: ['A|B', 'C'] },
  ]) await f.admin('/rounds', 'POST', { ...baseRound, questions: [invalid] }, 400);
  const zero = await f.admin('/rounds', 'POST', { ...baseRound, questions: [{ ...questions[4], points: 0, optionPoints: { Yes: 0, No: 10 } }] }, 201);
  assert.equal(zero.questions[0].optionPoints.Yes, 0);
  await f.admin('/rounds', 'POST', { ...baseRound, source: 'f1', questions }, 400);
});
