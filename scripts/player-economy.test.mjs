import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPlayerEconomy, MAX_COINS } from '../server/lib/player-economy.mjs';
import { parseGacha, RARITIES, RECYCLE_COINS } from '../server/lib/gacha-rules.mjs';

const cards = RARITIES.map(tier => ({ id: tier.id, rarity: tier.id, name: tier.label }));
const status = expected => error => { assert.equal(error.status, expected, error.message); return true; };

function fixture(t, initialRewards = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-player-economy-'));
  const file = join(directory, 'game.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let db = { users: [{ id: 'alice' }, { id: 'bob' }], playerEconomies: [], rewards: initialRewards };
  let failSave = false, writes = 0, now = 1_800_000_000_000, pool = cards;
  let economy;
  const commit = mutate => {
    const next = structuredClone(db);
    const result = mutate(next);
    economy?.syncRewards(next);
    if (failSave) throw new Error('disk unavailable');
    writeFileSync(file + '.tmp', JSON.stringify(next));
    renameSync(file + '.tmp', file);
    db = next; writes++;
    return result;
  };
  const create = () => createPlayerEconomy({ getDb: () => db, commit, clock: () => now, cards: () => pool, rewards: (draft, id) => draft.rewards[id] ?? 0 });
  economy = create();
  return {
    get economy() { return economy; }, get db() { return db; }, get writes() { return writes; },
    commit, setFailSave: value => { failSave = value; }, setPool: value => { pool = value; },
    reward(id, total) { commit(draft => { draft.rewards[id] = total; }); },
    restart() { db = JSON.parse(readFileSync(file, 'utf8')); economy = create(); },
    advance() { now += 1000; },
    draw(id = 'alice', count = 1, requestId = 'draw-request-1') { return economy.draw(id, { revision: economy.state(id).revision, count, requestId }); },
    adjust(mode, amount, requestId = 'adjust-request-1', id = 'alice') { return economy.adjust(id, { revision: economy.state(id).revision, mode, amount, reason: 'test adjustment', requestId }); },
  };
}

test('legacy accounts start with 10000 plus rewards; reads are isolated and do not write', t => {
  const f = fixture(t, { alice: 320 });
  const alice = f.economy.state('alice'), bob = f.economy.state('bob');
  assert.equal(alice.coins, 10320); assert.equal(bob.coins, 10000);
  assert.equal(alice.revision, 0); assert.equal(alice.gacha.totalDraws, 0);
  assert.deepEqual(Object.keys(alice).sort(), ['coins', 'gacha', 'revision']);
  alice.gacha.collection.fake = { count: 1 };
  assert.deepEqual(f.economy.state('alice').gacha.collection, {});
  assert.equal(f.writes, 0);
  assert.throws(() => f.economy.state('missing'), status(404));
});

test('administrator can add, subtract and set exact spendable balances without changing rewards', t => {
  const f = fixture(t, { alice: 200 });
  assert.equal(f.adjust('add', 300, 'adjust-add').coins, 10500);
  assert.equal(f.adjust('subtract', 100, 'adjust-subtract').coins, 10400);
  assert.equal(f.adjust('set', 0, 'adjust-zero').coins, 0);
  assert.throws(() => f.adjust('subtract', 1, 'adjust-negative'), status(400));
  assert.equal(f.economy.state('alice').coins, 0);
  assert.equal(f.db.rewards.alice, 200); assert.equal(f.economy.state('bob').coins, 10000);
  assert.equal(f.db.playerEconomies[0].adjustments.length, 3);
  assert.equal(f.db.playerEconomies[0].adjustments[2].before, 10400);
  f.restart();
  assert.equal(f.economy.state('alice').coins, 0);
  assert.equal(f.economy.state('alice').revision, 3);
});

test('gross reward changes advance the same revision and apply once after admin set', t => {
  const f = fixture(t, { alice: 200 });
  f.adjust('set', 50);
  const before = f.economy.state('alice');
  f.reward('alice', 240);
  assert.equal(f.economy.state('alice').coins, 90);
  assert.equal(f.economy.state('alice').revision, before.revision + 1);
  assert.throws(() => f.economy.draw('alice', { revision: before.revision, count: 1, requestId: 'stale-reward-draw' }), status(409));
  f.reward('alice', 0);
  assert.equal(f.economy.state('alice').coins, 0);
  assert.equal(f.economy.state('alice').revision, before.revision + 2);
  f.reward('alice', 100);
  assert.equal(f.economy.state('alice').coins, 100);
  f.restart();
  assert.equal(f.economy.state('alice').coins, 100);
  assert.equal(f.economy.state('alice').revision, before.revision + 3);
  assert.equal(f.economy.state('bob').revision, 0);
});

test('draw atomically spends fixed cost, retains shared odds/refunds and compatible collection', t => {
  const f = fixture(t);
  const result = f.draw('alice', 10);
  const refund = result.cards.reduce((sum, drawn) => sum + drawn.recycledCoins, 0);
  assert.equal(result.cards.length, 10);
  assert.equal(result.economy.coins, 10000 - 300 + refund);
  assert.equal(result.economy.gacha.totalDraws, 10);
  assert.equal(result.economy.gacha.localSpent, 300);
  assert.equal(result.economy.gacha.history[0].cost, 300);
  assert.equal(result.economy.gacha.history[0].economy, 'fixed-v2');
  assert.equal(result.economy.gacha.recycledCoins, refund);
  for (const drawn of result.cards) {
    assert.ok(cards.some(card => card.id === drawn.cardId));
    assert.equal(drawn.recycledCoins, drawn.isNew ? 0 : RECYCLE_COINS[drawn.cardId]);
  }
  assert.doesNotThrow(() => parseGacha(JSON.stringify(result.economy.gacha), cards));
  assert.equal(f.economy.state('bob').gacha.totalDraws, 0);
  f.restart();
  assert.deepEqual(f.economy.state('alice'), result.economy);
});

test('setting a balance below old refunds still permits only the exact new balance', t => {
  const f = fixture(t);
  f.draw('alice', 10, 'initial-ten-draw');
  f.adjust('set', 30);
  const result = f.draw('alice', 1, 'draw-after-set');
  assert.equal(result.economy.coins, result.cards[0].recycledCoins);
  assert.doesNotThrow(() => parseGacha(JSON.stringify(result.economy.gacha), cards));
  f.adjust('set', 29, 'adjust-too-low');
  const before = f.economy.state('alice');
  assert.throws(() => f.draw('alice', 1, 'insufficient-draw'), status(409));
  assert.deepEqual(f.economy.state('alice'), before);
});

test('draw retries return the same cards with latest state and cannot spend twice', t => {
  const f = fixture(t);
  const request = { revision: 0, count: 10, requestId: 'draw-idempotent' };
  const first = f.economy.draw('alice', request);
  const writes = f.writes;
  assert.deepEqual(f.economy.draw('alice', request), first); assert.equal(f.writes, writes);
  f.adjust('add', 100);
  const latest = f.economy.state('alice');
  const retry = f.economy.draw('alice', request);
  assert.deepEqual(retry.cards, first.cards); assert.deepEqual(retry.economy, latest);
  assert.throws(() => f.economy.draw('alice', { ...request, count: 1 }), status(409));
  f.restart();
  assert.deepEqual(f.economy.draw('alice', request), retry);
  assert.throws(() => f.economy.draw('alice', { ...request, requestId: 'another-stale-draw' }), status(409));
});

test('a ten-card pack requires 300 upfront and rejects 299 without changing the wallet', t => {
  const f = fixture(t);
  f.adjust('set', 299, 'fund-short-pack');
  const before = f.economy.state('alice'), writesBefore = f.writes;
  assert.throws(() => f.draw('alice', 10, 'pack-too-poor'), status(409));
  assert.deepEqual(f.economy.state('alice'), before); assert.equal(f.writes, writesBefore);
  f.adjust('set', 300, 'fund-exact-pack');
  const result = f.draw('alice', 10, 'exact-pack-purchase');
  assert.equal(result.cards.length, 10); assert.equal(result.economy.gacha.localSpent, 300);
  assert.equal(result.economy.coins, result.cards.reduce((sum, card) => sum + card.recycledCoins, 0));
});

test('a 100-card box is an atomic 3000 purchase and idempotent across save failure and restart', t => {
  const f = fixture(t);
  f.adjust('set', 2999, 'fund-short-box');
  assert.throws(() => f.draw('alice', 100, 'box-too-poor'), status(409));
  assert.equal(f.writes, 1); assert.equal(f.economy.state('alice').coins, 2999);
  assert.equal(f.economy.state('alice').gacha.totalDraws, 0);
  f.adjust('set', 3000, 'fund-whole-box');
  const before = f.economy.state('alice'), writesBefore = f.writes;
  const request = { revision: before.revision, count: 100, requestId: 'whole-box-purchase' };
  f.setFailSave(true);
  assert.throws(() => f.economy.draw('alice', request), /disk unavailable/);
  assert.deepEqual(f.economy.state('alice'), before); assert.equal(f.writes, writesBefore);
  f.setFailSave(false);
  const result = f.economy.draw('alice', request);
  const refund = result.cards.reduce((sum, card) => sum + card.recycledCoins, 0);
  assert.equal(result.cards.length, 100); assert.equal(new Set(result.cards.map(card => card.key)).size, 100);
  assert.equal(result.economy.coins, refund); assert.equal(result.economy.gacha.localSpent, 3000);
  assert.equal(result.economy.gacha.history[0].cost, 3000);
  assert.equal(result.economy.gacha.history[0].economy, 'fixed-v2');
  assert.equal(result.economy.gacha.totalDraws, 100); assert.equal(result.economy.gacha.history.length, 1);
  assert.equal(result.economy.revision, before.revision + 1); assert.equal(f.writes, writesBefore + 1);
  assert.deepEqual(f.economy.draw('alice', request), result); assert.equal(f.writes, writesBefore + 1);
  assert.throws(() => f.economy.draw('alice', { ...request, count: 10 }), status(409));
  assert.doesNotThrow(() => parseGacha(JSON.stringify(result.economy.gacha)));
  f.restart(); assert.deepEqual(f.economy.draw('alice', request), result);
});

test('adjustment retries are idempotent, request IDs cannot switch operation or amount', t => {
  const f = fixture(t);
  const request = { revision: 0, mode: 'add', amount: 500, reason: 'award', requestId: 'admin-request-one' };
  const result = f.economy.adjust('alice', request);
  assert.deepEqual(f.economy.adjust('alice', request), result); assert.equal(f.writes, 1);
  assert.throws(() => f.economy.adjust('alice', { ...request, amount: 800 }), status(409));
  assert.throws(() => f.economy.draw('alice', { revision: 0, count: 1, requestId: request.requestId }), status(409));
  assert.equal(f.db.playerEconomies[0].adjustments.length, 1);
});

test('untrusted payloads, unsafe balances and unavailable rarity pools are rejected without mutation', t => {
  const f = fixture(t);
  const base = { revision: 0, count: 1, requestId: 'valid-request-id' };
  for (const input of [null, [], {}, { ...base, count: 2 }, { ...base, count: '1' }, { ...base, revision: 0.5 },
    { ...base, requestId: '__proto__' }, { ...base, requestId: 'a'.repeat(101) }, { ...base, coins: 100000 }]) {
    assert.throws(() => f.economy.draw('alice', input), status(400));
  }
  const admin = { revision: 0, mode: 'set', amount: 10, reason: 'test', requestId: 'valid-admin-id' };
  for (const input of [{ ...admin, amount: -1 }, { ...admin, amount: 1.5 }, { ...admin, amount: MAX_COINS + 1 },
    { ...admin, reason: '' }, { ...admin, mode: 'multiply' }, { ...admin, extra: true }]) assert.throws(() => f.economy.adjust('alice', input), status(400));
  f.setPool(cards.filter(card => card.rarity !== 'legendary'));
  assert.throws(() => f.economy.draw('alice', base), status(409));
  assert.equal(f.writes, 0); assert.equal(f.economy.state('alice').coins, 10000);
  f.adjust('set', MAX_COINS);
  assert.throws(() => f.adjust('add', 1, 'over-limit-adjust'), status(400));
});

test('failed disk save does not debit, advance revisions or consume an idempotency key', t => {
  const f = fixture(t);
  const before = f.economy.state('alice');
  f.setFailSave(true);
  assert.throws(() => f.draw(), /disk unavailable/);
  assert.deepEqual(f.economy.state('alice'), before);
  assert.throws(() => f.adjust('set', 99), /disk unavailable/);
  assert.deepEqual(f.economy.state('alice'), before);
  f.setFailSave(false);
  assert.equal(f.draw().economy.gacha.totalDraws, 1);
  assert.equal(f.writes, 1);
});

test('bounded receipts and audit logs do not let evicted stale operations replay', t => {
  const f = fixture(t);
  const first = { revision: 0, mode: 'add', amount: 1, reason: 'audit', requestId: 'request-00000' };
  f.economy.adjust('alice', first);
  for (let index = 1; index <= 101; index++) f.adjust('add', 1, `request-${String(index).padStart(5, '0')}`);
  const record = f.db.playerEconomies[0];
  assert.equal(record.receipts.length, 100); assert.equal(record.adjustments.length, 100);
  assert.throws(() => f.economy.adjust('alice', first), status(409));
  assert.equal(f.economy.state('alice').coins, 10102);
});

async function httpFixture(t, initialCatalog) {
  const { createGameServer } = await import('../server/app.mjs');
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-economy-http-'));
  const adminKey = 'local-economy-test-key';
  if (initialCatalog) writeFileSync(join(dataDir, 'game.json'), JSON.stringify({ version: 1, users: [], sessions: [], rounds: [], entries: [], cardCatalog: { revision: 1, cards: initialCatalog } }));
  let now = Date.parse('2026-12-05T00:00:00Z'), server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey, clock: () => now });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}/api`;
  };
  const stop = () => new Promise(done => server.close(done));
  await start();
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  async function request(path, method = 'GET', data, token, expected = 200) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json();
    if (expected === null) return { status: response.status, data: result };
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  return { request, now: () => now, advance: amount => { now += amount; },
    asset: path => fetch(base.slice(0, -4) + path),
    admin: (path, method = 'GET', data, expected = 200) => request('/admin' + path, method, data, adminKey, expected),
    register: name => request('/register', 'POST', { name, password: 'test-password-123' }),
    restart: async () => { await stop(); await start(); },
  };
}

test('HTTP economy guards identity and administrator access, serializes racing draws, persists exact balances', async t => {
  const f = await httpFixture(t), alice = await f.register('Alice'), bob = await f.register('Bob');
  await f.request('/economy', 'GET', undefined, undefined, 401);
  await f.request('/gacha/draw', 'POST', { revision: 0, count: 1, requestId: 'anonymous-draw' }, undefined, 401);
  await f.request(`/admin/users/${alice.user.id}/pitcoins`, 'POST', { revision: 0, mode: 'set', amount: 5, reason: 'test', requestId: 'non-admin-adjust' }, bob.token, 401);
  const request = { revision: 0, count: 10, requestId: 'concurrent-draw-id' };
  const results = await Promise.all([
    f.request('/gacha/draw', 'POST', request, alice.token),
    f.request('/gacha/draw', 'POST', request, alice.token),
    f.request('/gacha/draw', 'POST', { ...request, requestId: 'competing-draw-id' }, alice.token, null),
  ]);
  assert.deepEqual(results[0], results[1]); assert.equal(results[2].status, 409);
  const economy = results[0].economy;
  assert.equal(economy.gacha.totalDraws, 10);
  assert.equal(economy.coins, 9700 + results[0].cards.reduce((sum, card) => sum + card.recycledCoins, 0));
  const adjusted = await f.admin(`/users/${alice.user.id}/pitcoins`, 'POST', { revision: economy.revision, mode: 'set', amount: 77, reason: 'correct balance', requestId: 'admin-set-exact' });
  assert.equal(adjusted.coins, 77);
  const rows = await f.admin('/users');
  assert.equal(rows.find(row => row.id === alice.user.id).economy.coins, 77);
  assert.equal((await f.request('/economy', 'GET', undefined, bob.token)).coins, 10000);
  assert.equal((await f.request('/state', 'GET', undefined, alice.token)).economy.coins, 77);
  await f.restart();
  assert.deepEqual(await f.request('/economy', 'GET', undefined, alice.token), adjusted);
  const currentUser = (await f.admin('/users')).find(row => row.id === alice.user.id);
  await f.admin(`/users/${alice.user.id}`, 'PUT', { revision: currentUser.revision, disabled: true });
  await f.request('/gacha/draw', 'POST', { revision: adjusted.revision, count: 1, requestId: 'disabled-player-draw' }, alice.token, 401);
});

test('HTTP accepts a 100-card box, serializes duplicate purchase requests and keeps it after restart', async t => {
  const f = await httpFixture(t), alice = await f.register('Box buyer');
  const funded = await f.admin(`/users/${alice.user.id}/pitcoins`, 'POST', { revision: 0, mode: 'set', amount: 20000, reason: 'box test', requestId: 'fund-http-box' });
  const request = { revision: funded.revision, count: 100, requestId: 'http-box-purchase' };
  const [first, repeated] = await Promise.all([
    f.request('/gacha/draw', 'POST', request, alice.token),
    f.request('/gacha/draw', 'POST', request, alice.token),
  ]);
  assert.deepEqual(first, repeated); assert.equal(first.cards.length, 100);
  assert.equal(first.economy.gacha.totalDraws, 100); assert.equal(first.economy.gacha.history.length, 1);
  assert.equal(first.economy.gacha.history[0].cost, 3000);
  assert.equal(first.economy.coins, 17000 + first.cards.reduce((sum, card) => sum + card.recycledCoins, 0));
  await f.restart();
  assert.deepEqual(await f.request('/gacha/draw', 'POST', request, alice.token), first);
});

test('HTTP redemption and prediction settlement reconcile wallet revision, without changing leaderboard for adjustments', async t => {
  const f = await httpFixture(t), alice = await f.register('Alice');
  await f.admin(`/users/${alice.user.id}/pitcoins`, 'POST', { revision: 0, mode: 'set', amount: 0, reason: 'test reset', requestId: 'admin-reset-wallet' });
  const code = await f.admin('/redeem-codes', 'POST', { label: 'reward', amount: 160, code: 'ECONOMY-REWARD-CODE' }, 201);
  const redeemed = await f.request('/redeem', 'POST', { code: code.code }, alice.token);
  assert.equal(redeemed.economy.coins, 160); assert.equal(redeemed.economy.revision, 2);
  let round = await f.admin('/rounds', 'POST', { title: 'Economy prediction', season: 2026, source: 'hunao', deadline: new Date(f.now() + 60_000).toISOString(),
    questions: [{ id: 'q1', label: 'Winner?', points: 10, options: ['A', 'B'] }] }, 201);
  round = await f.admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
  await f.request(`/rounds/${round.id}/entry`, 'PUT', { revision: round.revision, answers: { q1: 'A' } }, alice.token);
  f.advance(60_001);
  await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { q1: 'A' } });
  const state = await f.request('/state?season=2026', 'GET', undefined, alice.token);
  assert.equal(state.points, 10); assert.equal(state.economy.coins, 170); assert.equal(state.economy.revision, 3);
  await f.admin(`/users/${alice.user.id}/pitcoins`, 'POST', { revision: 3, mode: 'add', amount: 500, reason: 'admin award', requestId: 'admin-award-separate' });
  const after = await f.request('/state?season=2026', 'GET', undefined, alice.token);
  assert.equal(after.economy.coins, 670); assert.equal(after.points, 10); assert.equal(after.leaderboard[0].points, 10);
  await f.restart();
  assert.equal((await f.request('/state?season=2026', 'GET', undefined, alice.token)).economy.coins, 670);
});

test('HTTP card catalog requires admin, validates image URLs, checks revisions and persists custom cards', async t => {
  const f = await httpFixture(t), alice = await f.register('Alice');
  const catalog = await f.request('/cards');
  const builtin = JSON.parse(readFileSync(new URL('../src/data/topps-cards.json', import.meta.url), 'utf8'));
  assert.deepEqual(catalog.cards.map(card => card.id), builtin.map(card => card.id));
  assert.ok(catalog.cards.every(card => card.enabled === (card.imageStatus !== 'missing' && !!card.image)));
  const candidate = { revision: catalog.revision, name: 'Test launch card', driver: 'Test Driver', team: 'Test Team', series: 'Launch', number: 'X-1',
    rarity: 'rare', image: 'https://example.com/card.png', orientation: 'portrait', enabled: true, sourceUrl: '' };
  await f.request('/admin/cards', 'POST', candidate, alice.token, 401);
  for (const image of ['javascript:alert(1)', 'data:image/png;base64,abcd', 'http://example.com/card.png', 'https://name:secret@example.com/card.png', '/media/../../secret.png']) {
    await f.admin('/cards', 'POST', { ...candidate, image }, 400);
  }
  const created = await f.admin('/cards', 'POST', candidate, 201);
  assert.match(created.card.id, /^custom-/); assert.equal(created.revision, catalog.revision + 1);
  await f.admin(`/cards/${created.card.id}`, 'PUT', { ...candidate, enabled: false }, 409);
  await f.admin(`/cards/${created.card.id}`, 'PUT', { ...candidate, revision: created.revision, rarity: 'legendary' }, 400);
  const disabled = await f.admin(`/cards/${created.card.id}`, 'PUT', { ...candidate, revision: created.revision, enabled: false });
  assert.equal(disabled.card.enabled, false);
  const published = await f.request('/cards');
  assert.equal(published.cards.find(card => card.id === created.card.id).enabled, false);
  await f.restart();
  assert.deepEqual(await f.request('/cards'), published);
  assert.equal((await f.request('/state')).economy, null);
  assert.ok(!JSON.stringify(await f.request('/state')).includes(alice.user.id));
});

test('HTTP card pool cannot disable its last card of a rarity', async t => {
  const builtin = JSON.parse(readFileSync(new URL('../server/lib/builtin-cards.json', import.meta.url), 'utf8'));
  const retained = new Set(RARITIES.map(tier => builtin.find(card => card.rarity === tier.id && card.imageStatus !== 'missing' && card.image)?.id));
  assert.equal(retained.has(undefined), false);
  const f = await httpFixture(t, builtin.map(card => ({ ...card, enabled: retained.has(card.id) })));
  let catalog = await f.admin('/cards');
  const only = catalog.cards.find(card => card.enabled);
  await f.admin(`/cards/${only.id}`, 'PUT', { ...only, revision: catalog.revision, orientation: only.orientation || 'portrait', enabled: false }, 400);
  const extra = await f.admin('/cards', 'POST', { ...only, revision: catalog.revision, name: 'Extra drawable card', orientation: only.orientation || 'portrait', enabled: true }, 201);
  catalog = await f.admin('/cards');
  const disabled = await f.admin(`/cards/${only.id}`, 'PUT', { ...only, revision: catalog.revision, orientation: only.orientation || 'portrait', enabled: false });
  await f.admin(`/cards/${extra.card.id}`, 'PUT', { ...extra.card, revision: disabled.revision, enabled: false }, 400);
  assert.equal((await f.request('/cards')).cards.filter(card => card.enabled && card.rarity === only.rarity).length, 1);
});

test('HTTP uploaded raster media is authenticated, validated and available after restart', async t => {
  const f = await httpFixture(t);
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  await f.request('/admin/media', 'POST', { dataUrl }, undefined, 401);
  for (const invalid of ['data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,PHN2Zy8+', dataUrl.replace('image/png', 'image/jpeg'), 'https://example.com/image.png']) {
    await f.admin('/media', 'POST', { dataUrl: invalid }, 400);
  }
  const uploaded = await f.admin('/media', 'POST', { dataUrl }, 201);
  assert.match(uploaded.url, /^\/media\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(await f.admin('/media', 'POST', { dataUrl }, 201), uploaded);
  const response = await f.asset(uploaded.url);
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(dataUrl.split(',')[1], 'base64'));
  await f.restart();
  assert.equal((await f.asset(uploaded.url)).status, 200);
  assert.equal((await f.asset('/media/' + '0'.repeat(64) + '.png')).status, 404);
});

test('HTTP prediction image updates preserve submitted answers, locked rules and settlement', async t => {
  const f = await httpFixture(t), alice = await f.register('Alice');
  let round = await f.admin('/rounds', 'POST', { title: 'Image question', season: 2026, source: 'hunao', deadline: new Date(f.now() + 60_000).toISOString(),
    image: 'https://example.com/round.png', questions: [{ id: 'q1', label: 'Winner?', points: 10, options: ['A', 'B'], image: 'https://example.com/question.png', optionImages: { A: 'https://example.com/a.png' } }] }, 201);
  round = await f.admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
  await f.request(`/rounds/${round.id}/entry`, 'PUT', { revision: round.revision, answers: { q1: 'A' } }, alice.token);
  const images = { revision: round.revision, image: '', questions: [{ id: 'q1', image: 'https://example.com/replacement.png', optionImages: { B: 'https://example.com/b.png' } }] };
  await f.request(`/admin/rounds/${round.id}/images`, 'PUT', images, alice.token, 401);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...images, questions: [{ id: 'q1', image: 'javascript:alert(1)' }] }, 400);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...images, questions: [{ id: 'q1', optionImages: { C: 'https://example.com/c.png' } }] }, 400);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...images, questions: [{ id: 'q1', points: 999 }] }, 400);
  round = await f.admin(`/rounds/${round.id}/images`, 'PUT', images);
  assert.equal(round.image, ''); assert.equal(round.questions[0].image, images.questions[0].image);
  assert.equal(round.questions[0].points, 10); assert.deepEqual(round.questions[0].options, ['A', 'B']);
  await f.admin(`/rounds/${round.id}/images`, 'PUT', images, 409);
  const player = await f.request('/state?season=2026', 'GET', undefined, alice.token);
  assert.deepEqual(player.rounds[0].mine.answers, { q1: 'A' });
  assert.deepEqual(player.rounds[0].questions[0].optionImages, { B: 'https://example.com/b.png' });
  f.advance(60_001);
  round = await f.admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { q1: 'A' } });
  round = await f.admin(`/rounds/${round.id}/images`, 'PUT', { ...images, revision: round.revision });
  assert.deepEqual(round.result, { q1: 'A' });
  assert.equal((await f.request('/state?season=2026', 'GET', undefined, alice.token)).points, 10);
  await f.restart();
  const restored = (await f.admin('/rounds')).find(item => item.id === round.id);
  assert.equal(restored.questions[0].image, images.questions[0].image); assert.deepEqual(restored.result, { q1: 'A' });
});
