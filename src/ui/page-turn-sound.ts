import { reactive, watch } from 'vue';
import { soundSettings, setInterfaceSound } from '../stores/sound';
import pitStopUrl from '../assets/audio/pit-stop.wav?url';

export const pageTurnSound = reactive({ get enabled() { return soundSettings.interfaceEnabled; } });
const audible = () => soundSettings.interfaceEnabled && soundSettings.volume > 0;

let context: AudioContext | undefined;
let buffer: AudioBuffer | undefined;
let bytes: ArrayBuffer | undefined;
let loading: Promise<ArrayBuffer> | undefined;
let decoding: { audio: AudioContext; promise: Promise<AudioBuffer> } | undefined;
let voice: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
let request = 0;

function loadBytes(): Promise<ArrayBuffer> {
  if (bytes) return Promise.resolve(bytes);
  if (loading) return loading;
  loading = fetch(pitStopUrl, { signal: AbortSignal.timeout(3000) })
    .then(response => {
      if (!response.ok) throw new Error('Navigation sound is unavailable');
      return response.arrayBuffer();
    }).then(value => { bytes = value; return value; })
    .finally(() => { loading = undefined; });
  return loading;
}

/** Load the bundled recording without opening an audio device or playing anything. */
export function preloadPageTurnSound(): void {
  if (audible()) void loadBytes().catch(() => {});
}

function decode(audio: AudioContext): Promise<AudioBuffer> {
  if (buffer && context === audio) return Promise.resolve(buffer);
  if (decoding?.audio === audio) return decoding.promise;
  const promise = loadBytes().then(value => audio.decodeAudioData(value.slice(0))).then(value => {
    if (context === audio) buffer = value;
    return value;
  }).finally(() => { if (decoding?.audio === audio) decoding = undefined; });
  decoding = { audio, promise };
  return promise;
}

function stopVoice() {
  if (!voice || !context) return;
  const previous = voice;
  voice = undefined;
  const now = context.currentTime;
  previous.gain.gain.cancelScheduledValues(now);
  previous.gain.gain.setValueAtTime(previous.gain.gain.value, now);
  previous.gain.gain.linearRampToValueAtTime(0, now + 0.008);
  try { previous.source.stop(now + 0.01); } catch { /* A finished source is already silent. */ }
}

export function setPageTurnSound(enabled: boolean): void {
  setInterfaceSound(enabled);
}

watch([() => soundSettings.interfaceEnabled, () => soundSettings.volume], () => {
  if (!audible()) { request++; stopVoice(); }
  else if (voice && context) {
    const now = context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0.6 * soundSettings.volume / 100, now + 0.012);
  }
}, { flush: 'sync' });

export function playPageTurn(): void {
  if (!audible()) return;
  const current = ++request;
  const started = performance.now();
  try {
    if (!context || context.state === 'closed') {
      context = new AudioContext();
      buffer = undefined;
    }
    const audio = context;
    stopVoice();
    const start = () => {
      if (current !== request || !audible() || context !== audio || audio.state !== 'running' || performance.now() - started > 500) return;
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = buffer!;
      gain.gain.value = 0.6 * soundSettings.volume / 100;
      source.connect(gain); gain.connect(audio.destination);
      const playing = { source, gain };
      voice = playing;
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (voice === playing) voice = undefined;
      };
      source.start();
    };
    // Resume in the original user gesture, before asynchronous loading or decoding.
    if (buffer && audio.state === 'running') start();
    else {
      const resumed = audio.state === 'suspended' ? audio.resume() : Promise.resolve();
      void Promise.all([resumed, decode(audio)]).then(start).catch(() => {});
    }
  } catch { /* Audio must never prevent navigation. */ }
}
