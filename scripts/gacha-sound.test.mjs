import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const compiled = await build({
  stdin: { contents: "export * from './src/ui/gacha-sound'; export * from './src/stores/sound';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'sound-fixture', setup(plugin) {
    plugin.onResolve({ filter: /\.m4a\?url$/ }, args => ({ path: args.path, namespace: 'sound-url' }));
    plugin.onLoad({ filter: /.*/, namespace: 'sound-url' }, args => ({ contents: `export default ${JSON.stringify('/audio/' + args.path.split('/').at(-1).replace('?url', ''))}` }));
  } }],
});
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64');
const tick = () => new Promise(resolve => setImmediate(resolve));
let instance = 0;

async function fixture(t, response = async () => new Response('audio')) {
  const stats = { contexts: 0, resumes: 0, fetches: 0, decodes: 0, starts: [], stops: 0 };
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (...args) => { stats.fetches++; return response(...args); });
  const oldAudio = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } });
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class {
    state = 'suspended'; currentTime = 1; destination = {};
    constructor() { stats.contexts++; }
    async resume() { stats.resumes++; this.state = 'running'; }
    async decodeAudioData(bytes) { assert.ok(bytes.byteLength); stats.decodes++; return { duration: 0.5 }; }
    createDynamicsCompressor() { return { threshold: { value: 0 }, ratio: { value: 0 }, connect() {} }; }
    createBufferSource() {
      const source = { playbackRate: { value: 1 }, connect(node) { source.gain = node.gain; }, disconnect() {}, start() { stats.starts.push({ gain: source.gain.value, rate: source.playbackRate.value }); }, stop() { stats.stops++; } };
      return source;
    }
    createGain() { return { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  } });
  t.after(() => {
    if (oldAudio) Object.defineProperty(globalThis, 'AudioContext', oldAudio); else delete globalThis.AudioContext;
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage); else delete globalThis.localStorage;
  });
  const sound = await import(moduleUrl + '#' + ++instance);
  return { sound, stats, clock: value => { now = value; } };
}

test('all eight bundled physical card recordings are valid AAC MP4 containers', () => {
  for (const name of ['pack-open', 'flip-1', 'flip-2', 'flip-3', 'flip-4', 'slide-1', 'slide-2', 'slide-3']) {
    const bytes = readFileSync(`src/assets/audio/gacha/${name}.m4a`);
    assert.equal(bytes.toString('ascii', 4, 8), 'ftyp', name);
    assert.ok(bytes.includes(Buffer.from('mp4a')), `${name} contains AAC audio`);
    assert.ok(bytes.length > 10000 && bytes.length < 40000, name);
  }
});

test('preload stays silent; gesture unlocks audio and flip variants overlap with quieter ripple', async t => {
  const { sound, stats } = await fixture(t);
  sound.preloadGachaSounds(); sound.preloadGachaSounds(); await tick();
  assert.equal(stats.fetches, 8); assert.equal(stats.contexts, 0); assert.equal(stats.starts.length, 0);
  sound.wakeGachaAudio(); assert.equal(stats.resumes, 1); await tick();
  sound.playGachaPackOpen(); sound.playGachaFlip(); sound.playGachaFlip(true); sound.playGachaSlide(); await tick();
  assert.equal(stats.contexts, 1); assert.equal(stats.decodes, 8); assert.equal(stats.fetches, 8);
  assert.deepEqual(stats.starts.map(value => value.gain), [0.56, 0.49, 0.28, 0.42]);
  assert.ok(stats.starts[1].rate >= 0.96 && stats.starts[1].rate <= 1.04);
  assert.ok(stats.starts[2].rate >= 0.96 && stats.starts[2].rate <= 1.04);
  assert.equal(stats.stops, 0, 'the 70ms ripple can overlap naturally');
  sound.stopGachaSounds(); assert.equal(stats.stops, 4);
});

test('closing cancels pending audio; the next scene can use already decoded recordings', async t => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const { sound, stats } = await fixture(t, async () => { await pending; return new Response('audio'); });
  sound.playGachaFlip(); sound.stopGachaSounds(); resolve(); await tick();
  assert.equal(stats.starts.length, 0);
  sound.playGachaFlip(); await tick(); assert.equal(stats.starts.length, 1);
});

test('late audio never interrupts animation or plays after its beat', async t => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const { sound, stats, clock } = await fixture(t, async () => { await pending; return new Response('audio'); });
  sound.playGachaPackOpen(); clock(400); resolve(); await tick();
  assert.equal(stats.starts.length, 0);
  sound.playGachaPackOpen(); await tick(); assert.equal(stats.starts.length, 1);
});

test('the card sound preference cancels loading and active card recordings immediately', async t => {
  const { sound, stats } = await fixture(t);
  sound.playGachaPackOpen(); sound.setCardSound(false); await tick();
  assert.equal(stats.starts.length, 0);
  sound.playGachaFlip(); await tick(); assert.equal(stats.starts.length, 0);
  sound.setCardSound(true); sound.playGachaFlip(); await tick(); assert.equal(stats.starts.length, 1);
  sound.setCardSound(false); assert.equal(stats.stops, 1);
  sound.setCardSound(true); await tick(); assert.equal(stats.starts.length, 1, 'enabling remains silent');
});

test('a failed asset stays silent and can retry successfully on a later draw', async t => {
  let online = false;
  const { sound, stats } = await fixture(t, async () => new Response(online ? 'audio' : 'missing', { status: online ? 200 : 404 }));
  assert.doesNotThrow(() => sound.playGachaPackOpen()); await tick(); assert.equal(stats.starts.length, 0);
  online = true; sound.playGachaPackOpen(); await tick(); assert.equal(stats.starts.length, 1);
});
