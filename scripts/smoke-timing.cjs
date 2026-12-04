// Run after pnpm build:desktop:
// node scripts/smoke-desktop.mjs scripts/smoke-timing.cjs [--network]
// Uses the production main/preload bundles, isolated user data, and hidden windows.
const { app, BrowserWindow, nativeImage, session, shell } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync, symlinkSync } = require('node:fs');
const { extname, join, relative, resolve } = require('node:path');
const { createServer } = require('node:http');

const TARGET = 'https://app.formula1dashboard.com/live-timing/';
const out = resolve('.cache/timing-smoke');
const networkRequested = process.argv.includes('--network');
mkdirSync(out, { recursive: true });
const bundle = mkdtempSync(join(out, 'app-'));
if (!existsSync(resolve('dist-desktop/index.html'))) throw Error('Run pnpm build:desktop first.');
buildSync({ entryPoints: [resolve('electron/main.mjs')], outfile: join(bundle, 'main.cjs'),
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'],
  logOverride: { 'empty-import-meta': 'silent' } });
copyFileSync(resolve('electron/preload.cjs'), join(bundle, 'preload.cjs'));
symlinkSync(resolve('dist-desktop'), join(bundle, 'dist'), 'junction');
app.setPath('userData', mkdtempSync(join(out, 'profile-')));

const checks = [], measurements = [], openedUrls = [], errors = [];
let win, timingSession, fixtureLoads = 0, failRequests = false, complete = false;
let network = { requested: networkRequested, attempted: false };
const pause = ms => new Promise(done => setTimeout(done, ms));
const js = code => win.webContents.executeJavaScript(code, true);
const deadline = setTimeout(() => finish(1, 'Live timing smoke timed out'), 120000);
shell.openExternal = async url => { openedUrls.push(url); };

async function waitFor(probe, message, timeout = 12000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await probe()) return;
    await pause(50);
  }
  throw Error(message);
}
const waitDom = code => waitFor(() => js(code), 'Timed out: ' + code);
const click = label => js(`(() => {
  const el = document.querySelector('[aria-label=' + ${JSON.stringify(JSON.stringify(label))} + ']');
  if (!el || el.disabled) throw Error('Missing active control: ' + ${JSON.stringify(label)});
  el.click();
})()`);
const selectPage = label => js(`(() => {
  const el = [...document.querySelectorAll('nav[aria-label="主导航"] button')]
    .find(button => button.querySelector('.nav-label')?.textContent.trim() === ${JSON.stringify(label)});
  if (!el) throw Error('Missing navigation: ' + ${JSON.stringify(label)});
  el.click();
})()`);
const timingViews = () => win.contentView.children.filter(view => view.webContents && view.webContents !== win.webContents);
const timingView = () => timingViews()[0];
const pageSettled = () => js(`!!document.querySelector('.timing-page') && !document.querySelector('.main[inert]')`);

async function geometry(context) {
  await waitFor(() => timingView()?.getVisible(), context + ': native timing view did not become visible');
  await pause(120);
  const state = await js(`(() => {
    const rect = el => { const r = el.getBoundingClientRect(); return { x:r.x,y:r.y,width:r.width,height:r.height }; };
    const page = document.querySelector('.timing-page');
    const viewport = document.querySelector('.timing-viewport');
    return { page:rect(page), viewport:rect(viewport), window:{width:innerWidth,height:innerHeight},
      overflow:page.scrollWidth > page.clientWidth + 1,
      controls:[...page.querySelectorAll('button, a')].map(el => ({label:el.getAttribute('aria-label') || el.textContent.trim(), ...rect(el)})),
      status:document.querySelector('.timing-status')?.textContent.trim(),
      navigation:[...document.querySelectorAll('nav[aria-label="主导航"] .nav-label')].map(el => el.textContent.trim()) };
  })()`);
  const bounds = timingView().getBounds();
  assert.equal(state.overflow, false, context + ': page has horizontal overflow');
  assert.ok(state.viewport.width > 500 && state.viewport.height > 300, context + ': useful timing area is too small');
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(bounds[key] - state.viewport[key]) <= 3, `${context}: native ${key} ${bounds[key]} differs from viewport ${state.viewport[key]}`);
  }
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= state.window.width + 1 && bounds.y + bounds.height <= state.window.height + 1,
    context + ': timing view extends outside the window');
  for (const control of state.controls.filter(control => control.width && control.height)) {
    assert.ok(control.x >= -1 && control.y >= -1 && control.x + control.width <= state.window.width + 1 && control.y + control.height <= state.window.height + 1,
      context + ': control outside window: ' + control.label);
  }
  assert.equal(state.navigation[state.navigation.indexOf('直播') + 1], '实时', '实时 must directly follow 直播');
  measurements.push({ context, ...state, nativeBounds:bounds });
  return state;
}

async function screenshot(name) {
  // Capture the final appearance; native transition behavior is asserted separately below.
  await js(`document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).forEach(a => a.finish())`);
  async function capture(contents) {
    // Hidden Chromium surfaces may initially return the last composited startup frame.
    await contents.capturePage().catch(() => {});
    await pause(180);
    for (let attempt = 0; attempt < 4; attempt++) {
      try { return (await contents.capturePage()).toPNG(); }
      catch (error) { if (attempt === 3) throw error; await pause(150); }
    }
  }
  const parentImage = nativeImage.createFromBuffer(await capture(win.webContents));
  writeFileSync(join(out, name + '.png'), parentImage.toPNG());
  if (timingView() && !timingView().webContents.isDestroyed()) {
    const childImage = nativeImage.createFromBuffer(await capture(timingView().webContents));
    writeFileSync(join(out, name + '-content.png'), childImage.toPNG());
    if (timingView().getVisible()) {
      const size = parentImage.getSize(), bounds = timingView().getBounds();
      const scale = size.width / win.getContentSize()[0];
      const x = Math.round(bounds.x * scale), y = Math.round(bounds.y * scale);
      const width = Math.round(bounds.width * scale), height = Math.round(bounds.height * scale);
      const parentPixels = parentImage.toBitmap(), childPixels = childImage.resize({width, height}).toBitmap();
      for (let row = 0; row < height && y + row < size.height; row++) {
        childPixels.copy(parentPixels, ((y + row) * size.width + x) * 4, row * width * 4, (row + 1) * width * 4);
      }
      writeFileSync(join(out, name + '-composite.png'), nativeImage.createFromBitmap(parentPixels, size).toPNG());
    }
  }
}

async function browserFallback() {
  const webRoot = resolve('dist');
  assert.ok(existsSync(join(webRoot, 'index.html')), 'Run pnpm build before testing the browser fallback');
  const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
    '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.woff':'font/woff'};
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = resolve(webRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (relative(webRoot, file).startsWith('..') || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end('not found'); return;
    }
    response.writeHead(200, {'content-type':mime[extname(file)] || 'application/octet-stream'}).end(readFileSync(file));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = new BrowserWindow({width:1280, height:860, show:false, webPreferences:{contextIsolation:true, nodeIntegration:false, backgroundThrottling:false}});
  const external = [];
  browser.webContents.setWindowOpenHandler(({url}) => { external.push(url); return {action:'deny'}; });
  try {
    await browser.loadURL(`http://127.0.0.1:${server.address().port}/?page=timing`);
    await waitFor(() => browser.webContents.executeJavaScript(`!!document.querySelector('.timing-page') && !document.querySelector('.main[inert]')`),
      'Browser timing fallback did not load');
    const state = await browser.webContents.executeJavaScript(`({bridge:typeof window.ovp, iframe:!!document.querySelector('iframe'),
      status:document.querySelector('.timing-status').textContent.trim(), refresh:!!document.querySelector('[aria-label="刷新实时数据"]'),
      links:[...document.querySelectorAll('.timing-page a')].map(a=>a.href), body:document.querySelector('.timing-page').textContent})`);
    assert.equal(state.bridge, 'undefined');
    assert.equal(state.iframe, false);
    assert.equal(state.refresh, false);
    assert.equal(state.status, '在浏览器中查看');
    assert.deepEqual(state.links, [TARGET, TARGET]);
    await browser.webContents.executeJavaScript(`document.querySelector('[aria-label="打开实时数据原站"]').click()`, true);
    await waitFor(() => external.includes(TARGET), 'Browser fallback did not open original site');
    await browser.webContents.executeJavaScript(`document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).forEach(a => a.finish())`);
    await browser.webContents.capturePage();
    await pause(350);
    writeFileSync(join(out, 'browser-fallback.png'), (await browser.webContents.capturePage()).toPNG());
    measurements.push({context:'browser fallback', ...state});
    checks.push('Web build without preload displays the original-site fallback, with working links and no blocked iframe');
  } finally {
    browser.destroy();
    await new Promise(done => server.close(done));
  }
}

async function finish(code, error) {
  if (complete) return;
  complete = true;
  clearTimeout(deadline);
  if (code && win && !win.isDestroyed()) {
    try { await screenshot('failure'); } catch {}
  }
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed:code === 0, checks, measurements,
    fixtureLoads, openedUrls, network, errors, error, bundle }, null, 2));
  app.exit(code);
}

app.whenReady().then(() => {
  timingSession = session.fromPartition('persist:overpitted-live-timing');
  timingSession.webRequest.onBeforeRequest({ urls:['https://app.formula1dashboard.com/*'] }, (_details, callback) => callback({ cancel:failRequests }));
  timingSession.protocol.handle('https', request => {
    if (request.url !== TARGET) return new Response('Unexpected fixture URL', { status:404 });
    fixtureLoads++;
    return new Response(`<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;background:#101117;color:#eee;font:16px system-ui}main{padding:24px}
      h1{font-size:22px}small{color:#99a0ad}table{width:100%;border-collapse:collapse;margin-top:24px}
      th,td{text-align:left;padding:14px;border-bottom:1px solid #30333c}th{color:#a0a8bb}
    </style></head><body><main><small>SMOKE TEST FIXTURE · LOAD ${fixtureLoads}</small><h1>Live Timing</h1>
    <table><thead><tr><th>POS</th><th>DRIVER</th><th>GAP</th><th>LAST LAP</th></tr></thead>
    <tbody>${Array.from({length:8}, (_, n) => `<tr><td>${n+1}</td><td>TEST ${n+1}</td><td>+${n}.000</td><td>1:30.000</td></tr>`).join('')}</tbody></table>
    </main></body></html>`, { headers:{'content-type':'text/html; charset=utf-8',
      'x-frame-options':'DENY', 'content-security-policy':"frame-ancestors 'none'"} });
  });
});

app.on('browser-window-created', (_event, created) => {
  if (win) return;
  win = created;
  let virtuallyShown = false;
  // Satisfy the production startup barrier without placing a test window on the desktop.
  win.isVisible = () => virtuallyShown;
  win.show = () => { virtuallyShown = true; win.emit('show'); };
  win.showInactive = () => { throw Error('Smoke tests must not show native windows'); };
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message', event => {
    if (event.level === 'error') errors.push(event.message);
  });
  win.webContents.once('did-finish-load', () => run().catch(error => finish(1, error.stack)));
});

async function run() {
  await waitDom(`!document.querySelector('.main[inert]') && !!document.querySelector('nav[aria-label="主导航"]')`);
  await js(`localStorage.setItem('overpitted.theme', 'f1')`);
  await win.loadURL('ovp://app/?page=timing');
  await waitFor(pageSettled, 'Timing page did not finish opening');
  await waitFor(() => timingView()?.getVisible(), 'Timing view did not load fixture');
  assert.equal(timingViews().length, 1, 'Only one timing view must be attached');
  const remote = timingView().webContents;
  assert.equal(remote.getURL(), TARGET);
  const preferences = remote.getLastWebPreferences();
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.webSecurity, true);
  assert.equal(remote.getBackgroundThrottling(), false);
  assert.ok(!preferences.preload);
  assert.deepEqual(await remote.executeJavaScript(`({ require:typeof require, process:typeof process, bridge:typeof window.ovp })`),
    {require:'undefined', process:'undefined', bridge:'undefined'});
  checks.push('Fixed timing URL loads inside one sandboxed native view without the application bridge');

  for (const [width, height] of [[1280,860], [1024,700]]) {
    win.setSize(width, height);
    await geometry(`light ${width}x${height}`);
    await screenshot(`light-${width}x${height}`);
  }
  checks.push('Light layout and native bounds align at 1280×860 and 1024×700');
  win.setSize(1280, 860);
  const normal = await geometry('normal before enlarge');
  await click('放大实时数据');
  await waitDom(`!!document.querySelector('[aria-label="退出放大"]')`);
  const enlarged = await geometry('enlarged');
  assert.ok(enlarged.viewport.width * enlarged.viewport.height > normal.viewport.width * normal.viewport.height,
    'Enlarge must give the data more usable area');
  await screenshot('enlarged');
  await click('退出放大');
  await waitDom(`!!document.querySelector('[aria-label="放大实时数据"]')`);
  await geometry('restored');
  checks.push('Enlarge and restore preserve controls and native viewport alignment');

  await click('放大实时数据');
  await waitDom(`!!document.querySelector('[aria-label="退出放大"]')`);
  await geometry('enlarged before native Escape');
  timingView().webContents.focus();
  timingView().webContents.sendInputEvent({type:'keyDown', keyCode:'Escape'});
  timingView().webContents.sendInputEvent({type:'keyUp', keyCode:'Escape'});
  await waitDom(`!!document.querySelector('[aria-label="放大实时数据"]') && !document.querySelector('.timing-page.expanded')`);
  await geometry('restored by native Escape');
  checks.push('Escape from the focused native dashboard exits enlarged mode');

  const oldLoadCount = fixtureLoads;
  await click('刷新实时数据');
  await waitFor(() => fixtureLoads > oldLoadCount && timingView()?.getVisible(), 'Refresh did not reload the native timing page');
  assert.equal(fixtureLoads, oldLoadCount + 1);
  assert.equal(timingViews().length, 1);
  await click('打开实时数据原站');
  await waitFor(() => openedUrls.includes(TARGET), 'Original-site link was not sent to the system browser');
  checks.push('Refresh reloads data once and original-site link uses the system browser');

  failRequests = true;
  await click('刷新实时数据');
  await waitDom(`/失败|无法|重试/.test(document.querySelector('.timing-page')?.textContent || '')`);
  assert.equal(timingView().getVisible(), false, 'Failed native page must not cover retry controls');
  await screenshot('load-error');
  failRequests = false;
  await click('刷新实时数据');
  await waitFor(() => timingView()?.getVisible(), 'Timing page did not recover after retry');
  checks.push('Network failure exposes a usable retry state and refresh recovers');

  await selectPage('日程');
  await pause(80);
  assert.ok(!timingView() || !timingView().getVisible(), 'Native view covers the page transition');
  await waitFor(() => timingViews().length === 0, 'Native view was not removed on navigation');
  assert.equal(remote.isDestroyed(), true, 'Remote WebContents must close when leaving the page');
  await waitDom(`!document.querySelector('.timing-page') && !document.querySelector('.main[inert]')`);
  await selectPage('实时');
  await waitFor(pageSettled, 'Timing page did not reopen');
  await waitFor(() => timingView()?.getVisible(), 'Timing view did not reopen after navigation');
  assert.equal(timingViews().length, 1);
  checks.push('Native view hides during transitions, is destroyed on exit, and reopens without duplicates');

  await js(`localStorage.setItem('overpitted.theme', 'mercedes')`);
  await win.loadURL('ovp://app/?page=timing');
  await waitFor(pageSettled, 'Dark timing page did not open');
  await geometry('dark 1280x860');
  await screenshot('dark-1280x860');
  checks.push('Dark theme renders the timing page and keeps native bounds aligned');

  await browserFallback();

  if (networkRequested) {
    await timingSession.protocol.unhandle('https');
    timingSession.webRequest.onBeforeRequest(null);
    network = { requested:true, attempted:true, url:TARGET };
    const networkView = timingView().webContents;
    // The smoke window stays hidden; emulate a visible window's renderer scheduling.
    networkView.setBackgroundThrottling(false);
    network.remoteErrors = [];
    network.failedRequests = [];
    networkView.on('console-message', event => { if (event.level === 'error') network.remoteErrors.push(event.message); });
    timingSession.webRequest.onErrorOccurred(details => network.failedRequests.push({url:details.url, error:details.error}));
    const start = Date.now();
    let stopped = false;
    networkView.once('did-stop-loading', () => { stopped = true; });
    await click('刷新实时数据');
    try {
      await waitFor(() => stopped,
        'Live website remained loading', 25000);
      network = { ...network, elapsedMs:Date.now()-start, url:networkView.getURL(),
        visible:timingView().getVisible(), status:await js(`document.querySelector('.timing-status')?.textContent.trim()`),
        title:await networkView.executeJavaScript('document.title').catch(() => '') };
      // Wait for the provider's client-rendered dashboard, beyond the HTML load event.
      for (let n = 0; n < 25; n++) {
        // A hidden native surface needs capture requests to drive compositor frames.
        if (n % 3 === 0) await networkView.capturePage().catch(() => {});
        const content = await networkView.executeJavaScript(`({text:document.body.innerText, visibility:document.visibilityState, spinners:document.querySelectorAll('[class*="animate-spin"]').length})`);
        network.bodyText = content.text.slice(0, 9000);
        network.visibility = content.visibility;
        network.spinners = content.spinners;
        network.dashboardWaitMs = Date.now() - start;
        if (n >= 2 && content.spinners === 0 && /No (?:live |active )?session|Session (?:ended|status)|Last Lap|LAST LAP|Track Status|Leaderboard|Waiting for|Practice|Qualifying|Race Control|DRIVER|Driver\s+Gap/i.test(content.text)) break;
        await pause(1000);
      }
      network.resources = await networkView.executeJavaScript(`performance.getEntriesByType('resource').map(r => ({url:new URL(r.name).origin + new URL(r.name).pathname,
        type:r.initiatorType,duration:Math.round(r.duration),bytes:r.transferSize})).slice(-40)`);
      network.documentReadyState = await networkView.executeJavaScript('document.readyState');
      await screenshot('real-website');
    } catch (error) { network = { ...network, elapsedMs:Date.now()-start, error:String(error) }; }
  }
  await finish(0);
}

require(join(bundle, 'main.cjs'));
