import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const compiled = await build({
  entryPoints: ['src/ui/page-turn-sound.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'sound-url', setup(plugin) {
    plugin.onResolve({ filter: /pit-stop\.wav\?url$/ }, () => ({ path: '/assets/pit-stop.wav', namespace: 'sound-url' }));
    plugin.onLoad({ filter: /.*/, namespace: 'sound-url' }, () => ({ contents: 'export default "/assets/pit-stop.wav"' }));
  } }],
});
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64');
const tick = () => new Promise(resolve => setImmediate(resolve));
let instance = 0;

async function fixture(t, fetchImpl = async () => Response.json({ audio: true })) {
  const stats = { contexts: 0, resumes: 0, decodes: 0, fetches: 0, starts: 0, stops: 0, gains: [], saved: '' };
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (...args) => { stats.fetches++; return fetchImpl(...args); });
  const oldAudio = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class {
    state = 'suspended'; currentTime = 1; destination = {};
    constructor() { stats.contexts++; }
    async resume() { stats.resumes++; this.state = 'running'; }
    async decodeAudioData(bytes) { assert.ok(bytes.byteLength); stats.decodes++; return { duration: 0.8 }; }
    createBufferSource() { return { connect() {}, disconnect() {}, start() { stats.starts++; }, stop() { stats.stops++; } }; }
    createGain() { const gain = { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} }; stats.gains.push(gain); return { gain, connect() {}, disconnect() {} }; }
  } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: (_key, value) => { stats.saved = value; } } });
  t.after(() => {
    if (oldAudio) Object.defineProperty(globalThis, 'AudioContext', oldAudio); else delete globalThis.AudioContext;
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage); else delete globalThis.localStorage;
  });
  return { sound: await import(moduleUrl + '#' + ++instance), stats, clock: value => { now = value; } };
}

test('bundled wrench recording is short, audible PCM with faded edges and headroom', () => {
  const wav = readFileSync('src/assets/audio/pit-stop.wav');
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  let format, pcm;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const id = wav.toString('ascii', offset, offset + 4), size = wav.readUInt32LE(offset + 4);
    const chunk = wav.subarray(offset + 8, offset + 8 + size);
    if (id === 'fmt ') format = chunk;
    if (id === 'data') pcm = chunk;
    offset += 8 + size + size % 2;
  }
  assert.ok(format && pcm);
  assert.equal(format.readUInt16LE(0), 1);
  assert.equal(format.readUInt16LE(2), 1);
  assert.equal(format.readUInt16LE(14), 16);
  const rate = format.readUInt32LE(4), duration = pcm.length / 2 / rate;
  assert.ok(duration >= 0.3 && duration <= 1.2, `duration ${duration}`);
  let peak = 0, energy = 0;
  for (let i = 0; i < pcm.length; i += 2) { const sample = pcm.readInt16LE(i) / 32768; peak = Math.max(peak, Math.abs(sample)); energy += sample * sample; }
  assert.ok(peak > 0.1 && peak < 0.8, `peak ${peak}`);
  assert.ok(Math.sqrt(energy / (pcm.length / 2)) > 0.01);
  assert.ok(Math.abs(pcm.readInt16LE(0)) < 100);
  assert.ok(Math.abs(pcm.readInt16LE(pcm.length - 2)) < 100);
});

test('preloading is silent; navigation reuses decoded audio and replaces the previous voice', async t => {
  const { sound, stats } = await fixture(t);
  sound.preloadPageTurnSound(); sound.preloadPageTurnSound(); await tick();
  assert.equal(stats.fetches, 1); assert.equal(stats.contexts, 0); assert.equal(stats.starts, 0);
  sound.playPageTurn(); sound.playPageTurn();
  assert.equal(stats.resumes, 1, 'audio is unlocked in the input handler');
  await tick();
  assert.equal(stats.contexts, 1); assert.equal(stats.decodes, 1); assert.equal(stats.starts, 1, 'only latest pending click plays');
  assert.equal(stats.gains[0].value, 0.6);
  sound.playPageTurn();
  assert.equal(stats.starts, 2); assert.equal(stats.stops, 1);
  sound.setPageTurnSound(false); sound.playPageTurn();
  assert.equal(stats.stops, 2); assert.equal(stats.starts, 2); assert.equal(stats.saved, 'false');
  sound.setPageTurnSound(true);
  assert.equal(stats.starts, 2, 'enabling stays silent');
});

test('muting or a slow asset prevents delayed playback; cached audio works on the next click', async t => {
  let resolveAsset;
  const asset = new Promise(resolve => { resolveAsset = resolve; });
  const { sound, stats, clock } = await fixture(t, () => asset);
  sound.playPageTurn(); clock(700);
  resolveAsset(Response.json({ audio: true })); await tick();
  assert.equal(stats.starts, 0, 'a sound more than 500ms late is discarded');
  sound.playPageTurn(); assert.equal(stats.starts, 1);
  sound.setPageTurnSound(false); sound.playPageTurn(); assert.equal(stats.starts, 1);
  assert.equal(stats.fetches, 1);
});

test('muting during load cancels pending sound', async t => {
  let resolveAsset;
  const { sound, stats } = await fixture(t, () => new Promise(resolve => { resolveAsset = resolve; }));
  sound.playPageTurn(); sound.setPageTurnSound(false);
  resolveAsset(Response.json({ audio: true })); await tick();
  assert.equal(stats.starts, 0);
  sound.setPageTurnSound(true); sound.playPageTurn(); assert.equal(stats.starts, 1);
});

test('failed asset fetch is silent and a later navigation can retry', async t => {
  let online = false;
  const { sound, stats } = await fixture(t, async () => new Response(online ? 'audio' : 'missing', { status: online ? 200 : 404 }));
  assert.doesNotThrow(() => sound.playPageTurn()); await tick();
  assert.equal(stats.starts, 0);
  online = true; sound.playPageTurn(); await tick();
  assert.equal(stats.starts, 1); assert.equal(stats.fetches, 2);
});
