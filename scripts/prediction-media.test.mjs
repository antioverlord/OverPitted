import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createGameServer } from '../server/app.mjs';

const compiled = await build({ entryPoints: ['src/data/prediction-media.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { communityQuestion } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const image = 'https://example.com/question.png';
const question = { id: 'winner', label: '谁会获胜？', points: 10, options: ['A', 'B'], kind: 'driver', presentation: 'duel', image,
  optionPoints: { A: 0, B: 30 }, optionImages: { A: 'https://example.com/a.webp' }, optionTeams: { A: 'T1', B: 'T2' } };

test('prediction media mapping preserves scoring and legacy fallbacks without inventing answers', () => {
  const mapped = communityQuestion(question);
  assert.equal(mapped.image, image);
  assert.deepEqual(mapped.options.map(o => [o.value, o.points, o.image]), [['A', 0, question.optionImages.A], ['B', 30, undefined]]);
  assert.equal(mapped.options[1].team, 'T2');
  assert.deepEqual(mapped.answer, []);
  const truth = ['B'];
  const answered = communityQuestion(question, truth);
  answered.answer.push('A');
  assert.deepEqual(truth, ['B'], 'rendering cannot modify the received server result');
  const legacy = communityQuestion({ id: 'old', label: '旧题目', points: 5, options: ['Yes', 'No'] });
  assert.equal(legacy.kind, 'choice');
  assert.equal(legacy.presentation, 'choices');
  assert.equal(legacy.image, undefined);
  assert.ok(legacy.options.every(o => o.image === undefined));
});

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-prediction-media-'));
  let now = Date.parse('2026-12-05T10:00:00Z');
  let server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'test-media-admin', clock: () => now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await start();
  const request = async (path, method = 'GET', data, token, status = 200) => {
    const response = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const admin = (path, method, data, status = 200) => request('/admin' + path, method, data, 'test-media-admin', status);
  return { request, admin, start, stop, setTime: value => { now = Date.parse(value); } };
}

test('round, question and option images can change after entry and settlement without changing scoring', async t => {
  const f = await fixture(t);
  const player = await f.request('/register', 'POST', { name: 'MediaPlayer', password: 'media-test-password' });
  const initial = { title: 'Media GP', season: 2026, deadline: '2026-12-05T12:00:00Z', source: 'hunao', image: 'https://example.com/cover.jpg', questions: [question] };
  let round = await f.admin('/rounds', 'POST', initial, 201);
  assert.equal(round.image, initial.image);
  assert.equal(round.questions[0].optionImages.A, question.optionImages.A);
  round = await f.admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
  await f.request(`/rounds/${round.id}/entry`, 'PUT', { revision: round.revision, answers: { winner: 'B' }, boost: 'winner' }, player.token);
  const media = { revision: round.revision, title: 'Updated Media GP', image: 'https://example.com/cover-new.jpg', questions: [{ id: 'winner', image: 'https://example.com/question-new.jpg', optionImages: { B: 'https://example.com/b.jpg' } }] };
  await f.request(`/admin/rounds/${round.id}/images`, 'PUT', media, player.token, 401);
  const stale = round.revision;
  round = await f.admin(`/rounds/${round.id}/images`, 'PUT', media);
  assert.equal(round.title, media.title);
  assert.equal(round.image, media.image);
  assert.deepEqual(round.questions[0].optionImages, media.questions[0].optionImages);
  assert.deepEqual(round.questions[0].optionPoints, question.optionPoints);
  assert.deepEqual(round.questions[0].options, question.options);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...media, revision: stale }, 409);
  const state = await f.request('/state', 'GET', undefined, player.token);
  assert.deepEqual(state.rounds[0].mine.answers, { winner: 'B' });
  assert.equal(state.rounds[0].image, media.image);
  f.setTime(initial.deadline);
  round = await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { winner: 'B' } });
  const before = await f.request('/state', 'GET', undefined, player.token);
  assert.equal(before.points, 60);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...media, title: 'Cannot rename settled', revision: round.revision }, 400);
  round = await f.admin(`/rounds/${round.id}/images`, 'PUT', { revision: round.revision, image: '', questions: [{ id: 'winner', image: '', optionImages: {} }] });
  assert.ok(!round.image);
  assert.ok(!round.questions[0].image);
  assert.ok(!Object.keys(round.questions[0].optionImages ?? {}).length);
  await f.stop(); await f.start();
  const after = await f.request('/state', 'GET', undefined, player.token);
  assert.equal(after.points, before.points);
  assert.deepEqual(after.rounds[0].result, before.rounds[0].result);
  assert.deepEqual(after.rounds[0].mine.answers, before.rounds[0].mine.answers);
  assert.ok(!after.rounds[0].image);
});

test('prediction image updates reject unsupported images, unknown options and scoring fields', async t => {
  const f = await fixture(t);
  const initial = { title: 'Validation GP', season: 2026, deadline: '2026-12-05T12:00:00Z', questions: [question] };
  const round = await f.admin('/rounds', 'POST', initial, 201);
  const endpoint = `/rounds/${round.id}/images`;
  const valid = { revision: round.revision, questions: [{ id: 'winner', image, optionImages: {} }] };
  for (const value of ['javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'http://example.com/a.jpg', '/secret.png']) {
    await f.admin('/rounds', 'POST', { ...initial, image: value }, 400);
    await f.admin(endpoint, 'PUT', { ...valid, image: value }, 400);
    await f.admin(endpoint, 'PUT', { ...valid, questions: [{ id: 'winner', optionImages: { A: value } }] }, 400);
  }
  for (const questions of [[], [{ id: 'missing', image }], [{ id: 'winner', optionImages: { Unknown: image } }], [{ id: 'winner', image }, { id: 'winner', image }], [{ id: 'winner', image, points: 900 }]]) {
    await f.admin(endpoint, 'PUT', { ...valid, questions }, 400);
  }
  const unchanged = (await f.admin('/rounds')).find(r => r.id === round.id);
  assert.equal(unchanged.revision, round.revision);
  assert.deepEqual(unchanged.questions[0].optionPoints, question.optionPoints);
});
