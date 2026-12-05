// Exercise lazy-page failures in the actual player ASAR, without changing it.
// node scripts/smoke-desktop.mjs scripts/smoke-page-load-failure.cjs --target <app.asar-or-player-directory>
// Add --reduced-motion to run the same checks with reduced motion enabled.
const { app } = require('electron');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const argument = name => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith('--'), `${name} requires a value`);
  return value;
};
const targetArgument = argument('--target');
assert.ok(targetArgument, 'Usage: --target <app.asar-or-player-directory> [--reduced-motion]');
const target = resolve(targetArgument);
const archive = /\.asar$/i.test(target) ? target : join(target, 'resources', 'app.asar');
const reduced = process.argv.includes('--reduced-motion');
const outputRoot = join(root, '.cache', 'page-load-failure-smoke', reduced ? 'reduced' : 'normal');
mkdirSync(outputRoot, { recursive: true });
const out = mkdtempSync(join(outputRoot, 'run-'));
const profile = join(out, 'profile');
app.setPath('userData', profile);
const report = { target, archive, profile, reduced, checks: [], blockedRequests: [], rendererErrors: [], expectedLoadErrors: [] };
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
let finished = false;
const watchdog = setTimeout(() => finish(1, 'Page load failure check timed out'), 90000);
function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  console.log(`Page load failure smoke ${code === 0 ? 'passed' : 'failed'}: ${join(out, 'result.json')}`);
  app.exit(code);
}

let mainWindowSeen = false;
app.on('browser-window-created', (_event, win) => {
  if (mainWindowSeen) return;
  mainWindowSeen = true;
  win.webContents.setAudioMuted(true);
  const blockedPages = new Set(['NewsPage']);
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const match = /^ovp:\/\/app\/assets\/(NewsPage|DataPage)-[^/?#]+\.js(?:[?#]|$)/.exec(details.url);
    const cancel = !!match && blockedPages.has(match[1]);
    if (cancel) report.blockedRequests.push({ page: match[1], url: details.url });
    callback({ cancel });
  });
  win.webContents.on('render-process-gone', (_event, details) => report.rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) {
      report.rendererErrors.push(details.message);
    } else if (/ERR_BLOCKED_BY_CLIENT|Failed to fetch dynamically imported module|Failed to load module script/i.test(details.message)) {
      report.expectedLoadErrors.push(details.message);
    }
  });

  // Do not intercept loadURL: CDP may need its renderer to start navigation.
  // Gate the first show on media readiness and retain CDP across the final reload.
  const mediaReady = (async () => {
    win.webContents.debugger.attach('1.3');
    const motionMedia = reduced ? 'reduce' : 'no-preference';
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: motionMedia }],
    });
    report.motionMedia = motionMedia;
  })();
  void mediaReady.catch(error => finish(1, String(error.stack || error)));

  const js = code => win.webContents.executeJavaScript(code);
  const state = () => js(`(() => {
    const shutter = document.querySelector('.shutter');
    return {
      selected: document.querySelector('.side nav button[aria-current="page"]')?.getAttribute('aria-label'),
      error: document.querySelector('.page-load-error')?.textContent,
      news: !!document.querySelector('.news-page'),
      settings: !!document.querySelector('[data-testid=settings-account]'),
      opening: shutter?.classList.contains('opening'),
      shutter: shutter ? getComputedStyle(shutter).visibility : null,
      inert: document.querySelector('.main')?.inert,
      sideInert: document.querySelector('.side')?.inert,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches
    };
  })()`);
  const wait = async (condition, label, timeout = 12000) => {
    const deadline = performance.now() + timeout;
    while (performance.now() <= deadline) {
      if (await js(condition)) return;
      await delay(25);
    }
    throw new Error(`${label} timed out; state=${JSON.stringify(await state())}`);
  };
  const interactive = `(() => {
    const main = document.querySelector('.main'), side = document.querySelector('.side');
    const shutter = document.querySelector('.shutter');
    return !!main && !!side && !!shutter && !main.inert && !side.inert
      && !shutter.classList.contains('opening') && getComputedStyle(shutter).visibility === 'hidden';
  })()`;
  const selected = label => `document.querySelector('.side nav button[aria-current="page"]')?.getAttribute('aria-label') === ${JSON.stringify(label)}`;
  const click = label => js(`(() => {
    const button = document.querySelector(${JSON.stringify(`.side nav button[aria-label="${label}"]`)});
    if (!button || button.closest('[inert]')) throw new Error('Navigation is unavailable');
    button.click();
  })()`);
  const readyError = label => wait(`${interactive} && (${selected(label)}) && !!document.querySelector('.page-load-error button')`, `${label} shows a usable failure state`);
  const readySettings = () => wait(`${interactive} && (${selected('设置')}) && !document.querySelector('.page-load-error') && !!document.querySelector('[data-testid=settings-account]')`, 'settings loads without the failure state');
  const assertClean = () => assert.deepEqual(report.rendererErrors, [], 'module failures are handled without uncaught renderer errors');

  let started = false;
  win.show = () => {
    if (started) return;
    started = true;
    void (async () => {
      await mediaReady;
      win.showInactive();

      await readyError('新闻');
      assert.ok(report.blockedRequests.some(request => request.page === 'NewsPage'), 'the initial news chunk was blocked');
      assert.equal((await state()).reduced, reduced, 'requested motion mode is active');
      assert.equal(await js("!!document.querySelector('.news-page')"), false, 'failed news module is not rendered');
      assertClean();
      report.checks.push('blocked initial news chunk reveals the failure state and restores navigation');

      await click('设置');
      await readySettings();
      assertClean();
      report.checks.push('navigation recovers from the initial failure by opening settings');

      blockedPages.add('DataPage');
      await click('数据');
      await readyError('数据');
      assert.ok(report.blockedRequests.some(request => request.page === 'DataPage'), 'the data chunk was blocked');
      assertClean();
      report.checks.push('blocked data chunk reveals a usable failure state after navigation');

      await click('设置');
      await readySettings();
      assertClean();
      report.checks.push('settings remains usable after a second page failure');

      // Return to the failed news page to use the actual UI reload button.
      // A rejected dynamic import may be cached for this document, so recovering
      // the network alone is not expected to repair it without a reload.
      await click('新闻');
      await readyError('新闻');
      blockedPages.clear();
      const reloaded = new Promise(resolveReload => win.webContents.once('did-finish-load', resolveReload));
      await js(`(() => {
        const button = document.querySelector('.page-load-error button');
        if (!button || button.closest('[inert]')) throw new Error('Reload button is unavailable');
        setTimeout(() => button.click(), 0);
      })()`);
      await reloaded;
      await wait(`${interactive} && (${selected('新闻')}) && !!document.querySelector('.news-page') && !document.querySelector('.page-load-error')`, 'reload restores the news page');
      assert.equal((await state()).reduced, reduced, 'motion mode survives reload');
      assertClean();
      report.checks.push('removing interception and clicking reload restores the news page');
      report.finalState = await state();
      finish(0);
    })().catch(async error => {
      try {
        report.failureState = await state();
        writeFileSync(join(out, 'failure.jpg'), (await win.webContents.capturePage()).toJPEG(78));
      } catch { /* Keep the original failure if the renderer has stopped. */ }
      finish(1, String(error.stack || error));
    });
  };
});

try {
  assert.ok(existsSync(archive), `Player ASAR not found: ${archive}`);
  const packaged = JSON.parse(readFileSync(join(archive, 'package.json'), 'utf8'));
  report.version = packaged.version;
  assert.equal(packaged.main, 'main.cjs');
  require(join(archive, 'main.cjs'));
} catch (error) {
  finish(1, String(error.stack || error));
}
