import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Bundle both real engines with the same real preference store to catch coupling.
const compiled = await build({
  stdin: { contents: "export * from './src/ui/page-turn-sound'; export * from './src/ui/gacha-sound'; export * from './src/stores/sound';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'sound-assets', setup(plugin) {
    plugin.onResolve({ filter: /\.(?:m4a|wav)\?url$/ }, args => ({ path: args.path, namespace: 'sound-url' }));
    plugin.onLoad({ filter: /.*/, namespace: 'sound-url' }, args => ({ contents: `export default ${JSON.stringify(args.path)}` }));
  } }],
});
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64');
const KEY = 'overpitted.sound.v1';
const LEGACY_KEY = 'overpitted.page-turn-sound';
const tick = () => new Promise(resolve => setImmediate(resolve));
let instance = 0;

async function fixture(t, { initial = {}, response = async () => new Response('audio'), storageBlocked = false } = {}) {
  const values = new Map(Object.entries(initial));
  const stats = { contexts: 0, starts: [], stops: 0, gains: [] };
  const savedGlobals = new Map(['AudioContext', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.mock.method(performance, 'now', () => 100);
  t.mock.method(globalThis, 'fetch', response);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem(key) { if (storageBlocked) throw new Error('blocked'); return values.get(key) ?? null; },
    setItem(key, value) { if (storageBlocked) throw new Error('blocked'); values.set(key, value); },
  } });
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class {
    state = 'suspended'; currentTime = 1; destination = {};
    constructor() { stats.contexts++; }
    async resume() { this.state = 'running'; }
    async decodeAudioData() { return {}; }
    createDynamicsCompressor() { return { threshold: { value: 0 }, ratio: { value: 0 }, connect() {} }; }
    createBufferSource() {
      const source = { playbackRate: { value: 1 }, connect(node) { source.gain = node.gain; }, disconnect() {}, start() { stats.starts.push(source); }, stop() { stats.stops++; } };
      return source;
    }
    createGain() {
      const gain = { value: 1, cancelScheduledValues() {}, setValueAtTime(value) { this.value = value; }, linearRampToValueAtTime(value) { this.value = value; } };
      stats.gains.push(gain);
      return { gain, connect() {}, disconnect() {} };
    }
  } });
  t.after(() => {
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  const reload = () => import(moduleUrl + '#' + ++instance);
  return { sound: await reload(), stats, values, reload };
}

test('legacy mute migrates to both switches; independent choices survive reload', async t => {
  const { sound, values, reload } = await fixture(t, { initial: { [LEGACY_KEY]: 'false' } });
  assert.deepEqual({ ...sound.soundSettings }, { interfaceEnabled: false, cardEnabled: false, volume: 100 });
  assert.deepEqual(JSON.parse(values.get(KEY)), { interfaceEnabled: false, cardEnabled: false, volume: 100 });
  sound.setInterfaceSound(true);
  assert.equal(sound.soundSettings.cardEnabled, false);
  let restored = await reload();
  assert.deepEqual({ ...restored.soundSettings }, { interfaceEnabled: true, cardEnabled: false, volume: 100 });
  restored.setInterfaceSound(false); restored.setCardSound(true); restored.setSoundVolume(37);
  restored = await reload();
  assert.deepEqual({ ...restored.soundSettings }, { interfaceEnabled: false, cardEnabled: true, volume: 37 });
});

test('volume is bounded and malformed preferences fall back to the legacy choice', async t => {
  const { sound, values, reload } = await fixture(t, { initial: { [KEY]: '{invalid', [LEGACY_KEY]: 'false' } });
  assert.equal(sound.soundSettings.interfaceEnabled, false);
  assert.equal(sound.soundSettings.cardEnabled, false);
  sound.setSoundVolume(130); assert.equal(sound.soundSettings.volume, 100);
  sound.setSoundVolume(-10); assert.equal(sound.soundSettings.volume, 0);
  sound.setSoundVolume(42.6); assert.equal(sound.soundSettings.volume, 43);
  sound.setSoundVolume(NaN); sound.setSoundVolume(Infinity); assert.equal(sound.soundSettings.volume, 43);
  values.set(KEY, JSON.stringify({ interfaceEnabled: true, cardEnabled: false, volume: 500 }));
  assert.equal((await reload()).soundSettings.volume, 100);
});

test('blocked storage does not prevent independent in-memory settings', async t => {
  const { sound } = await fixture(t, { storageBlocked: true });
  assert.deepEqual({ ...sound.soundSettings }, { interfaceEnabled: true, cardEnabled: true, volume: 100 });
  assert.doesNotThrow(() => { sound.setInterfaceSound(false); sound.setCardSound(false); sound.setSoundVolume(20); });
  assert.deepEqual({ ...sound.soundSettings }, { interfaceEnabled: false, cardEnabled: false, volume: 20 });
});

test('each switch mutes only its own engine, including active recordings', async t => {
  const { sound, stats } = await fixture(t);
  sound.setInterfaceSound(false);
  sound.playPageTurn(); sound.playGachaPackOpen(); await tick();
  assert.equal(stats.starts.length, 1); assert.equal(stats.starts[0].gain.value, 0.56);
  sound.setInterfaceSound(true); assert.equal(stats.stops, 0, 'enabling interface audio leaves the card voice playing');
  sound.playPageTurn(); await tick(); assert.equal(stats.starts.length, 2);
  sound.setCardSound(false); assert.equal(stats.stops, 1);
  sound.playGachaPackOpen(); sound.playPageTurn(); await tick();
  assert.equal(stats.starts.length, 3, 'navigation still plays with card sound muted');
  sound.setInterfaceSound(false); assert.equal(stats.stops, 3);
});

test('volume scales both engines and updates active gains without compounding', async t => {
  const { sound, stats } = await fixture(t);
  sound.setSoundVolume(50);
  sound.playPageTurn(); sound.playGachaPackOpen(); await tick();
  const levels = () => stats.starts.map(source => source.gain.value).sort((a, b) => a - b);
  assert.deepEqual(levels(), [0.28, 0.3]);
  sound.setSoundVolume(25); assert.deepEqual(levels(), [0.14, 0.15]);
  sound.setSoundVolume(100); assert.deepEqual(levels(), [0.56, 0.6]);
  sound.setSoundVolume(0); assert.equal(stats.stops, 2); assert.deepEqual(levels(), [0, 0]);
  sound.playPageTurn(); sound.playGachaPackOpen(); await tick(); assert.equal(stats.starts.length, 2);
  assert.equal(sound.soundSettings.interfaceEnabled, true); assert.equal(sound.soundSettings.cardEnabled, true);
});

test('zero volume stays silent without opening devices and cancels pending sounds even if restored', async t => {
  let finish;
  const loading = new Promise(resolve => { finish = resolve; });
  const { sound, stats } = await fixture(t, { response: async () => { await loading; return new Response('audio'); } });
  sound.setSoundVolume(0); sound.playPageTurn(); sound.playGachaPackOpen();
  assert.equal(stats.contexts, 0);
  sound.setSoundVolume(100); sound.playPageTurn(); sound.playGachaPackOpen();
  sound.setSoundVolume(0); sound.setSoundVolume(50); finish(); await tick();
  assert.equal(stats.starts.length, 0, 'old pending effects cannot leak through after unmuting');
  sound.playPageTurn(); sound.playGachaPackOpen(); await tick();
  assert.equal(stats.starts.length, 2, 'new actions use the already cached sounds');
});
