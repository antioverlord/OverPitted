import { watch } from 'vue';
import { soundSettings } from '../stores/sound';
import packUrl from '../assets/audio/gacha/pack-open.m4a?url';
import flip1Url from '../assets/audio/gacha/flip-1.m4a?url';
import flip2Url from '../assets/audio/gacha/flip-2.m4a?url';
import flip3Url from '../assets/audio/gacha/flip-3.m4a?url';
import flip4Url from '../assets/audio/gacha/flip-4.m4a?url';
import slide1Url from '../assets/audio/gacha/slide-1.m4a?url';
import slide2Url from '../assets/audio/gacha/slide-2.m4a?url';
import slide3Url from '../assets/audio/gacha/slide-3.m4a?url';

const urls = { pack: packUrl, flip1: flip1Url, flip2: flip2Url, flip3: flip3Url, flip4: flip4Url, slide1: slide1Url, slide2: slide2Url, slide3: slide3Url };
type Sound = keyof typeof urls;
type Voice = { source: AudioBufferSourceNode; gain: GainNode; baseVolume: number };
const audible = () => soundSettings.cardEnabled && soundSettings.volume > 0;
const names = Object.keys(urls) as Sound[];
const raw = new Map<Sound, Promise<ArrayBuffer>>();
const decoded = new Map<Sound, Promise<AudioBuffer>>();
const voices = new Set<Voice>();
let context: AudioContext | undefined;
let output: AudioNode | undefined;
let generation = 0;

function bytes(name: Sound): Promise<ArrayBuffer> {
  let loading = raw.get(name);
  if (!loading) {
    loading = fetch(urls[name], { signal: AbortSignal.timeout(4000) })
      .then(response => {
        if (!response.ok) throw new Error('Card sound is unavailable');
        return response.arrayBuffer();
      }).catch(error => { raw.delete(name); throw error; });
    raw.set(name, loading);
  }
  return loading;
}

function decode(audio: AudioContext, name: Sound): Promise<AudioBuffer> {
  let loading = decoded.get(name);
  if (!loading) {
    loading = bytes(name).then(value => audio.decodeAudioData(value.slice(0)))
      .catch(error => { if (context === audio) decoded.delete(name); throw error; });
    decoded.set(name, loading);
  }
  return loading;
}

/** Fetch bundled recordings silently before a draw. No audio device is opened. */
export function preloadGachaSounds(): void {
  if (audible()) for (const name of names) void bytes(name).catch(() => {});
}

/** Call in the draw/flip input handler so later animation beats can use the unlocked output. */
export function wakeGachaAudio(): void {
  if (!audible()) return;
  try {
    if (!context || context.state === 'closed') {
      context = new AudioContext();
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.ratio.value = 8;
      limiter.connect(context.destination);
      output = limiter;
      decoded.clear();
    }
    const audio = context;
    // Resume before any asynchronous fetch or decode can consume the user gesture.
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    for (const name of names) void decode(audio, name).catch(() => {});
  } catch { /* An unavailable audio device must never interrupt the draw. */ }
}

function release(voice: Voice, fade: boolean): void {
  voices.delete(voice);
  if (fade && context) {
    const now = context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + 0.008);
    try { voice.source.stop(now + 0.01); } catch { /* Already finished. */ }
  } else {
    voice.source.disconnect();
    voice.gain.disconnect();
  }
}

/** Cancel pending beats and fade active recordings when the scene closes or sound is muted. */
export function stopGachaSounds(): void {
  generation++;
  for (const voice of [...voices]) release(voice, true);
}

watch([() => soundSettings.cardEnabled, () => soundSettings.volume], () => {
  if (!audible()) stopGachaSounds();
  else if (context) {
    const now = context.currentTime;
    for (const voice of voices) {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(voice.baseVolume * soundSettings.volume / 100, now + 0.012);
    }
  }
}, { flush: 'sync' });

function play(name: Sound, volume: number, rate = 1): void {
  if (!audible()) return;
  wakeGachaAudio();
  const audio = context;
  if (!audio) return;
  const mine = generation;
  const asked = performance.now();
  void decode(audio, name).then(buffer => {
    // A late decode is discarded, so it cannot sound after its card has already settled.
    if (mine !== generation || !audible() || audio !== context || audio.state !== 'running' || performance.now() - asked > 250) return;
    if (voices.size >= 16) release(voices.values().next().value!, true);
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    gain.gain.value = volume * soundSettings.volume / 100;
    source.connect(gain); gain.connect(output ?? audio.destination);
    const voice = { source, gain, baseVolume: volume };
    voices.add(voice);
    source.onended = () => release(voice, false);
    source.start();
  }).catch(() => {});
}

/** Kenney's foil packet recording, at the start of the opening sweep. */
export function playGachaPackOpen(): void { play('pack', 0.56); }

/** Four physical card takes; quieter for the quick reveal-all ripple. */
export function playGachaFlip(soft = false): void {
  const take = `flip${1 + Math.floor(Math.random() * 4)}` as Sound;
  play(take, soft ? 0.28 : 0.49, 0.96 + Math.random() * 0.08);
}

/** A card sliding from its slot into the larger view. */
export function playGachaSlide(): void {
  play(`slide${1 + Math.floor(Math.random() * 3)}` as Sound, 0.42);
}
