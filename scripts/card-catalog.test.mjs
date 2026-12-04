import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: `export * from './src/stores/card-catalog'; export { online } from './src/stores/multiplayer'; export { default as localCards } from './src/data/topps-cards.json';`, loader: 'ts', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'catalog-fixture', setup(plugin) {
    plugin.onResolve({ filter: /(?:^|\/)multiplayer$/ }, () => ({ path: 'multiplayer', namespace: 'fixture' }));
    plugin.onResolve({ filter: /\.\/runtime$/ }, () => ({ path: 'runtime', namespace: 'fixture' }));
    plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'runtime' ? 'export const isDesktop = false;' : `import {reactive} from 'vue'; export const online=reactive({server:''}); export const initializeOnline=async()=>{}; export const api=(...args)=>globalThis.__catalogApi(...args);`, resolveDir: process.cwd(), loader: 'js' }));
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
