// Uses production frontend assets with an isolated profile and muted output.
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
const { mkdirSync, readFileSync, writeFileSync, existsSync } = require('node:fs');
const { resolve, join, extname, sep } = require('node:path');
const assert = require('node:assert/strict');
const out = resolve('.cache/page-turn-sound');
mkdirSync(out, { recursive: true });
app.setPath('userData', join(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
protocol.registerSchemesAsPrivileged([{ scheme: 'ovp', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const checks = [];
let window, finishing = false;
const timeout = setTimeout(() => finish(1, 'timeout'), 60000);
function finish(code, error) {
  if (finishing) return;
  finishing = true; clearTimeout(timeout);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, error }, null, 2));
  if (window && !window.isDestroyed()) window.destroy();
  app.exit(code);
}
const js = code => window.webContents.executeJavaScript(code, true);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(code) {
  for (let i = 0; i < 100; i++) { if (await js(code)) return; await sleep(50); }
  throw Error('Timed out: ' + code);
}
const snapshot = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
const instrumentation = `<script>
window.soundStats = { contexts: 0, starts: 0, decodes: 0, duration: 0 };
const NativeAudioContext = window.AudioContext;
window.AudioContext = class extends NativeAudioContext {
  constructor(...args) { super(...args); window.soundStats.contexts++; }
  async decodeAudioData(...args) {
    const buffer = await super.decodeAudioData(...args);
    window.soundStats.decodes++; window.soundStats.duration = buffer.duration;
    return buffer;
  }
  createBufferSource() {
    const source = super.createBufferSource();
    const start = source.start.bind(source);
    source.start = (...args) => { window.soundStats.starts++; return start(...args); };
    return source;
  }
};
</script>`;
app.whenReady().then(async () => {
  ipcMain.handle('win:when-visible', () => {});
  const root = resolve(process.env.OVP_TEST_DIST || 'dist');
  const serve = request => {
    const url = new URL(request.url);
    if (url.pathname === '/f1/data') return Response.json(snapshot);
    if (url.pathname === '/f1/status') return Response.json({ ok: true });
    if (url.pathname === '/api/state') return Response.json({ now: Date.now(), user: null, points: 0, season: 2026, seasons: [2026], rounds: [], leaderboard: [] });
    const path = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(root + sep) || !existsSync(path)) return new Response('not found', { status: 404 });
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wav': 'audio/wav' };
    let data = readFileSync(path);
    if (extname(path) === '.html') data = Buffer.from(data.toString('utf8').replace('</head>', instrumentation + '</head>'));
    return new Response(data, { headers: { 'Content-Type': mime[extname(path)] || 'application/octet-stream' } });
  };
  window = new BrowserWindow({ show: false, width: 1280, height: 900,
    webPreferences: { preload: resolve('electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false, partition: 'sound-smoke' } });
  window.webContents.session.protocol.handle('ovp', serve);
  window.webContents.setAudioMuted(true);
  const nav = label => js(`document.querySelector('nav[aria-label="主导航"] button[aria-label="${label}"]').click()`);
  const ready = () => wait(`!!document.querySelector('nav[aria-label="主导航"]') && !document.querySelector('.main[inert]')`);
  try {
    await window.loadURL('ovp://app/?page=schedule'); await ready();
    assert.deepEqual(await js('window.soundStats'), { contexts: 0, starts: 0, decodes: 0, duration: 0 });
    await nav('日程'); assert.equal((await js('window.soundStats')).starts, 0);
    await nav('设置'); await wait(`!!document.querySelector('#page-turn-sound')`);
    await wait('window.soundStats.starts === 1');
    const decoded = await js('window.soundStats');
    assert.equal(decoded.decodes, 1);
    assert.ok(decoded.duration >= 0.3 && decoded.duration <= 1.2);
    assert.equal(await js(`document.querySelector('label[for="page-turn-sound"]').textContent`), '进站换胎音效');
    assert.equal(await js(`document.querySelector('#page-turn-sound').checked`), true);
    await nav('设置'); assert.equal((await js('window.soundStats')).starts, 1);
    checks.push('startup is silent; changing sidebar section plays once and reselecting it is silent');
    await js(`document.querySelector('#page-turn-sound').click()`);
    assert.equal((await js('window.soundStats')).starts, 1);
    await nav('日程'); assert.equal((await js('window.soundStats')).starts, 1);
    await window.loadURL('ovp://app/?page=settings'); await ready();
    await wait(`!!document.querySelector('#page-turn-sound')`);
    assert.equal(await js(`document.querySelector('#page-turn-sound').checked`), false);
    await nav('日程'); assert.deepEqual(await js('window.soundStats'), { contexts: 0, starts: 0, decodes: 0, duration: 0 });
    checks.push('turning sound off persists after reload and navigation never creates an audio context');
    await nav('设置'); await wait(`!!document.querySelector('#page-turn-sound')`);
    await js(`document.querySelector('#page-turn-sound').click()`);
    assert.deepEqual(await js('window.soundStats'), { contexts: 0, starts: 0, decodes: 0, duration: 0 });
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))`);
    await wait('window.soundStats.starts === 1');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))`);
    assert.equal((await js('window.soundStats')).starts, 1);
    await nav('设置'); await wait(`!!document.querySelector('#page-turn-sound')`);
    await wait('window.soundStats.starts === 2');
    assert.equal((await js('window.soundStats')).contexts, 1);
    assert.equal((await js('window.soundStats')).decodes, 1);
    checks.push('bundled wheel-gun WAV decodes offline; reenabling is silent, keyboard plays once, and decoded audio is reused');
    await window.webContents.capturePage(); await sleep(150);
    writeFileSync(join(out, 'settings.png'), (await window.webContents.capturePage()).toPNG());
    finish(0);
  } catch (error) { finish(1, error.stack); }
}).catch(error => finish(1, error.stack));
