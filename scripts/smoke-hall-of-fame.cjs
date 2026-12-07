// Real Electron UI regression against the built desktop bundle and bundled official hall snapshot.
// pnpm build:desktop; node scripts/smoke-desktop.mjs scripts/smoke-hall-of-fame.cjs
const { app, BrowserWindow, ipcMain } = require('electron');
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, mkdirSync, existsSync } = require('node:fs');
const { resolve, join, extname, sep } = require('node:path');
const assert = require('node:assert/strict');

const output = resolve('.cache/hall-of-fame-smoke');
const screenshots = join(output, 'screenshots');
const distribution = resolve(process.env.HALL_TEST_DIST || 'dist-desktop');
const hall = JSON.parse(readFileSync('src/data/hall-of-fame.json', 'utf8'));
const snapshot = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
mkdirSync(screenshots, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [], measurements = [], rendererErrors = [], blockedExternal = [], imageRequests = [];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2', '.wav': 'audio/wav' };
let win, server, base, finished = false;
const pause = ms => new Promise(done => setTimeout(done, ms));
const watchdog = setTimeout(() => finish(1, 'Hall of fame smoke timed out'), 120000);
const js = code => win.webContents.executeJavaScript(code, true);

async function wait(condition) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await js(condition)) return;
    await pause(50);
  }
  throw Error(`UI condition timed out: ${condition}`);
}
async function click(selector) {
  const position = await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) throw Error('Missing enabled control'); el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...position, button: 'left', buttons: 1, clickCount: 1 });
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...position, button: 'left', buttons: 0, clickCount: 1 });
}
async function nativeKey(key, code = key, windowsVirtualKeyCode) {
  const details = { key, code, ...(windowsVirtualKeyCode ? { windowsVirtualKeyCode } : {}) };
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', ...details, ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...details });
}
async function setSearch(value) {
  await js(`(() => { const el=document.querySelector('.hall-search input');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await pause(60);
}
async function setSort(value) {
  await js(`(() => { const el=document.querySelector('.hall-sort select');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await pause(60);
}
const slugs = () => js("[...document.querySelectorAll('.champion-card')].map(el=>el.dataset.champion)");

async function geometry(label, selector) {
  const value = await js(`(() => { const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,viewport:{width:innerWidth,height:innerHeight}}; })()`);
  measurements.push({ label, ...value });
  assert.ok(value.x >= -1 && value.y >= -1 && value.x + value.width <= value.viewport.width + 1 && value.y + value.height <= value.viewport.height + 1, `${label}: container stays in viewport`);
  assert.ok(value.scrollWidth <= value.clientWidth + 1, `${label}: no horizontal overflow`);
}
async function shot(name) {
  await win.webContents.capturePage(undefined, { stayHidden: true });
  await pause(80);
  writeFileSync(join(screenshots, `${name}.png`), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
}

async function run() {
  await win.loadURL(`${base}?page=profile`);
  await wait("document.querySelector('.main h1')?.textContent==='介绍' && !document.querySelector('.main[inert]')");
  await js("[...document.querySelectorAll('.tabs button')].find(b=>b.textContent.trim()==='名人堂').click()");
  await wait("document.querySelectorAll('.champion-card').length===36");
  assert.deepEqual(await slugs(), [...hall.champions].sort((a, b) => a.titleYears[0] - b.titleYears[0]).map(c => c.slug));
  assert.match(await js("document.querySelector('.hall-intro').textContent"), /1950–2026/);
  checks.push('All 36 official champions appear in first-title order, spanning 1950–2026.');

  const paths = hall.champions.flatMap(champion => champion.images.map(image => image.path));
  const decoded = await js(`Promise.all(${JSON.stringify(paths)}.map(async path=>{const image=new Image();image.src=path;await image.decode();return {path,width:image.naturalWidth,height:image.naturalHeight};}))`);
  assert.equal(decoded.length, 108);
  assert.ok(decoded.every(image => image.width > 0 && image.height > 0));
  checks.push('All 108 bundled official photographs successfully decode in Chromium with network requests restricted to localhost.');

  for (const [query, expected] of [['方吉奥', 'juan-manuel-fangio'], ['LEWIS HAMILTON', 'lewis-hamilton'], ['1955', 'juan-manuel-fangio'], ['2026', 'kimi-antonelli']]) {
    await setSearch(query);
    assert.deepEqual(await slugs(), [expected], `Search ${query}`);
  }
  await setSearch('不存在的冠军');
  assert.equal((await slugs()).length, 0);
  assert.match(await js("document.querySelector('.hall-empty').textContent"), /没有找到/);
  await setSearch('');
  assert.equal((await slugs()).length, 36);
  checks.push('Chinese and case-insensitive English names, championship years and empty results filter correctly; clearing restores all champions.');

  await setSort('titles');
  assert.deepEqual((await slugs()).slice(0, 3), ['michael-schumacher', 'lewis-hamilton', 'juan-manuel-fangio']);
  await setSort('latest');
  assert.deepEqual((await slugs()).slice(0, 3), ['kimi-antonelli', 'lando-norris', 'max-verstappen']);
  await setSort('first');
  assert.equal((await slugs())[0], 'nino-farina');
  checks.push('Title-count and latest-title sorting match the source data, with deterministic ordering for tied title counts.');

  for (const [width, height] of [[1280, 860], [1024, 768]]) {
    win.setContentSize(width, height);
    await pause(100);
    await geometry(`hall-${width}`, '.hall');
    await geometry(`tools-${width}`, '.hall-tools');
    await geometry(`list-${width}`, '.hall-scroll');
    await shot(`hall-${width}`);

    await click('[data-champion="nino-farina"]');
    await wait("document.querySelector('.champion-dialog')?.open");
    assert.equal(await js("document.querySelector('.champion-dialog h2').textContent"), 'Nino Farina');
    assert.equal(await js("document.querySelectorAll('.champion-gallery button').length"), 3);
    assert.deepEqual(await js("[...document.querySelectorAll('.champion-biography p')].map(el=>el.textContent)"), hall.champions[0].biography);
    assert.equal(await js("document.querySelectorAll('.hall a,.champion-source a').length"),0,'removed official biography and hall links');
    await geometry(`detail-${width}`, '.champion-dialog');
    await shot(`detail-${width}`);
    await click('.champion-gallery button.hero');
    await wait("document.querySelector('.champion-photo-dialog')?.open && document.querySelector('.full-photo img')?.naturalWidth>0");
    assert.ok(await js("document.querySelector('.champion-dialog').open"), 'parent dialog remains open while photo is enlarged');
    assert.equal(await js("new URL(document.querySelector('.full-photo img').src).pathname"), hall.champions[0].images[0].path);
    await geometry(`photo-${width}`, '.champion-photo-dialog');
    await shot(`photo-${width}`);
    await nativeKey('Escape', 'Escape', 27);
    await wait("!document.querySelector('.champion-photo-dialog').open");
    assert.equal(await js("document.activeElement===document.querySelector('.champion-gallery button.hero')"), true, 'Escape restores focus to image opener');
    assert.equal(await js("document.querySelector('.champion-dialog').open"), true, 'Escape closes only the top dialog');
    await nativeKey('Escape', 'Escape', 27);
    await wait("!document.querySelector('.champion-dialog').open");
    assert.equal(await js("document.activeElement?.dataset.champion"), 'nino-farina', 'Escape restores focus to champion card');
  }
  checks.push('At 1280×860 and 1024×768 the list, tools, detail and photo dialogs fit without horizontal overflow; native Escape closes only the active dialog and restores focus at both levels.');

  await setSearch('2026');
  await click('[data-champion="kimi-antonelli"]');
  await wait("document.querySelector('.champion-dialog')?.open");
  assert.equal(await js("document.querySelector('.champion-dialog h2').textContent"), 'Kimi Antonelli');
  assert.match(await js("document.querySelector('.title-record').textContent"), /2026/);
  await click('[aria-label="关闭名人堂详情"]');
  await wait("!document.querySelector('.champion-dialog').open");
  assert.equal(await js("document.activeElement?.dataset.champion"), 'kimi-antonelli');
  await nativeKey('Enter', 'Enter', 13);
  await wait("document.querySelector('.champion-dialog')?.open");
  await click('.champion-gallery button.hero');
  await wait("document.querySelector('.champion-photo-dialog')?.open");
  await click('[aria-label="关闭名人堂图片"]');
  await wait("!document.querySelector('.champion-photo-dialog').open");
  assert.equal(await js("document.activeElement===document.querySelector('.champion-gallery button.hero')"), true);
  await click('[aria-label="关闭名人堂详情"]');
  checks.push('The 2026 champion opens with the correct year; close buttons and native Enter activation preserve keyboard navigation and opener focus.');
  assert.deepEqual(rendererErrors, [], 'Unexpected renderer errors');
}

async function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  if (error && win && !win.isDestroyed()) await Promise.race([shot('failure').catch(() => {}), pause(2000)]);
  writeFileSync(join(output, 'report.json'), JSON.stringify({ passed: code === 0, distribution, data: 'Bundled official hall-of-fame snapshot; no synthetic champions or photographs', championCount: hall.champions.length, photographCount: hall.champions.flatMap(c => c.images).length, checks, measurements, imageRequests, rendererErrors, blockedExternal, error }, null, 2));
  if (win && !win.isDestroyed()) win.destroy();
  server?.close();
  app.exit(code);
}

app.whenReady().then(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(data)); };
    if (url.pathname === '/f1/data' || url.pathname === '/f1/sync') { json(snapshot); return; }
    if (url.pathname === '/f1/check') { json({data:snapshot,changed:false,offline:false}); return; }
    if (url.pathname === '/f1/circuit') { json({ name: '', city: '', country: '' }); return; }
    if (url.pathname.startsWith('/f1/')) { json({ ok: true, status: 200 }); return; }
    if (url.pathname.startsWith('/api/')) { res.statusCode = 503; json({ error: 'Offline local UI test' }); return; }
    const file = resolve(distribution, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(distribution + sep) || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
    if (url.pathname.startsWith('/hall-of-fame/')) imageRequests.push(url.pathname);
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}/`;
  ipcMain.handle('win:when-visible', () => {});
  ipcMain.handle('win:is-maximized', () => false);
  win = new BrowserWindow({ width: 1280, height: 860, useContentSize: true, show: false, frame: false, webPreferences: { preload: resolve('electron/preload.cjs'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setAudioMuted(true);
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, done) => {
    const external = new URL(details.url).origin !== new URL(base).origin;
    if (external) blockedExternal.push({ url: details.url, type: details.resourceType });
    done({ cancel: external });
  });
  win.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => { if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) rendererErrors.push(details.message); });
  await win.loadURL('about:blank');
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.webContents.debugger.sendCommand('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' });
  try { await run(); await finish(0); } catch (error) { await finish(1, String(error.stack || error)); }
}).catch(error => finish(1, String(error.stack || error)));
