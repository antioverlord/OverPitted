import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createAdminContent } from '../server/lib/admin-content.mjs';

const compiled = await build({
  stdin: { contents: `export * from './src/stores/card-catalog'; export { online } from './src/stores/multiplayer'; export { default as localCards } from './src/data/topps-cards.json';`, loader: 'ts', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'catalog-fixture', setup(plugin) {
    plugin.onResolve({ filter: /(?:^|\/)multiplayer$/ }, () => ({ path: 'multiplayer', namespace: 'fixture' }));
    plugin.onResolve({ filter: /\.\/runtime$/ }, () => ({ path: 'runtime', namespace: 'fixture' }));
    plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'runtime' ? 'export const isDesktop = false;' : `import {reactive} from 'vue'; export const online=reactive({server:''}); export const initializeOnline=async()=>{}; export const publicCardCatalog=async(...args)=>{ const response=await globalThis.__catalogApi(...args); return response && Object.hasOwn(response,'notModified') ? response : {notModified:false,data:response,etag:''}; };`, resolveDir: process.cwd(), loader: 'js' }));
  } }],
});
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64');
let instance = 0;
async function fixture(t, implementation) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, '__catalogApi');
  Object.defineProperty(globalThis, '__catalogApi', { configurable: true, value: implementation });
  t.after(() => { if (previous) Object.defineProperty(globalThis, '__catalogApi', previous); else delete globalThis.__catalogApi; });
  return import(moduleUrl + '#' + ++instance);
}

test('server catalog edits never mutate the bundled offline pool and server changes restore builtins', async t => {
  let response;
  const catalog = await fixture(t, async () => response);
  const original = JSON.stringify(catalog.localCards), first = catalog.localCards[0];
  const custom = { ...first, id: 'custom-one', name: 'Online Only', image: `/media/${'a'.repeat(64)}.png`, enabled: true };
  catalog.online.server = 'https://server-one.example';
  response = { revision: 1, cards: [{ ...first, name: 'Online Override', enabled: false }, custom] };
  await catalog.refreshCardCatalog();
  assert.equal(catalog.CARDS.find(c => c.id === first.id).name, 'Online Override');
  assert.equal(catalog.CARDS.find(c => c.id === custom.id).image, `https://server-one.example${custom.image}`);
  assert.equal(catalog.activeCards().some(c => c.id === first.id), false);
  assert.equal(JSON.stringify(catalog.localCards), original, 'offline cards must remain unchanged');
  catalog.online.server = 'https://server-two.example';
  assert.equal(catalog.CARDS.some(c => c.id === custom.id), false);
  assert.equal(catalog.CARDS[0].name, first.name);
  assert.equal(catalog.CARDS.length, catalog.localCards.length);
});

test('a response from the previous server cannot replace the current card catalog', async t => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const catalog = await fixture(t, () => pending);
  catalog.online.server = 'https://old.example';
  const refresh = catalog.refreshCardCatalog();
  catalog.online.server = 'https://new.example';
  finish({ revision: 1, cards: [{ ...catalog.localCards[0], id: 'old-server-card' }] });
  await refresh;
  assert.equal(catalog.CARDS.some(c => c.id === 'old-server-card'), false);
  assert.equal(catalog.resolveServerImage(`/media/${'b'.repeat(64)}.webp`), `https://new.example/media/${'b'.repeat(64)}.webp`);
  assert.equal(catalog.resolveServerImage(catalog.localCards[0].image), catalog.localCards[0].image, 'bundled card assets stay local on desktop');
});

test('unchanged catalog refreshes share requests and preserve card identities; edits with the same revision still load', async t => {
  const calls = [];
  let finish;
  const catalog = await fixture(t, etag => { calls.push(etag); return new Promise(resolve => { finish = resolve; }); });
  const first = catalog.localCards[0];
  const refresh = catalog.refreshCardCatalog(), concurrent = catalog.refreshCardCatalog();
  assert.equal(calls.length, 1);
  finish({ notModified: false, data: { revision: 1, cards: [{ ...first, name: 'Initial server card' }] }, etag: 'W/"initial"' });
  await Promise.all([refresh, concurrent]);
  const retained = catalog.CARDS[0];
  const unchanged = catalog.refreshCardCatalog();
  assert.deepEqual(calls, ['', 'W/"initial"']);
  finish({ notModified: true });
  await unchanged;
  assert.equal(catalog.CARDS[0], retained, '304 must not replace the reactive array contents or invalidate its indexes');
  const edited = catalog.refreshCardCatalog();
  finish({ notModified: false, data: { revision: 1, cards: [{ ...first, name: 'Updated builtins at revision one' }] }, etag: 'W/"changed"' });
  await edited;
  assert.equal(catalog.CARDS[0].name, 'Updated builtins at revision one');
  assert.notEqual(catalog.CARDS[0], retained);
  const afterEdit = catalog.refreshCardCatalog();
  assert.equal(calls.at(-1), 'W/"changed"');
  finish({ notModified: true });
  await afterEdit;
});

test('server changes discard validators and isolate late requests without blocking the new server', async t => {
  const requests = [];
  let catalog;
  catalog = await fixture(t, etag => new Promise(resolve => requests.push({ server: catalog.online.server, etag, resolve })));
  const first = catalog.localCards[0];
  catalog.online.server = 'https://one.example';
  const initial = catalog.refreshCardCatalog();
  requests[0].resolve({ notModified: false, data: { revision: 1, cards: [{ ...first, name: 'One' }] }, etag: 'W/"one"' });
  await initial;
  const late = catalog.refreshCardCatalog();
  assert.equal(requests[1].etag, 'W/"one"');
  catalog.online.server = 'https://two.example';
  const next = catalog.refreshCardCatalog();
  assert.equal(requests[2].etag, '');
  requests[1].resolve({ notModified: false, data: { revision: 9, cards: [{ ...first, name: 'Late old server' }] }, etag: 'W/"late"' });
  await late;
  const joined = catalog.refreshCardCatalog();
  assert.equal(requests.length, 3, 'settling the old request must not release the new server request');
  requests[2].resolve({ notModified: false, data: { revision: 1, cards: [{ ...first, name: 'Two' }] }, etag: 'W/"two"' });
  await Promise.all([next, joined]);
  assert.equal(catalog.CARDS[0].name, 'Two');
  catalog.online.server = 'https://one.example';
  const returned = catalog.refreshCardCatalog();
  assert.equal(requests[3].etag, '', 'returning to a previous server must reload its data after restoring the local pool');
  requests[3].resolve({ notModified: false, data: { revision: 1, cards: [first] }, etag: 'W/"one"' });
  await returned;
});

test('confirmed changes revalidate after an older GET and concurrent confirmations share the fresh request', async t => {
  const requests = [];
  const catalog = await fixture(t, etag => new Promise(resolve => requests.push({ etag, resolve })));
  const first = catalog.localCards[0];
  const older = catalog.refreshCardCatalog();
  let confirmed = false;
  const afterSave = catalog.refreshCardCatalog({ afterMutation: true }).then(() => { confirmed = true; });
  const afterNewDraw = catalog.refreshCardCatalog({ afterMutation: true });
  assert.equal(requests.length, 1, 'confirmed changes wait for the already running GET');
  requests[0].resolve({ notModified: false, data: { revision: 1, cards: [first] }, etag: 'W/"before-save"' });
  await older;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2, 'both confirmations share one follow-up GET');
  assert.equal(requests[1].etag, 'W/"before-save"');
  assert.equal(confirmed, false, 'the save must not report its catalog refresh complete with the old snapshot');
  const ordinary = catalog.refreshCardCatalog();
  assert.equal(requests.length, 2, 'ordinary polling still shares the fresh GET');
  requests[1].resolve({ notModified: false, data: { revision: 2, cards: [{ ...first, name: 'Saved card' }, { ...first, id: 'newly-drawn-card' }] }, etag: 'W/"after-save"' });
  await Promise.all([afterSave, afterNewDraw, ordinary]);
  assert.equal(catalog.CARDS[0].name, 'Saved card');
  assert.ok(catalog.CARDS.some(card => card.id === 'newly-drawn-card'));
  assert.equal(confirmed, true);
});

test('a failed older GET does not suppress the refresh required by a confirmed change', async t => {
  const requests = [];
  const catalog = await fixture(t, etag => new Promise((resolve, reject) => requests.push({ etag, resolve, reject })));
  const older = catalog.refreshCardCatalog();
  const olderFailure = assert.rejects(older, /connection reset/);
  const afterSave = catalog.refreshCardCatalog({ afterMutation: true });
  requests[0].reject(new Error('connection reset'));
  await olderFailure;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  requests[1].resolve({ notModified: false, data: { revision: 2, cards: [{ ...catalog.localCards[0], name: 'Saved after network error' }] }, etag: 'W/"saved"' });
  await afterSave;
  assert.equal(catalog.CARDS[0].name, 'Saved after network error');
});

test('queued refreshes for a confirmed change stop when the server changes, including away and back', async t => {
  const requests = [];
  const catalog = await fixture(t, etag => new Promise(resolve => requests.push({ etag, resolve })));
  catalog.online.server = 'https://one.example';
  const older = catalog.refreshCardCatalog();
  const afterSave = catalog.refreshCardCatalog({ afterMutation: true });
  catalog.online.server = 'https://two.example';
  catalog.online.server = 'https://one.example';
  const current = catalog.refreshCardCatalog();
  requests[0].resolve({ notModified: false, data: { revision: 1, cards: [{ ...catalog.localCards[0], name: 'Old session' }] }, etag: 'W/"old"' });
  await Promise.all([older, afterSave]);
  assert.equal(requests.length, 2, 'the previous session must not queue a fresh request into the new session');
  assert.notEqual(catalog.CARDS[0].name, 'Old session');
  requests[1].resolve({ notModified: false, data: { revision: 2, cards: [{ ...catalog.localCards[0], name: 'Current session' }] }, etag: 'W/"current"' });
  await current;
  assert.equal(catalog.CARDS[0].name, 'Current session');
});

test('failed or invalid refreshes preserve the last valid validator and allow retries', async t => {
  const calls = [];
  let result;
  const catalog = await fixture(t, etag => { calls.push(etag); if (result instanceof Error) throw result; return result; });
  const first = catalog.localCards[0];
  result = { notModified: false, data: { revision: 1, cards: [first] }, etag: 'W/"valid"' };
  await catalog.refreshCardCatalog();
  const retained = catalog.CARDS[0];
  result = { notModified: false, data: { revision: 2, cards: [{ ...first, image: 'invalid' }] }, etag: 'W/"invalid"' };
  await assert.rejects(catalog.refreshCardCatalog(), /服务器卡池信息不可用/);
  result = new Error('offline');
  await assert.rejects(catalog.refreshCardCatalog(), /offline/);
  result = { notModified: true };
  await catalog.refreshCardCatalog();
  assert.deepEqual(calls, ['', 'W/"valid"', 'W/"valid"', 'W/"valid"']);
  assert.equal(catalog.CARDS[0], retained);
});

test('public catalog transport skips JSON on 304 and excludes credentials while normal API requests retain authentication', async t => {
  const transport = await build({
    stdin: { contents: "export { publicCardCatalog, api, online } from './src/stores/multiplayer';", resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env.DEV': 'false' },
    plugins: [{ name: 'transport-runtime', setup(plugin) {
      plugin.onResolve({ filter: /\.\/runtime$/ }, () => ({ path: 'runtime', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const isDesktop=false;' }));
    } }],
  });
  const globals = ['localStorage', 'location', 'fetch'];
  const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let respond;
  const calls = [];
  for (const [key, value] of Object.entries({ localStorage: { getItem: () => '' }, location: { origin: 'https://client.test', port: '' },
    fetch: async (url, options) => { calls.push({ url, options }); return respond(); } })) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => { for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const store = await import('data:text/javascript;base64,' + Buffer.from(transport.outputFiles[0].text).toString('base64'));
  store.online.server = 'https://server.example';
  store.online.token = 'private-session';
  respond = () => new Response(JSON.stringify({ revision: 1, cards: [] }), { headers: { ETag: 'W/"catalog"' } });
  assert.deepEqual(await store.publicCardCatalog(), { notModified: false, data: { revision: 1, cards: [] }, etag: 'W/"catalog"' });
  respond = () => ({ status: 304, json() { throw new Error('must never decode an unchanged response'); } });
  assert.deepEqual(await store.publicCardCatalog('W/"catalog"'), { notModified: true });
  assert.equal(calls[1].options.headers['If-None-Match'], 'W/"catalog"');
  for (const call of calls) {
    assert.equal(call.url, 'https://server.example/api/cards');
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.cache, 'no-store');
    assert.equal(call.options.headers.Authorization, undefined);
  }
  respond = () => new Response(JSON.stringify({ user: 'private' }));
  assert.deepEqual(await store.api('/state'), { user: 'private' });
  assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer private-session');
  assert.equal(calls.at(-1).options.headers['If-None-Match'], undefined);
});

test('missing-image directory entries load without entering the active pool', async t => {
  let response;
  const catalog = await fixture(t, async () => response);
  const first = catalog.localCards.find(card => card.image);
  const missing = { ...first, id: 'checklist-missing', name: 'Unpictured checklist card', image: '', imageUrl: '', imageStatus: 'missing', enabled: true, sourceUrl: 'https://www.gridgarage.co/cards/checklist-missing' };
  response = { revision: 1, cards: [first, missing] };
  await catalog.refreshCardCatalog();
  const retained = catalog.CARDS.find(card => card.id === missing.id);
  assert.equal(retained.name, missing.name);
  assert.equal(retained.sourceUrl, missing.sourceUrl);
  assert.equal(retained.imageStatus, 'missing');
  assert.equal(retained.image, '');
  assert.equal(retained.enabled, false);
  assert.equal(catalog.activeCards().some(card => card.id === missing.id), false);
  assert.equal(catalog.hasCardImage({ image: '   ' }), false);
  response = { revision: 2, cards: [{ ...missing, imageStatus: undefined }] };
  await assert.rejects(catalog.refreshCardCatalog(), /服务器卡池信息不可用/);
  assert.equal(catalog.CARDS.find(card => card.id === missing.id).imageStatus, 'missing', 'invalid responses preserve the last valid directory');
});

test('draws reuse the active pool only until the next committed card edit', () => {
  const db = { cardCatalog: { revision: 1, cards: [] } };
  const content = createAdminContent({ getDb: () => db, commit: change => change(db), dataDir: '.' });
  const original = content.activeCards();
  const first = original[0];
  const draft = { ...first, enabled: false, orientation: first.orientation || 'portrait' };
  assert.throws(() => content.saveCard(first.id, { ...draft, revision: 0 }), /已更新/);
  assert.equal(content.activeCards(), original);
  content.saveCard(first.id, { ...draft, revision: 1 });
  assert.ok(!content.activeCards().some(card => card.id === first.id));
  assert.equal(content.activeCards().length, original.length - 1);
  assert.equal(content.catalog().cards.find(card => card.id === first.id).enabled, false);
});

test('server keeps unpictured cards disabled until an administrator supplies a valid image', () => {
  const db = { cardCatalog: { revision: 1, cards: [] } };
  const content = createAdminContent({ getDb: () => db, commit: change => change(db), dataDir: '.' });
  const first = content.catalog().cards.find(card => card.image);
  const missing = { ...first, id: 'checklist-missing', image: '', imageUrl: '', imageStatus: 'missing', enabled: true, printRun: 50, subset: 'Autographs', sourceUrl: 'https://www.gridgarage.co/cards/checklist-missing' };
  db.cardCatalog.cards.push(missing);
  assert.equal(content.catalog().cards.find(card => card.id === missing.id).enabled, false, 'stale stored enable flags cannot make missing images drawable');
  const draft = { ...missing, revision: 1, orientation: missing.orientation || 'portrait' };
  assert.throws(() => content.saveCard(missing.id, draft), /卡图待补/);
  const disabled = content.saveCard(missing.id, { ...draft, enabled: false });
  assert.equal(disabled.card.imageStatus, 'missing');
  const repaired = content.saveCard(missing.id, { ...draft, revision: disabled.revision, image: 'https://example.com/repaired.webp' });
  assert.equal(repaired.card.imageStatus, 'available');
  assert.equal(repaired.card.enabled, true);
  assert.equal(repaired.card.printRun, 50);
  assert.equal(repaired.card.subset, 'Autographs');
  assert.equal(content.catalog().cards.find(card => card.id === missing.id).image, 'https://example.com/repaired.webp');
});

test('multi-driver booklet names remain editable and can receive their missing images', () => {
  const db = { cardCatalog: { revision: 1, cards: [] } };
  const content = createAdminContent({ getDb: () => db, commit: change => change(db), dataDir: '.' });
  const first = content.catalog().cards.find(card => card.image);
  // Keep the 500-character editing contract covered even when shipped catalogs omit missing images.
  db.cardCatalog.cards.push({ ...first, id: 'long-booklet-fixture', name: 'Long multi-driver booklet title '.repeat(12).slice(0, 345),
    driver: 'Driver One / Driver Two / '.repeat(14).slice(0, 321), image: '', imageStatus: 'missing', enabled: false });
  const booklets = content.catalog().cards.filter(card => card.id === 'long-booklet-fixture');
  for (const card of booklets) {
    const draft = { ...card, revision: db.cardCatalog.revision, orientation: card.orientation || 'portrait', image: 'https://example.com/booklet.webp', enabled: true };
    const saved = content.saveCard(card.id, draft);
    assert.equal(saved.card.name, card.name);
    assert.equal(saved.card.driver, card.driver);
    assert.equal(saved.card.team, card.team);
    assert.equal(saved.card.imageStatus, 'available');
    assert.equal(saved.card.enabled, true);
    for (const field of ['name', 'driver']) {
      assert.throws(() => content.saveCard(card.id, { ...draft, revision: saved.revision, [field]: 'x'.repeat(501) }), /1–500字/);
    }
  }
});

test('the full checklist catalog can load 100000 online cards and reject overflow without losing the current pool', async t => {
  let response;
  const catalog = await fixture(t, async () => response);
  const first = catalog.localCards[0];
  catalog.online.server = 'https://large-catalog.example';
  const cards = Array.from({ length: 100_000 }, (_, index) => ({ ...first, id: `archive-${index}`, setName: '1991 Carms Formula 1', setSlug: '1991-carms-formula-1' }));
  response = { revision: 1, cards };
  await catalog.refreshCardCatalog();
  assert.equal(catalog.activeCards().length, 100_000);
  assert.equal(catalog.CARDS.find(card => card.id === 'archive-99999').setName, '1991 Carms Formula 1');
  response = { revision: 2, cards: [...cards, { ...first, id: 'overflow-card' }] };
  await assert.rejects(catalog.refreshCardCatalog(), /服务器卡池信息不可用/);
  assert.equal(catalog.activeCards().length, 100_000);
  assert.equal(catalog.CARDS.some(card => card.id === 'overflow-card'), false);
  catalog.online.server = 'https://reset-catalog.example';
  assert.equal(catalog.CARDS.length, catalog.localCards.length);
});

test('server catalog edits support the same 100000-card boundary and retain set metadata', () => {
  const db = { cardCatalog: { revision: 1, cards: [] } };
  const content = createAdminContent({ getDb: () => db, commit: change => change(db), dataDir: '.' });
  const builtin = content.catalog().cards;
  const first = builtin[0];
  const needed = 100_000 - builtin.length;
  assert.ok(needed > 0);
  db.cardCatalog.cards = Array.from({ length: needed }, (_, index) => ({ ...first, id: `archive-${index}`, setName: '1991 Carms Formula 1', setSlug: '1991-carms-formula-1' }));
  const draft = { ...first, revision: 1, enabled: true, orientation: first.orientation || 'portrait', name: 'Updated archive card' };
  delete draft.setName;
  delete draft.setSlug;
  const edited = content.saveCard('archive-0', draft);
  assert.equal(edited.card.setName, '1991 Carms Formula 1');
  assert.equal(edited.card.setSlug, '1991-carms-formula-1');
  assert.equal(content.catalog().cards.length, 100_000);
  assert.throws(() => content.saveCard(undefined, { ...draft, revision: 2 }), /最多支持 100000 张/);
  assert.equal(db.cardCatalog.revision, 2);
});
