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
      logoVisibility: logo && getComputedStyle(logo).visibility,
      logoAnimations: logo?.getAnimations().length,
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
  // Observe real frames without pausing/seeking the animation or capturing screenshots.
  const sampleStartup = () => js(`(() => {
    const trace = window.__startupMotion = { samples: [], roll: null, finishedAt: null, revealAt: null };
    const began = performance.now();
    const frame = () => {
      const shutter = document.querySelector('.shutter');
      const logo = shutter?.querySelector('.startup-logo');
      const elapsed = performance.now() - began;
      if (!logo || !shutter.classList.contains('opening')) {
        trace.interactiveAt = elapsed;
        return;
      }
      const style = getComputedStyle(logo);
      const matrix = new DOMMatrixReadOnly(style.transform);
      const animation = logo.getAnimations()[0];
      const timing = animation?.effect.getTiming();
      if (animation && !trace.roll) {
        const frames = animation.effect.getKeyframes();
        const from = new DOMMatrixReadOnly(frames[0].transform);
        const to = new DOMMatrixReadOnly(frames.at(-1).transform);
        const box = logo.getBoundingClientRect();
        const width = parseFloat(style.width);
        trace.roll = {
          duration: timing.duration, easing: timing.easing,
          fromX: from.e, toX: to.e, radius: width / 2,
          startRight: (box.left + box.right) / 2 - matrix.e + from.e + width / 2,
          shutterLeft: shutter.getBoundingClientRect().left,
        };
      }
      const coverX = new DOMMatrixReadOnly(getComputedStyle(shutter.querySelector('.over')).transform).e;
      if (Math.abs(coverX) > 0.5 && trace.revealAt === null) trace.revealAt = elapsed;
      if (animation && Number(animation.currentTime) >= Number(timing.duration) - 0.1 && trace.finishedAt === null) trace.finishedAt = elapsed;
      trace.samples.push({
        elapsed, time: animation ? Number(animation.currentTime) : null,
        x: matrix.e, angle: Math.atan2(matrix.b, matrix.a), coverX,
        visibility: style.visibility,
        inert: document.querySelector('.main').inert && document.querySelector('.side').inert,
      });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  })()`);
  const verifyStartupMotion = trace => {
    assert.ok(trace.samples.length > 5, 'startup is observed across multiple rendered frames');
    assert.ok(trace.samples.every(sample => sample.inert), 'navigation remains inert throughout startup');
    if (reduced) {
      assert.equal(trace.roll, null, 'reduced motion does not create a rolling animation');
      assert.ok(trace.samples.every(sample => sample.x === 0 && sample.angle === 0 && sample.visibility === 'visible'), 'reduced motion keeps the complete brand static');
      report.checks.push('reduced motion keeps the tire stationary and visible');
      return;
    }
    const roll = trace.roll;
    assert.ok(roll, 'the startup tire has a rolling animation');
    assert.equal(roll.duration, 2200, 'the tire rolls for 2200 ms');
    assert.equal(roll.easing.replace(/\s/g, ''), 'cubic-bezier(0.22,1,0.36,1)', 'rolling uses the deceleration curve');
    assert.ok(Math.abs(roll.startRight - roll.shutterLeft) < 1, 'the tire begins immediately outside the left edge');
    assert.equal(roll.toX, 0, 'the tire targets its reserved O position');
    const rolling = trace.samples.filter(sample => sample.time !== null && sample.coverX === 0);
    assert.ok(rolling[0].x < roll.fromX * 0.5, 'the first observed frame is still near the left edge');
    assert.ok(rolling.every(sample => sample.visibility === 'visible'), 'the tire remains visible during its roll');
    let clockwiseSamples = 0;
    for (let i = 1; i < rolling.length; i++) {
      const previous = rolling[i - 1], sample = rolling[i];
      const travel = sample.x - previous.x;
      assert.ok(travel >= -0.1, 'the tire moves right without reversing or overshooting');
      const angle = Math.atan2(Math.sin(sample.angle - previous.angle), Math.cos(sample.angle - previous.angle));
      const expected = travel / roll.radius;
      const mismatch = Math.atan2(Math.sin(angle - expected), Math.cos(angle - expected));
      assert.ok(Math.abs(mismatch) < 0.02, 'rotation follows travel distance without sliding');
      if (expected > 0.01 && expected < Math.PI - 0.1) {
        assert.ok(angle > 0, 'the tire rotates clockwise while moving right');
        clockwiseSamples++;
      }
    }
    assert.ok(clockwiseSamples > 3, 'clockwise rolling is observed across multiple frames');
    const at = fraction => rolling.reduce((best, sample) => Math.abs(sample.time - roll.duration * fraction) < Math.abs(best.time - roll.duration * fraction) ? sample : best);
    const landmarks = [0.1, 0.3, 0.5, 0.7, 0.9].map(at);
    const speeds = landmarks.slice(1).map((sample, i) => (sample.x - landmarks[i].x) / (sample.time - landmarks[i].time));
    assert.ok(speeds.every(speed => speed > 0), 'the tire continues advancing until it settles');
    assert.ok(speeds.every((speed, i) => i === 0 || speed < speeds[i - 1] * 0.8), 'the tire progressively slows over successive intervals');
    const stopped = rolling.find(sample => sample.time >= roll.duration - 0.1);
    assert.ok(stopped && Math.abs(stopped.x) < 0.1 && Math.abs(stopped.angle) < 0.001, 'the tire settles upright exactly in its reserved position');
    assert.ok(trace.revealAt !== null && trace.finishedAt !== null && trace.revealAt - trace.finishedAt >= 300, 'the complete brand rests before the shutter reveals');
    report.rollSpeedsPxPerMs = speeds;
    report.checks.push('tire rolls clockwise from the left edge, progressively decelerates, and rests upright before reveal');
  };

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
      assert.equal(hidden.logoFits, true, 'the reserved startup logo position is not clipped');
      assert.equal(hidden.logoVisibility, reduced ? 'visible' : 'hidden', 'the tire waits to roll until the native window is visible');
      assert.equal(hidden.logoAnimations, 0, 'rolling has not started in the hidden window');
      assert.equal(hidden.lettersVisible, true, 'every brand letter is fully visible');
      assert.equal(hidden.lettersStatic, true, 'the brand does not wait for staggered letter animation');
      assert.equal(hidden.panelOpacity, '1', 'the desktop panel does not fade in over the brand');
      assert.equal(hidden.reduced, reduced, 'requested motion mode is effective');
      assert.deepEqual(report.backgroundRequests, [], 'F1 data and season synchronization must not start behind the startup cover');
      report.hiddenState = hidden;
      report.checks.push('decoded logo reserves its place while the brand covers the inert interface throughout the delayed show');

      await sampleStartup();
      const shownAt = performance.now();
      win.showInactive();
      assert.equal(win.isVisible(), true);
      // News may be offline; its actual page and navigation must still be usable.
      const startupDeadline = reduced ? 1500 : 4500;
      await ready('news', startupDeadline);
      report.enteredAfterShowMs = Math.round(performance.now() - shownAt);
      assert.ok(report.enteredAfterShowMs <= startupDeadline, 'news becomes interactive within the startup animation budget');
      assert.ok(report.enteredAfterShowMs >= (reduced ? 650 : 2650), 'the requested rolling and brand dwell finish before interaction');
      report.motionTrace = await js('window.__startupMotion');
      verifyStartupMotion(report.motionTrace);
      // Screenshot work happens only after frame and timing assertions have completed.
      writeFileSync(join(out, 'startup-ready.jpg'), (await win.webContents.capturePage()).toJPEG(85));
      report.readyCapture = 'startup-ready.jpg';
      report.timingNote = 'Frame sampling and interaction timing finish before screenshot capture; use the separate startup benchmark for cold-launch timing.';
      await collectResourceChunks();
      assert.ok(pageChunks.has('NewsPage'), 'startup loads the real news page chunk');
      for (const page of ['live', 'data', 'profile', 'settings']) {
        assert.equal(pageChunks.has(pages[page].chunk), false, `${pages[page].chunk} is not requested during startup`);
      }
      cleanRenderer();
      report.startupPageChunks = [...pageChunks];
      report.checks.push(`news is interactive within ${startupDeadline} ms without loading live, data, profile or settings chunks`);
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
