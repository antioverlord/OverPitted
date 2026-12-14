import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileScript } from 'vue/compiler-sfc';
import { build } from 'esbuild';

// Mount the real component setup with a lightweight Vue renderer and controlled persistence/timers.
const { descriptor } = parse(readFileSync('src/pages/OfficialPredictPage.vue', 'utf8'));
let source = compileScript(descriptor, { id: 'predict-completion' }).content;
source = source.replace(/^import (?!type\b).* from ["'](?!vue["'])[^"']+["'];$/gm, '');
source += `
export { createRenderer, nextTick } from 'vue';
export const race = { slug: 'test', title: 'Test Grand Prix', round: 1 };
export const control = { save: true, calls: 0 };
const f1 = { data: { races: [race], drivers: [], teams: [], season: 2026 } };
const predict = { entries: {} };
const official = { schedule: [{}] };
const OFFICIAL_MULTIPLIER = 50;
const qs = Array.from({ length: 10 }, (_, i) => ({ id: String(i), options: [], multi: 1 }));
const gameFor = () => ({}), reviewQuestions = () => qs, publishedAnswer = () => [];
const completeQuestion = (q, answer) => !!answer;
const selections = value => value ? value.split('|') : [];
const phaseOf = () => 'open', deadlineOf = () => '2099-01-01';
const roundFor = () => ({ name: 'Test Grand Prix' });
const initOfficial = async () => {}, refreshOfficial = async () => {}, settleAll = () => {};
const saveOfficialEntry = () => { control.calls++; return control.save; };
const driverPic = () => '', teamPic = () => '', localStamp = () => ({}), raceWindow = () => '', optionLabel = x => x;
const Icon = {};
const OnlineAccount = {};
const online = { user: null, state: null, offset: 0 };
const refreshOnline = async () => {};
const api = async () => {};
`;
const compiled = await build({ stdin: { contents: source, loader: 'ts', resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node' });
const mod = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const renderer = mod.createRenderer({
  createComment: () => ({}), createText: () => ({}), createElement: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
});

test('successful save shows COMPLETE, prevents duplicate submission, then returns to overview', async t => {
  const timers = new Map();
  let id = 0;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setInterval: () => 0, clearInterval() {},
    setTimeout: (fn, delay) => { timers.set(++id, { fn, delay }); return id; }, clearTimeout: key => timers.delete(key) } });
  t.after(() => { if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else delete globalThis.window; });
  const app = renderer.createApp({ ...mod.default, render: () => null });
  const vm = app.mount({});
  const state = vm.$.setupState;
  await state.openQuiz(mod.race);
  await state.finish();
  assert.deepEqual(state.completion, { title: 'Test Grand Prix', count: 10 });
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 2600);
  const saved = mod.control.calls;
  await state.finish();
  assert.equal(mod.control.calls, saved);
  [...timers.values()][0].fn();
  await mod.nextTick();
  assert.equal(state.completion, undefined);
  assert.equal(state.selected, undefined);
  assert.equal(timers.size, 0);

  mod.control.save = false;
  await state.openQuiz(mod.race);
  await state.finish();
  assert.equal(state.completion, undefined);
  assert.equal(state.selected.slug, 'test');
  assert.match(state.message, /无法修改/);
  assert.equal(timers.size, 0);

  mod.control.save = true;
  await state.finish();
  await state.returnToOverview();
  assert.equal(timers.size, 0);
  await state.openQuiz(mod.race);
  await state.finish();
  app.unmount();
  assert.equal(timers.size, 0);
});
