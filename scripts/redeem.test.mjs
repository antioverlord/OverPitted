import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createGameServer } from '../server/app.mjs';

async function fixture(t, { legacy } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-redeem-'));
  if (legacy) writeFileSync(join(dataDir, 'game.json'), JSON.stringify(legacy));
  let now = Date.parse('2026-12-04T02:00:00Z');
  const options = { dataDir, distDir: resolve('dist'), adminKey: 'redeem-test-admin', clock: () => now };
  let server, base;
  const start = async () => {
    server = createGameServer(options);
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}/api`;
  };
  const stop = () => new Promise(done => server.close(done));
  await start();
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  async function request(path, method = 'GET', data, token, status = 200) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const answer = await res.json();
    if (status === null) return { status: res.status, data: answer };
    assert.equal(res.status, status, JSON.stringify(answer));
    return answer;
  }
  return {
    dataDir, request, admin: (path, method = 'GET', data, status = 200) => request('/admin' + path, method, data, options.adminKey, status),
    register: name => request('/register', 'POST', { name, password: 'test-password-123' }),
    restart: async () => { await stop(); await start(); },
    advance: ms => { now += ms; }, now: () => now,
  };
}

test('admin creates secret codes; one code credits each account once, survives restart and never changes ranks', async t => {
  const f = await fixture(t);
  const alice = await f.register('Alice'), bob = await f.register('Bob');
  await f.request('/admin/redeem-codes', 'GET', undefined, alice.token, 401);
  await f.request('/redeem', 'POST', { code: 'EXAMPLE-CODE' }, undefined, 401);
  const code = await f.admin('/redeem-codes', 'POST', { label: 'Launch bonus', amount: 1600, code: 'PADDOCK-2026-BONUS', maxUses: 10 }, 201);
  assert.equal(code.amount, 1600); assert.equal(code.usedCount, 0); assert.equal(code.enabled, true);
  assert.equal(code.code, 'PADDOCK-2026-BONUS'); assert.ok(!Object.hasOwn(code, 'codeHash'));
  // Requests race at the HTTP boundary; synchronous transactional checks permit exactly one commit.
  const outcomes = await Promise.all([
    f.request('/redeem', 'POST', { code: ' paddock 2026 bonus ' }, alice.token, null),
    f.request('/redeem', 'POST', { code: 'PADDOCK-2026-BONUS' }, alice.token, null),
    f.request('/redeem', 'POST', { code: 'paddock2026bonus' }, alice.token, null),
  ]);
  assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 409, 409]);
  const success = outcomes.find(r => r.status === 200).data;
  assert.equal(success.redemptionCoins, 1600);
  assert.equal(success.redemption.amount, 1600);
  assert.equal((await f.request('/redeem', 'POST', { code: code.code }, bob.token)).redemptionCoins, 1600);
  let state = await f.request('/state', 'GET', undefined, alice.token);
  assert.equal(state.redemptionCoins, 1600); assert.equal(state.redemptions.length, 1);
  assert.equal(state.points, 0); assert.deepEqual(state.leaderboard, []);
  assert.equal(state.redemptions[0].codeId, code.id); assert.equal(state.redemptions[0].label, 'Launch bonus');
  assert.ok(!JSON.stringify(state).includes('PADDOCK')); assert.ok(!JSON.stringify(state).includes('codeHash'));
  const anon = await f.request('/state'); assert.equal(anon.redemptionCoins, 0); assert.deepEqual(anon.redemptions, []);
  const codes = await f.admin('/redeem-codes');
  assert.equal(codes[0].usedCount, 2); assert.equal(Object.hasOwn(codes[0], 'code'), false);
  const raw = readFileSync(join(f.dataDir, 'game.json'), 'utf8');
  assert.ok(!raw.includes(code.code)); assert.ok(!raw.includes('PADDOCK2026BONUS')); assert.ok(!raw.includes(alice.token));
  await f.restart();
  state = await f.request('/state', 'GET', undefined, alice.token);
  assert.equal(state.redemptionCoins, 1600); assert.equal(state.redemptions.length, 1);
  await f.request('/redeem', 'POST', { code: code.code }, alice.token, 409);
  assert.equal((await f.admin('/redeem-codes'))[0].usedCount, 2);
});

test('generated codes have fresh crypto entropy, validation is bounded and normalized duplicates are rejected', async t => {
  const f = await fixture(t);
  const a = await f.admin('/redeem-codes', 'POST', { label: 'Generated', amount: 50 }, 201);
  const b = await f.admin('/redeem-codes', 'POST', { label: 'Generated', amount: 50 }, 201);
  assert.match(a.code, /^(?:[A-F0-9]{4}-){5}[A-F0-9]{4}$/);
  assert.notEqual(a.code, b.code);
  for (const body of [null, [], {}, { label: 'x', amount: 0 }, { label: 'x', amount: 1.5 }, { label: 'x', amount: 1000001 },
    { label: 'x', amount: 20, code: null }, { label: 'x', amount: 20, code: 'short' }, { label: 'x', amount: 20, code: '汉字不应通过测试' },
    { label: 'x', amount: 20, code: 'A'.repeat(49) }, { label: 'x', amount: 20, maxUses: 0 }, { label: 'x', amount: 20, maxUses: 1.1 },
    { label: 'x', amount: 20, expiresAt: '2000-01-01' }, { label: 'x', amount: 20, expiresAt: 'nonsense' }, { label: 'x', amount: 20, enabled: false }]) {
    await f.admin('/redeem-codes', 'POST', body, 400);
  }
  await f.admin('/redeem-codes', 'POST', { label: 'Dupe', amount: 20, code: a.code.replaceAll('-', '').toLowerCase() }, 409);
  assert.equal((await f.admin('/redeem-codes')).length, 2);
});

test('expiry, disable revisions, overall use cap and authenticated users are enforced at claim time', async t => {
  const f = await fixture(t), alice = await f.register('Alice'), bob = await f.register('Bob');
  let code = await f.admin('/redeem-codes', 'POST', { label: 'Limited', amount: 200, maxUses: 1, expiresAt: new Date(f.now() + 60000).toISOString() }, 201);
  const plaintext = code.code;
  code = await f.admin(`/redeem-codes/${code.id}`, 'PUT', { revision: code.revision, enabled: false });
  await f.request('/redeem', 'POST', { code: plaintext }, alice.token, 400);
  await f.admin(`/redeem-codes/${code.id}`, 'PUT', { revision: 1, enabled: true }, 409);
  code = await f.admin(`/redeem-codes/${code.id}`, 'PUT', { revision: code.revision, enabled: true });
  const claimed = await Promise.all([
    f.request('/redeem', 'POST', { code: plaintext }, alice.token, null),
    f.request('/redeem', 'POST', { code: plaintext }, bob.token, null),
  ]);
  assert.deepEqual(claimed.map(r => r.status).sort(), [200, 409]);
  assert.equal(claimed.find(r => r.status === 200).data.redemptionCoins, 200);
  const balances = await Promise.all([alice, bob].map(u => f.request('/state', 'GET', undefined, u.token)));
  assert.deepEqual(balances.map(s => s.redemptionCoins).sort((a,b) => a-b), [0, 200]);
  assert.equal((await f.admin('/redeem-codes'))[0].usedCount, 1);
  const expires = await f.admin('/redeem-codes', 'POST', { label: 'Expires', amount: 100, expiresAt: new Date(f.now() + 1000).toISOString() }, 201);
  f.advance(1000);
  await f.request('/redeem', 'POST', { code: expires.code }, bob.token, 410);
  await f.request('/redeem', 'POST', { code: 'NOT-A-REAL-CODE' }, bob.token, 400);
  const users = await f.admin('/users');
  await f.admin(`/users/${bob.user.id}`, 'PUT', { revision: users.find(u => u.id === bob.user.id).revision, disabled: true });
  await f.request('/redeem', 'POST', { code: plaintext }, bob.token, 401);
  assert.equal((await f.admin('/redeem-codes')).find(c => c.id === expires.id).usedCount, 0);
});

test('a disk write failure cannot credit, mark claimed or consume the overall use cap', async t => {
  const errors = [];
  t.mock.method(console, 'error', error => errors.push(String(error)));
  const f = await fixture(t), alice = await f.register('Alice');
  const code = await f.admin('/redeem-codes', 'POST', { label: 'Atomic', amount: 480, maxUses: 1 }, 201);
  const before = readFileSync(join(f.dataDir, 'game.json'), 'utf8');
  mkdirSync(join(f.dataDir, 'game.json.tmp'));
  await f.request('/redeem', 'POST', { code: code.code }, alice.token, 500);
  assert.equal(readFileSync(join(f.dataDir, 'game.json'), 'utf8'), before);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).redemptionCoins, 0);
  assert.equal((await f.admin('/redeem-codes'))[0].usedCount, 0);
  assert.equal(errors.length, 1); assert.ok(!errors[0].includes(code.code));
  rmSync(join(f.dataDir, 'game.json.tmp'), { recursive: true });
  assert.equal((await f.request('/redeem', 'POST', { code: code.code }, alice.token)).redemptionCoins, 480);
  await f.restart();
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).redemptionCoins, 480);
});

test('redemption throttles guessing per account and credits remain private after account changes', async t => {
  const f = await fixture(t), alice = await f.register('Alice');
  for (let i = 0; i < 10; i++) await f.request('/redeem', 'POST', { code: 'NONEXISTENT-CODE' }, alice.token, 400);
  await f.request('/redeem', 'POST', { code: 'NONEXISTENT-CODE' }, alice.token, 429);
  f.advance(60001);
  const code = await f.admin('/redeem-codes', 'POST', { label: 'Recovery', amount: 160 }, 201);
  await f.request('/redeem', 'POST', { code: code.code }, alice.token);
  const user = (await f.admin('/users'))[0];
  await f.admin(`/users/${alice.user.id}`, 'PUT', { revision: user.revision, name: 'Renamed' });
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).redemptionCoins, 160);
  await f.request('/logout', 'POST', undefined, alice.token);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).redemptionCoins, 0);
});

test('legacy databases add redemption ledgers without changing existing users, rounds or entries', async t => {
  const legacy = { version: 1, users: [], sessions: [], rounds: [{ id: 'existing', season: 2026, published: false, revision: 1, title: 'Old round', questions: [] }], entries: [] };
  const f = await fixture(t, { legacy });
  assert.deepEqual((await f.request('/state')).redemptions, []);
  await f.admin('/redeem-codes', 'POST', { label: 'New ledger', amount: 20 }, 201);
  const data = JSON.parse(readFileSync(join(f.dataDir, 'game.json'), 'utf8'));
  assert.deepEqual(data.rounds, legacy.rounds); assert.deepEqual(data.entries, legacy.entries); assert.deepEqual(data.users, legacy.users);
  assert.equal(data.redeemCodes.length, 1); assert.deepEqual(data.redemptions, []);
});
