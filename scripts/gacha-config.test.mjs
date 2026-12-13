import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultGachaConfig, parseGachaConfig, RARITIES, pickCard } from '../server/lib/gacha-rules.mjs';
import { createGachaConfig } from '../server/lib/gacha-config.mjs';
import { createPlayerEconomy } from '../server/lib/player-economy.mjs';

const cards = RARITIES.map(({ id }) => ({ id, rarity: id }));
const status = expected => error => error.status === expected;
const only = (tier, revision = 1) => ({ revision, rates: Object.fromEntries(RARITIES.map(({ id }) => [id, id === tier ? 100 : 0])) });

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-gacha-config-')), file = join(directory, 'game.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let db = { users: [{ id: 'alice' }], playerEconomies: [] }, failSave = false, configs, economy;
  const commit = mutate => {
    const next = structuredClone(db), result = mutate(next);
    economy?.syncRewards(next);
    if (failSave) throw new Error('disk unavailable');
    writeFileSync(file + '.tmp', JSON.stringify(next)); renameSync(file + '.tmp', file); db = next;
    return result;
  };
  function create() {
    configs = createGachaConfig({ getDb: () => db, commit });
    economy = createPlayerEconomy({ getDb: () => db, commit, cards: () => cards, rules: () => configs.state() });
  }
  create();
  return { get configs() { return configs; }, get economy() { return economy; }, get db() { return db; },
    fail(value) { failSave = value; }, restart() { db = JSON.parse(readFileSync(file, 'utf8')); create(); },
    request(id) { return { count: 1, revision: economy.state('alice').revision, configRevision: configs.state().revision, requestId: id }; },
  };
}

test('rules reject malformed rates, unknown fields and invalid revisions', () => {
  const config = defaultGachaConfig();
  assert.deepEqual(parseGachaConfig(config), config);
  for (const value of [undefined, null, [], {}, { ...config, revision: 0 }, { ...config, revision: 1.2 }, { ...config, extra: true },
    { ...config, rates: { ...config.rates, common: 79 } }, { ...config, rates: { ...config.rates, common: -1 } },
    { ...config, rates: { ...config.rates, common: '80' } }, { ...config, rates: { ...config.rates, common: NaN } },
    { ...config, rates: { ...config.rates, common: 80.001 } }, { ...config, rates: { ...config.rates, extra: 0 } }]) {
    assert.throws(() => parseGachaConfig(value), /抽卡配置/);
  }
  assert.doesNotThrow(() => parseGachaConfig(only('common')));
});

test('configured odds cover every interval and ignore old guarantee thresholds', () => {
  const config = { revision: 2, rates: { common: 10, rare: 20, epic: 30, uncommon: 15, skin: 20, legendary: 5 }, pity: { skin: 3, legendary: 5 } };
  for (const [roll, tier] of [[0, 'legendary'], [.04999, 'legendary'], [.05, 'skin'], [.25, 'epic'], [.55, 'rare'], [.75, 'uncommon'], [.9, 'common']]) {
    const random = [roll, 0]; assert.equal(pickCard(cards, () => random.shift(), {}, config).rarity, tier);
  }
  assert.equal(pickCard(cards, () => 0, {}, config).rarity, 'legendary');
  assert.equal(pickCard(cards, () => .9, {}, config).rarity, 'common');
  assert.equal(pickCard(cards, () => .9, {}, only('common')).rarity, 'common');
});

test('configuration saves are atomic, persistent and reject stale administrator versions', t => {
  const f = fixture(t), first = f.configs.state();
  assert.deepEqual(first, defaultGachaConfig());
  first.rates.common = 0;
  assert.equal(f.configs.state().rates.common, defaultGachaConfig().rates.common, 'public settings must be copies');
  const saved = f.configs.save(only('epic'));
  assert.equal(saved.revision, 2); assert.equal(f.economy.state('alice').gachaConfig.rates.epic, 100);
  assert.throws(() => f.configs.save(only('common')), status(409));
  assert.throws(() => f.configs.save({ ...saved, rates: {} }), status(400));
  f.fail(true); assert.throws(() => f.configs.save(only('rare', 2)), /disk unavailable/);
  assert.deepEqual(f.configs.state(), saved);
  f.fail(false); f.restart(); assert.deepEqual(f.configs.state(), saved);
});

test('startup retains saved probabilities and revision while retiring legacy guarantees', () => {
  const saved={revision:7,rates:{common:80,rare:12,epic:5,uncommon:2.5,skin:.4,legendary:.1},pity:{skin:200,legendary:400}};
  const db={gachaConfig:structuredClone(saved)};
  const config=createGachaConfig({getDb:()=>db,commit:()=>{throw new Error('startup must not rewrite persisted settings');}});
  assert.deepEqual(config.state(),{revision:saved.revision,rates:saved.rates});
  assert.deepEqual(db.gachaConfig,saved);
});

test('new config rejects a stale draw without charge; retries use the original receipt across updates and restart', t => {
  const f = fixture(t);
  f.configs.save(only('common'));
  const request = f.request('gacha-config-draw-1'), first = f.economy.draw('alice', request);
  assert.equal(first.cards[0].cardId, 'common');
  assert.deepEqual(first.economy.gacha.history[0].gachaConfig, only('common', 2));
  const stale = f.request('gacha-config-stale');
  f.configs.save(only('epic', 2));
  const before = f.economy.state('alice');
  assert.throws(() => f.economy.draw('alice', stale), status(409));
  assert.deepEqual(f.economy.state('alice'), before);
  const retry = f.economy.draw('alice', request);
  assert.deepEqual(retry.cards, first.cards); assert.deepEqual(retry.economy, before);
  f.restart(); assert.deepEqual(f.economy.draw('alice', request), retry);
  const next = f.economy.draw('alice', f.request('gacha-config-draw-2'));
  assert.equal(next.cards[0].cardId, 'epic'); assert.equal(next.economy.gacha.totalDraws, 2);
  assert.equal(next.economy.gacha.history[0].gachaConfig.revision, 3);
  assert.equal(next.economy.gacha.history[1].gachaConfig.revision, 2);
});

test('old admin clients cannot re-enable guarantees and legacy player saves retain assets after restart', t => {
  const f = fixture(t);
  f.configs.save(only('common'));
  for (let i = 0; i < 3; i++) f.economy.draw('alice', f.request(`progress-draw-${i}`));
  const before = f.economy.state('alice');
  f.db.playerEconomies[0].gacha.pity = { skin: 3, legendary: 3 };
  const saved=f.configs.save({...only('common', 2),pity:{skin:2,legendary:2}});
  assert.equal(Object.hasOwn(saved,'pity'),false);
  assert.deepEqual(f.economy.state('alice').gacha, before.gacha);
  const next = f.economy.draw('alice', f.request('retired-pity-draw'));
  assert.equal(next.cards[0].cardId, 'common');
  assert.equal(Object.hasOwn(next.economy.gacha,'pity'),false);
  assert.equal(next.economy.gacha.totalDraws,before.gacha.totalDraws+1);
  assert.equal(next.economy.coins,before.coins-10);
  f.restart(); assert.deepEqual(f.economy.state('alice'), next.economy);
});

test('corrupt persisted configuration fails closed instead of resetting admin rules', () => {
  const db = { gachaConfig: { revision: 4, rates: {}, pity: {} } };
  assert.throws(() => createGachaConfig({ getDb: () => db, commit: () => {} }), /数据库格式错误/);
  assert.equal(db.gachaConfig.revision, 4);
});

test('HTTP admin settings require authorization, affect actual draws and survive server restart', async t => {
  const { createGameServer } = await import('../server/app.mjs');
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-gacha-config-http-')), adminKey = 'isolated-gacha-admin';
  let server, base;
  async function start() {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}/api`;
  }
  const stop = () => new Promise(done => server.close(done));
  await start(); t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  async function request(path, method = 'GET', data, token, expected = 200) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const result = await response.json(); assert.equal(response.status, expected, JSON.stringify(result)); return result;
  }
  assert.deepEqual(await request('/gacha/config'), defaultGachaConfig());
  await request('/admin/gacha/config', 'GET', undefined, undefined, 401);
  const user = await request('/register', 'POST', { name: 'Gacha Tester', password: 'test-password-123' });
  await request('/admin/gacha/config', 'PUT', only('legendary'), user.token, 401);
  const config = await request('/admin/gacha/config', 'PUT', only('legendary'), adminKey);
  assert.equal(config.revision, 2);
  await request('/admin/gacha/config', 'PUT', only('common'), adminKey, 409);
  const before = await request('/economy', 'GET', undefined, user.token);
  await request('/gacha/draw', 'POST', { revision: before.revision, configRevision: 1, count: 1, requestId: 'stale-config-http' }, user.token, 409);
  const input = { revision: before.revision, configRevision: 2, count: 10, requestId: 'config-http-ten' };
  const draw = await request('/gacha/draw', 'POST', input, user.token);
  const catalog = await request('/cards'), byId = new Map(catalog.cards.map(card => [card.id, card]));
  assert.equal(draw.cards.length, 10);
  assert.ok(draw.cards.every(card => byId.get(card.cardId).rarity === 'legendary'));
  assert.deepEqual(draw.economy.gachaConfig, config);
  assert.equal(draw.economy.coins, 9700 + draw.cards.reduce((sum, card) => sum + card.recycledCoins, 0));
  await stop(); await start();
  assert.deepEqual(await request('/gacha/config'), config);
  assert.deepEqual(await request('/gacha/draw', 'POST', input, user.token), draw);
});
