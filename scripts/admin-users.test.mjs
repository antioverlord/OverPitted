import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createGameServer } from '../server/app.mjs';

async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-admin-users-'));
  let now = Date.parse('2026-12-03T10:00:00Z'), server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'test-admin', clock: () => now });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await start();
  const request = async (path, method = 'GET', data, token, status = 200) => {
    const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await res.json();
    assert.equal(res.status, status, JSON.stringify(result));
    return result;
  };
  const admin = (path, method, data, status) => request('/admin' + path, method, data, 'test-admin', status);
  const register = (name, password = 'password-123') => request('/register', 'POST', { name, password });
  const publish = async (extra = {}) => {
    const draft = { title: 'Test race', season: 2026, deadline: '2026-12-03T12:00:00Z', questions: [{ id: 'winner', label: 'Winner?', points: 10, options: ['A', 'B'] }], ...extra };
    let r = await admin('/rounds', 'POST', draft, 201);
    r = await admin(`/rounds/${r.id}/publish`, 'POST', { revision: r.revision });
    return r;
  };
  const database = () => JSON.parse(readFileSync(join(dataDir, 'game.json'), 'utf8'));
  return { dataDir, start, stop, request, admin, register, publish, database,
    clock: time => { now = Date.parse(time); }, base: () => base };
}

test('admin user management requires a key, validates revisions and exposes only public account metadata', async t => {
  const f = await fixture(t);
  const alice = await f.register('Alice'), bob = await f.register('Bob');
  for (const token of [undefined, alice.token]) {
    await f.request('/admin/users', 'GET', undefined, token, 401);
    await f.request(`/admin/users/${bob.user.id}`, 'PUT', { revision: 1, name: 'Changed' }, token, 401);
    await f.request(`/admin/users/${bob.user.id}/password`, 'POST', { revision: 1, password: 'new-password' }, token, 401);
    await f.request(`/admin/users/${bob.user.id}`, 'DELETE', { revision: 1, confirmName: 'Bob' }, token, 401);
  }
  let users = await f.admin('/users');
  const summary = users.find(u => u.id === alice.user.id);
  assert.deepEqual(Object.keys(summary).sort(), ['activeSessions', 'created', 'disabled', 'economy', 'entries', 'id', 'lastLogin', 'name', 'points', 'revision'].sort());
  assert.equal(summary.revision, 1); assert.equal(summary.activeSessions, 1); assert.equal(summary.points, 0);
  assert.equal(summary.created, summary.lastLogin); assert.equal(summary.disabled, false);
  assert.ok(!JSON.stringify(users).includes(alice.token));
  const route = `/users/${alice.user.id}`;
  for (const payload of [{ revision: 1 }, { revision: 1, name: 'A' }, { revision: 1, disabled: 'true' }, { revision: 1, points: 9999 }, { revision: 1, name: 'Alice', admin: true }]) await f.admin(route, 'PUT', payload, 400);
  await f.admin(route, 'PUT', { revision: 1, name: 'bOB' }, 409);
  await f.admin(route, 'PUT', { name: 'Alice2' }, 409);
  await f.admin(route + '/password', 'POST', { revision: 1, password: 'short' }, 400);
  await f.admin(route, 'DELETE', { revision: 1, confirmName: 'alice' }, 400);
  assert.equal((await f.admin('/users')).find(u => u.id === alice.user.id).revision, 1);

  const r = await f.publish();
  await f.request(`/rounds/${r.id}/entry`, 'PUT', { revision: r.revision, answers: { winner: 'A' } }, alice.token);
  const renamed = await f.admin(route, 'PUT', { revision: 1, name: ' Alice New ' });
  assert.equal(renamed.name, 'Alice New'); assert.equal(renamed.revision, 2);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).user.name, 'Alice New');
  assert.equal((await f.request('/state')).leaderboard[0].name, 'Alice New');
  await f.admin(route, 'PUT', { revision: 1, name: 'Stale' }, 409);
  await f.admin(route, 'DELETE', { revision: 1, confirmName: 'Alice New' }, 409);
  f.clock('2026-12-03T10:01:00Z');
  await f.request('/login', 'POST', { name: 'alice new', password: 'password-123' });
  users = await f.admin('/users');
  assert.equal(users.find(u => u.id === alice.user.id).activeSessions, 2);
  assert.equal(users.find(u => u.id === alice.user.id).revision, 2, 'logins do not conflict with account edits');
  assert.ok(users.find(u => u.id === alice.user.id).lastLogin > summary.lastLogin);
  const preflight = await fetch(f.base() + '/api/admin/users/' + alice.user.id, { method: 'OPTIONS', headers: { Origin: 'ovp://app' } });
  assert.equal(preflight.status, 204); assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
});

test('ban preserves rewards but removes ranking and sessions; password reset revokes all logins', async t => {
  const f = await fixture(t);
  const alice = await f.register('Alice'), bob = await f.register('Bob');
  const secondSession = await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' });
  let r = await f.publish();
  let official = await f.publish({ title: 'Official test', source: 'official' });
  for (const token of [alice.token, bob.token]) await f.request(`/rounds/${r.id}/entry`, 'PUT', { revision: r.revision, answers: { winner: 'A' } }, token);
  await f.request(`/rounds/${official.id}/entry`, 'PUT', { revision: official.revision, answers: { winner: 'A' } }, alice.token);
  f.clock('2026-12-03T12:00:00Z');
  r = await f.admin(`/rounds/${r.id}/settle`, 'POST', { revision: r.revision, answers: { winner: 'A' } });
  await f.admin(`/rounds/${official.id}/settle`, 'POST', { revision: official.revision, answers: { winner: 'A' } });
  const route = `/users/${alice.user.id}`;
  let summary = (await f.admin('/users')).find(u => u.id === alice.user.id);
  assert.equal(summary.points, 10, 'only earned Hunao points, without initial 500 or official rewards');
  assert.equal(summary.entries, 2);
  summary = await f.admin(route, 'PUT', { revision: summary.revision, disabled: true });
  assert.equal(summary.disabled, true); assert.equal(summary.activeSessions, 0); assert.equal(summary.points, 10);
  for (const token of [alice.token, secondSession.token]) assert.equal((await f.request('/state', 'GET', undefined, token)).user, null);
  await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' }, undefined, 403);
  assert.deepEqual((await f.request('/state')).leaderboard.map(u => u.name), ['Bob']);
  assert.equal(f.database().entries.filter(e => e.userId === alice.user.id).length, 2);
  await f.stop(); await f.start();
  await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' }, undefined, 403);
  summary = await f.admin(route, 'PUT', { revision: summary.revision, disabled: false });
  assert.equal((await f.request('/state')).leaderboard.length, 2);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).user, null, 'unban cannot restore revoked sessions');
  const login = await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' });
  const saltBefore = f.database().users.find(u => u.id === alice.user.id).salt;
  summary = await f.admin(route + '/password', 'POST', { revision: summary.revision, password: 'changed-password-456' });
  assert.equal(summary.activeSessions, 0); assert.equal(summary.points, 10);
  assert.equal((await f.request('/state', 'GET', undefined, login.token)).user, null);
  await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' }, undefined, 401);
  const fresh = await f.request('/login', 'POST', { name: 'Alice', password: 'changed-password-456' });
  assert.equal(fresh.user.id, alice.user.id);
  const serialized = JSON.stringify(f.database());
  assert.ok(!serialized.includes('changed-password-456')); assert.ok(!serialized.includes(fresh.token));
  assert.notEqual(f.database().users.find(u => u.id === alice.user.id).salt, saltBefore);
  assert.equal((await f.request('/state', 'GET', undefined, bob.token)).user.id, bob.user.id);
});

test('deletion is scoped and permanent in active data; legacy rounds remain locked after their last answer is deleted', async t => {
  const f = await fixture(t);
  const alice = await f.register('Alice'), bob = await f.register('Bob');
  const solo = await f.publish(), shared = await f.publish({ title: 'Shared' });
  for (const r of [solo, shared]) await f.request(`/rounds/${r.id}/entry`, 'PUT', { revision: r.revision, answers: { winner: 'A' } }, alice.token);
  await f.request(`/rounds/${shared.id}/entry`, 'PUT', { revision: shared.revision, answers: { winner: 'B' } }, bob.token);
  await f.stop();
  const legacy = f.database();
  for (const u of legacy.users) { delete u.revision; delete u.disabled; delete u.lastLoginAt; }
  for (const r of legacy.rounds) delete r.hasEntries;
  writeFileSync(join(f.dataDir, 'game.json'), JSON.stringify(legacy));
  await f.start();
  const users = await f.admin('/users');
  assert.equal(users.find(u => u.id === alice.user.id).revision, 1);
  assert.equal(users.find(u => u.id === alice.user.id).lastLogin, null);
  assert.equal(users.find(u => u.id === alice.user.id).disabled, false);
  const deleted = await f.admin(`/users/${alice.user.id}`, 'DELETE', { revision: 1, confirmName: 'Alice' });
  assert.deepEqual(deleted, { ok: true, deleted: alice.user, removedEntries: 2 });
  assert.equal((await f.admin('/users')).length, 1);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).user, null);
  await f.request('/login', 'POST', { name: 'Alice', password: 'password-123' }, undefined, 401);
  await f.request(`/rounds/${solo.id}/entry`, 'PUT', { revision: solo.revision, answers: { winner: 'A' } }, alice.token, 401);
  const db = f.database();
  assert.ok(db.users.every(u => u.id !== alice.user.id));
  assert.ok(db.sessions.every(s => s.userId !== alice.user.id));
  assert.ok(db.entries.every(e => e.userId !== alice.user.id));
  assert.equal(db.rounds.length, 2); assert.equal(db.entries.length, 1);
  const rounds = await f.admin('/rounds');
  assert.equal(rounds.find(r => r.id === solo.id).participants, 0);
  assert.equal(rounds.find(r => r.id === solo.id).hasEntries, true);
  await f.admin(`/rounds/${solo.id}`, 'PUT', { ...solo, revision: solo.revision, questions: [{ ...solo.questions[0], points: 999 }] }, 409);
  await f.admin(`/rounds/${solo.id}`, 'PUT', { ...solo, revision: solo.revision, title: 'Retitled but locked' });
  await f.stop(); await f.start();
  assert.equal((await f.admin('/rounds')).find(r => r.id === solo.id).hasEntries, true);
  assert.equal((await f.request('/state', 'GET', undefined, bob.token)).user.id, bob.user.id);
  assert.deepEqual((await f.request('/state')).leaderboard.map(u => u.name), ['Bob']);
  await f.admin(`/users/${alice.user.id}`, 'DELETE', { revision: 1, confirmName: 'Alice' }, 404);
  const reused = await f.register('Alice');
  assert.notEqual(reused.user.id, alice.user.id);
  assert.equal((await f.request('/state', 'GET', undefined, reused.token)).points, 0);
});
