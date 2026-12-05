// Run the actual portable ASAR normally and again with --reduced-motion.
// Example: electron scripts/smoke-startup.cjs --target <portable-directory>
const { app } = require('electron');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const argument = name => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith('--'), `${name} requires a value`);
  return value;
};
const reduced = process.argv.includes('--reduced-motion');
const target = resolve(argument('--target') || join(root, '..', `OverPitted-${metadata.version}-Windows-x64`, 'OverPitted'));
const archive = join(target, 'resources', 'app.asar');
const out = join(root, '.cache', 'startup-smoke', reduced ? 'reduced' : 'normal');
mkdirSync(out, { recursive: true });
// Each run gets an empty profile without altering real accounts or balances.
const profile = mkdtempSync(join(out, 'profile-'));
app.setPath('userData', profile);
const began = performance.now();
const report = { target, archive, profile, reduced, checks: [], rendererErrors: [], requestedPageChunks: [], backgroundRequests: [] };
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
let finished = false;
const watchdog = setTimeout(() => finish(1, 'Startup check timed out'), 90000);
function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  app.exit(code);
}

let mainWindowSeen = false;
app.on('browser-window-created', (_event, win) => {
  if (mainWindowSeen) return;
  mainWindowSeen = true;
  win.webContents.setAudioMuted(true);
  // Chromium treats force-prefers-reduced-motion as a presence flag. CDP can
  // explicitly select either mode and retains it across this window's deep links.
  const motionMedia = reduced ? 'reduce' : 'no-preference';
  const mediaReady = (async () => {
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: motionMedia }],
    });
    report.motionMedia = motionMedia;
  })();
  void mediaReady.catch(error => finish(1, String(error.stack || error)));
  // Initial navigation must start before awaiting CDP, which may need its renderer.
  // The app observes media-query changes; show() waits for the preference below.
  // Keep the debugger attached so settings/gacha deep links retain the same mode.
  const pageChunks = new Set();
  const backgroundSamples = [];
  const recordChunk = url => {
    const match = /\/([A-Za-z]+Page)-[^/]+\.js(?:[?#]|$)/.exec(url);
    if (!match || pageChunks.has(match[1])) return;
    pageChunks.add(match[1]);
    report.requestedPageChunks.push({ page: match[1], atMs: Math.round(performance.now() - began) });
  };
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    recordChunk(details.url);
    const url = new URL(details.url);
    if (url.protocol === 'ovp:' && ['/f1/data', '/f1/season'].includes(url.pathname)) {
      const sample = { path: url.pathname + url.search, atMs: Math.round(performance.now() - began) };
      report.backgroundRequests.push(sample);
      backgroundSamples.push(win.webContents.executeJavaScript(interactive).then(value => {
        sample.interactive = value;
      }).catch(error => { sample.error = String(error); }));
    }
    callback({});
  });
  win.webContents.on('render-process-gone', (_event, details) => report.rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection|Failed to fetch dynamically imported module|Failed to load module script/i.test(details.message)) {
      report.rendererErrors.push(details.message);
    }
  });

  const js = code => win.webContents.executeJavaScript(code);
  const state = () => js(`(() => {
    const shutter = document.querySelector('.shutter');
    const title = shutter?.querySelector('.title b');
    const box = title?.getBoundingClientRect();
    const logo = shutter?.querySelector('.startup-logo');
    const logoBox = logo?.getBoundingClientRect();
    const panel = shutter?.closest('.panel');
    const letters = [...(title?.querySelectorAll('i') ?? [])];
    const main = document.querySelector('.main');
    const side = document.querySelector('.side');
    return {
      brand: title?.getAttribute('aria-label') ?? title?.textContent,
      logoReady: !!logo && logo.complete && logo.naturalWidth > 0,
      logoFits: !!logoBox && logoBox.left >= 0 && logoBox.right <= innerWidth && logoBox.top >= 0 && logoBox.bottom <= innerHeight,
      lettersVisible: letters.map(letter => letter.textContent).join('') === 'verPitted' && letters.every(letter => getComputedStyle(letter).opacity === '1'),
      logoReplacesO: title?.firstElementChild === logo && !!logoBox && !!box && Math.abs((logoBox.top + logoBox.bottom - box.top - box.bottom) / 2) < 2,
      lettersStatic: letters.length > 0 && letters.every(letter => getComputedStyle(letter).animationName === 'none'),
      panelOpacity: panel && getComputedStyle(panel).opacity,
      visible: !!shutter && getComputedStyle(shutter).visibility === 'visible',
      opening: !!shutter?.classList.contains('opening'),
      inert: main?.inert,
      sideInert: side?.inert,
      fits: !!box && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
      page: document.querySelector('h1')?.textContent,
      selected: document.querySelector('.side nav button[aria-current="page"]')?.getAttribute('aria-label'),
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches
    };
  })()`);
  const wait = async (condition, label, timeout = 10000) => {
    const deadline = performance.now() + timeout;
    while (performance.now() <= deadline) {
      if (await js(condition)) return;
      await delay(20);
    }
    throw new Error(`${label} timed out after ${timeout} ms; state=${JSON.stringify(await state())}`);
  };
  const interactive = `(() => {
    const main = document.querySelector('.main'), side = document.querySelector('.side');
    const shutter = document.querySelector('.shutter');
    return !!main && !!side && !!shutter && !main.inert && !side.inert
      && !shutter.classList.contains('opening') && getComputedStyle(shutter).visibility === 'hidden';
  })()`;
  const pages = {
    news: { label: '新闻', chunk: 'NewsPage', ready: "!!document.querySelector('.news-page')" },
    data: { label: '数据', chunk: 'DataPage', ready: "document.querySelector('h1')?.textContent === '数据'" },
    profile: { label: '介绍', chunk: 'ProfilePage', ready: "!!document.querySelector('.card.driver')" },
    settings: { label: '设置', chunk: 'SettingsPage', ready: "!!document.querySelector('[data-testid=settings-account]') && document.querySelectorAll('.theme').length > 0" },
    live: { label: '直播', chunk: 'LivePage', ready: "document.querySelectorAll('video').length === 2" },
    gacha: { label: '抽卡', chunk: 'GachaPage', ready: "!!document.querySelector('.gacha-page [data-testid=gacha-draw-one]') && !!document.querySelector('[data-testid=gacha-draw-ten]')" },
  };
  const selected = page => `document.querySelector('.side nav button[aria-current="page"]')?.getAttribute('aria-label') === ${JSON.stringify(pages[page].label)}`;
  const ready = (page, timeout) => wait(`${interactive} && (${pages[page].ready}) && (${selected(page)})`, `${page} becomes interactive`, timeout);
  const click = page => js(`(() => {
    const button = document.querySelector(${JSON.stringify(`.side nav button[aria-label="${pages[page].label}"]`)});
    if (!button || button.closest('[inert]')) throw new Error('Navigation is unavailable');
    button.click();
  })()`);
  const collectResourceChunks = async () => {
    for (const url of await js("performance.getEntriesByType('resource').map(entry => entry.name)")) recordChunk(url);
  };
  const cleanRenderer = () => assert.deepEqual(report.rendererErrors, [], 'no uncaught renderer or page chunk error');

  let started = false;
  win.show = () => {
    if (started) return;
    started = true;
    void (async () => {
      report.readyMs = Math.round(performance.now() - began);
      await mediaReady;
      // Simulate a busy system: rendering finishes before the real window is shown.
      await delay(1800);
      const hidden = await state();
      assert.equal(win.isVisible(), false, 'window is still hidden during the imposed delay');
      assert.equal(hidden.opening, true);
      assert.equal(hidden.visible, true);
      assert.equal(hidden.inert, true);
      assert.equal(hidden.sideInert, true);
      assert.equal(hidden.brand, 'OverPitted');
      assert.equal(hidden.fits, true);
      assert.equal(hidden.logoReady, true, 'the startup logo has decoded');
      assert.equal(hidden.logoReplacesO, true, 'the tire replaces the first O on the same line');
      assert.equal(hidden.logoFits, true, 'the startup logo is not clipped');
      assert.equal(hidden.lettersVisible, true, 'every brand letter is fully visible');
      assert.equal(hidden.lettersStatic, true, 'the brand does not wait for staggered letter animation');
      assert.equal(hidden.panelOpacity, '1', 'the desktop panel does not fade in over the brand');
      assert.equal(hidden.reduced, reduced, 'requested motion mode is effective');
      assert.deepEqual(report.backgroundRequests, [], 'F1 data and season synchronization must not start behind the startup cover');
      report.hiddenState = hidden;
      report.checks.push('decoded logo and complete static brand cover the inert interface throughout the delayed show');

      const shownAt = performance.now();
      win.showInactive();
      assert.equal(win.isVisible(), true);
      writeFileSync(join(out, 'startup-brand.jpg'), (await win.webContents.capturePage()).toJPEG(85));
      report.brandCapture = 'startup-brand.jpg';
      report.timingNote = 'This visual smoke includes screenshot capture; use the separate startup benchmark for timing.';
      // News may be offline; its actual page and navigation must still be usable.
      await ready('news', 1500);
      report.enteredAfterShowMs = Math.round(performance.now() - shownAt);
      assert.ok(performance.now() - shownAt <= 1500, 'news becomes interactive within 1500 ms after the requested brand dwell');
      await collectResourceChunks();
      assert.ok(pageChunks.has('NewsPage'), 'startup loads the real news page chunk');
      for (const page of ['live', 'data', 'profile', 'settings']) {
        assert.equal(pageChunks.has(pages[page].chunk), false, `${pages[page].chunk} is not requested during startup`);
      }
      cleanRenderer();
      report.startupPageChunks = [...pageChunks];
      report.checks.push('news is interactive within 1500 ms without loading live, data, profile or settings chunks');
      const backgroundDeadline = performance.now() + 3000;
      while (!report.backgroundRequests.some(request => request.path === '/f1/data') && performance.now() < backgroundDeadline) await delay(20);
      assert.ok(report.backgroundRequests.some(request => request.path === '/f1/data'), 'background F1 synchronization starts after startup');
      await Promise.all(backgroundSamples);
      assert.ok(report.backgroundRequests.every(request => request.interactive === true), 'F1 synchronization requests begin with an interactive interface');
      report.checks.push('F1 data and season synchronization wait until the first page is interactive');

      // Cold navigation must load the corresponding actual bundled chunk.
      for (const page of ['data', 'profile', 'settings', 'live']) {
        await click(page);
        await ready(page);
        await collectResourceChunks();
        assert.ok(pageChunks.has(pages[page].chunk), `${pages[page].chunk} loads when selected`);
        cleanRenderer();
        report.checks.push(`${page} lazy page loads and becomes interactive`);
      }

      // Multiple selections during a cover/reveal must settle on the last one.
      for (const page of ['data', 'profile', 'settings', 'live', 'news']) {
        await click(page);
        await delay(60);
      }
      await ready('news');
      // Interrupt the reveal phase as well as the initial cover phase.
      if (!reduced) {
        await click('data');
        await wait(`(${pages.data.ready}) && getComputedStyle(document.querySelector('.shutter')).visibility === 'visible'`, 'data renders behind the transition');
        await delay(100);
        for (const page of ['profile', 'settings', 'gacha']) {
          await click(page);
          await delay(45);
        }
        await ready('gacha');
      }
      cleanRenderer();
      report.checks.push('rapid navigation settles on the final page without a stuck shutter or inert interface');

      for (const page of ['settings', 'gacha']) {
        await win.loadURL(`ovp://app/?page=${page}`);
        await ready(page);
        assert.equal(await js("new URLSearchParams(location.search).get('page')"), page);
        assert.equal((await state()).reduced, reduced);
        // Real navigation must still work after initialization through a deep link.
        await click('news');
        await ready('news');
        cleanRenderer();
        report.checks.push(`${page} deep link initializes and subsequent navigation remains interactive`);
      }
      await collectResourceChunks();
      cleanRenderer();
      finish(0);
    })().catch(async error => {
      try {
        report.failureState = await state();
        writeFileSync(join(out, 'failure.jpg'), (await win.webContents.capturePage()).toJPEG(78));
      } catch { /* Preserve the original failure if the renderer has stopped. */ }
      finish(1, String(error.stack || error));
    });
  };
});

try {
  assert.ok(existsSync(archive), `Portable ASAR not found: ${archive}`);
  const packaged = JSON.parse(readFileSync(join(archive, 'package.json'), 'utf8'));
  report.version = packaged.version;
  assert.equal(packaged.version, metadata.version, 'test the current project version');
  assert.equal(packaged.main, 'main.cjs');
  require(join(archive, 'main.cjs'));
} catch (error) {
  finish(1, String(error.stack || error));
}
