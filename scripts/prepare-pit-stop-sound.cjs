// Run with Electron: inspect a local recording, or trim it to a bundled navigation cue.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { resolve, dirname } = require('node:path');
const assert = require('node:assert/strict');
const input = resolve(process.argv[2] || '.cache/pit-stop-audio/impact-wrench-source.mp3');
const start = Number(process.argv[3]);
const duration = Number(process.argv[4]);
const output = resolve('src/assets/audio/pit-stop.wav');
app.setPath('userData', resolve('.cache/pit-stop-audio/profile'));
let window;
app.whenReady().then(async () => {
  window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await window.loadURL('about:blank');
  const encoded = readFileSync(input).toString('base64');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(encoded)}), c => c.charCodeAt(0));
    const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer);
    const samples = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const channel = audio.getChannelData(c);
      for (let i = 0; i < samples.length; i++) samples[i] += channel[i] / audio.numberOfChannels;
    }
    const pcm = new Uint8Array(samples.length * 2);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
    let binary = '';
    for (let i = 0; i < pcm.length; i += 16384) binary += String.fromCharCode(...pcm.subarray(i, i + 16384));
    return { sampleRate: audio.sampleRate, duration: audio.duration, pcm: btoa(binary) };
  })()`);
  const source = Buffer.from(result.pcm, 'base64');
  const sampleRate = result.sampleRate;
  const samples = Array.from({ length: source.length / 2 }, (_, i) => source.readInt16LE(i * 2) / 32768);
  const block = Math.round(sampleRate * 0.02);
  const levels = [];
  for (let at = 0; at < samples.length; at += block) {
    const part = samples.slice(at, at + block);
    levels.push({ t: at / sampleRate, rms: Math.sqrt(part.reduce((n, x) => n + x * x, 0) / part.length) });
  }
  const threshold = Math.max(...levels.map(p => p.rms)) * 0.08;
  const bursts = [];
  for (const level of levels.filter(p => p.rms >= threshold)) {
    const last = bursts.at(-1);
    if (last && level.t - last.end < 0.12) last.end = level.t + 0.02;
    else bursts.push({ start: level.t, end: level.t + 0.02 });
  }
  console.log(JSON.stringify({ sampleRate, sourceDuration: result.duration, bursts }, null, 2));
  if (Number.isFinite(start) && Number.isFinite(duration)) {
    assert.ok(start >= 0 && duration >= 0.2 && duration <= 1.5 && start + duration <= result.duration);
    const selected = samples.slice(Math.round(start * sampleRate), Math.round((start + duration) * sampleRate));
    const mean = selected.reduce((n, x) => n + x, 0) / selected.length;
    let peak = 0;
    const fadeIn = sampleRate * 0.008, fadeOut = sampleRate * 0.025;
    const processed = selected.map((x, i) => {
      const value = (x - mean) * Math.min(1, i / fadeIn, (selected.length - 1 - i) / fadeOut);
      peak = Math.max(peak, Math.abs(value));
      return value;
    });
    assert.ok(peak > 0.01);
    const gain = 0.55 / peak;
    const wav = Buffer.alloc(44 + processed.length * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(processed.length * 2, 40);
    processed.forEach((x, i) => wav.writeInt16LE(Math.round(x * gain * 32767), 44 + i * 2));
    mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, wav);
    console.log(JSON.stringify({ output, start, duration, peak: 0.55, rms: Math.sqrt(processed.reduce((n, x) => n + (x * gain) ** 2, 0) / processed.length), bytes: wav.length }));
  }
  window.destroy(); app.exit(0);
}).catch(error => { console.error(error); if (window) window.destroy(); app.exit(1); });
