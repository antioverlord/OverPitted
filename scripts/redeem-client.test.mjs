import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/stores/multiplayer.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  define: { 'import.meta.env.DEV': 'false' }, plugins: [{ name: 'browser-runtime', setup(plugin) {
    plugin.onResolve({ filter: /^\.\/runtime$/ }, () => ({ path: 'runtime', namespace: 'stub' }));
    plugin.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const isDesktop = false;' }));
  } }],
});
const code = compiled.outputFiles[0].text;
let instance = 0;
const alice = { id: 'alice', name: 'Alice' }, bob = { id: 'bob', name: 'Bob' };
const receipt = { id: 'claim-1', codeId: 'code-1', label: 'Launch', amount: 480, at: 100 };
const state = (user = alice, redemptionCoins = 0) => ({ now: Date.now(), user, points: 120, redemptionCoins, redemptions: [], rounds: [], leaderboard: [], season: 2026, seasons: [2026] });
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(data) });
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function environment(t) {
  const descriptors = new Map(['fetch', 'localStorage', 'location'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = new Map(), calls = [];
  let handler = () => { throw new Error('Unconfigured fake request'); };
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } },
    location: { configurable: true, value: { origin: 'https://client.test', port: '' } },
    fetch: { configurable: true, value: async (url, options) => {
      const request = { url, options, body: options?.body ? JSON.parse(options.body) : undefined };
      calls.push(request);
      return handler(request);
    } },
  });
  t.after(() => { for (const [name, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; } });
  const store = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${instance++}`);
  store.online.server = 'https://server-a.test'; store.online.token = 'alice-token'; store.online.user = alice;
  handler = () => response(state());
  await store.refreshOnline();
  return { store, calls, respond: callback => { handler = callback; } };
}

test('redemption replaces the lifetime credit total once and keeps prediction scores intact', async t => {
  const env = await environment(t), { store } = env;
  env.respond(request => {
    assert.equal(request.url, 'https://server-a.test/api/redeem');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.Authorization, 'Bearer alice-token');
    assert.deepEqual(request.body, { code: 'PADDOCK-BONUS' });
    return response({ ok: true, redemption: receipt, redemptionCoins: 480 });
  });
  assert.deepEqual(await store.redeemCode('  PADDOCK-BONUS  '), receipt);
  assert.equal(store.online.state.redemptionCoins, 480);
  assert.equal(store.online.state.points, 120);
  assert.deepEqual([...store.online.state.redemptions], [receipt]);
  // A retried successful response is merged by receipt ID and lifetime total, never added twice.
  await store.redeemCode('PADDOCK-BONUS');
  assert.equal(store.online.state.redemptionCoins, 480);
  assert.equal(store.online.state.redemptions.length, 1);
  env.respond(() => response({ error: '此账号已经使用过该兑换码' }, 409));
  await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /已经使用/);
  assert.equal(store.online.state.redemptionCoins, 480);
  assert.equal(store.online.state.redemptions.length, 1);
});

test('a refresh already in flight cannot erase a reward confirmed after that refresh started', async t => {
  const env = await environment(t), { store } = env, stale = deferred(), started = deferred();
  env.respond(request => {
    if (request.url.endsWith('/state')) { started.resolve(); return stale.promise; }
    return response({ ok: true, redemption: receipt, redemptionCoins: 480 });
  });
  const refresh = store.refreshOnline();
  await started.promise;
  await store.redeemCode('PADDOCK-BONUS');
  stale.resolve(response(state(alice, 0)));
  await refresh;
  assert.equal(store.online.state.redemptionCoins, 480);
  assert.deepEqual([...store.online.state.redemptions], [receipt]);
  assert.equal(store.online.state.points, 120);
  env.respond(() => response({ ...state(), redemptionCoins: 800, redemptions: [receipt] }));
  await store.refreshOnline();
  assert.equal(store.online.state.redemptionCoins, 800, 'a newer authoritative lifetime total still advances');
});

test('validation, failed HTTP claims and malformed success payloads leave all confirmed credits intact', async t => {
  const env = await environment(t), { store } = env;
  const initialCalls = env.calls.length;
  for (const invalid of ['', 'short', '汉字兑换码', 'A'.repeat(49)]) await assert.rejects(store.redeemCode(invalid), /兑换码/);
  assert.equal(env.calls.length, initialCalls);
  store.online.user = null;
  await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /登录/);
  assert.equal(env.calls.length, initialCalls);
  store.online.user = alice;
  for (const status of [400, 409, 410, 429, 500]) {
    env.respond(() => response({ error: '兑换未完成' }, status));
    await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /兑换未完成/);
    assert.equal(store.online.state.redemptionCoins, 0);
    assert.deepEqual([...store.online.state.redemptions], []);
  }
  for (const invalid of [{ redemptionCoins: -1, redemption: receipt }, { redemptionCoins: 480.5, redemption: receipt },
    { redemptionCoins: 480, redemption: { ...receipt, amount: 0 } }, { redemptionCoins: 480, redemption: null }]) {
    env.respond(() => response(invalid));
    await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /确认兑换结果/);
    assert.equal(store.online.state.redemptionCoins, 0);
  }
  env.respond(() => { throw new Error('network down'); });
  await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /无法连接/);
  assert.equal(store.online.state.redemptionCoins, 0);
});

test('a late redemption response cannot credit a different account, token or server', async t => {
  const env = await environment(t), { store } = env;
  for (const change of ['user', 'token', 'server']) {
    store.online.server = 'https://server-a.test'; store.online.token = 'alice-token'; store.online.user = alice;
    env.respond(() => response(state())); await store.refreshOnline();
    const pending = deferred(), started = deferred();
    env.respond(() => { started.resolve(); return pending.promise; });
    const result = store.redeemCode('PADDOCK-BONUS'); await started.promise;
    if (change === 'server') store.online.server = 'https://server-b.test';
    if (change === 'token') store.online.token = 'new-token';
    if (change === 'user') store.online.user = bob;
    const replacement = state(change === 'user' ? bob : alice, 30);
    store.online.state = replacement;
    pending.resolve(response({ ok: true, redemption: receipt, redemptionCoins: 480 }));
    await assert.rejects(result, /原账号/);
    assert.equal(store.online.state.redemptionCoins, 30);
    assert.deepEqual([...store.online.state.redemptions], []);
  }
});

test('account changes while refreshing before a claim stop the claim before POST', async t => {
  const env = await environment(t), { store } = env, pending = deferred(), started = deferred();
  store.online.state = null;
  env.respond(request => { assert.ok(request.url.endsWith('/state')); started.resolve(); return pending.promise; });
  const result = store.redeemCode('PADDOCK-BONUS'); await started.promise;
  store.online.user = bob; store.online.token = 'bob-token'; store.online.state = state(bob, 60);
  pending.resolve(response(state()));
  await assert.rejects(result, /账号状态已变化/);
  assert.equal(store.online.state.user.id, 'bob'); assert.equal(store.online.state.redemptionCoins, 60);
  assert.ok(env.calls.every(c => c.options.method !== 'POST'));
});

test('older servers without redemption state remain recognizable and unsupported claims never grant coins', async t => {
  const env = await environment(t), { store } = env;
  const oldState = state(); delete oldState.redemptionCoins; delete oldState.redemptions;
  env.respond(() => response(oldState)); await store.refreshOnline();
  assert.equal(store.online.state.redemptionCoins, undefined);
  assert.equal(store.online.state.redemptions, undefined);
  assert.equal(store.online.state.points, 120);
  env.respond(() => response({ error: '接口不存在' }, 404));
  await assert.rejects(store.redeemCode('PADDOCK-BONUS'), /接口不存在/);
  assert.equal(store.online.state.redemptionCoins, undefined);
  assert.equal(store.online.state.points, 120);
});
