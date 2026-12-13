/** Verify saved theme on first paint using an isolated, hidden Electron window. */
const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const assert = require('node:assert/strict');
const [target = 'http://127.0.0.1:5184/', outputArg = '.cache/theme-startup-smoke'] = process.argv.slice(2);
const output = resolve(outputArg);
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.disableHardwareAcceleration();
const results = [];
let finished = false;
const watchdog = setTimeout(() => finish(1, 'Theme smoke test timed out'), 45000);
function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  writeFileSync(join(output, 'report.json'), JSON.stringify({ target, passed: code === 0, error, results }, null, 2));
  app.exit(code);
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function verify(savedTheme, expectedHex, expectedAccent, expectedMode) {
  const win = new BrowserWindow({ width: 1280, height: 860, show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, partition: 'persist:theme-' + savedTheme },
  });
  const result = { savedTheme, expectedAccent, expectedMode, delayedModules: [], errors: [] };
  results.push(result);
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) result.errors.push(details.message);
  });
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Page.enable');
  const source = 'localStorage.setItem("overpitted.theme",' + JSON.stringify(savedTheme) + ');' +
    'window.__themeFrames=[];const sample=()=>{const placeholder=document.querySelector(".startup-placeholder"),root=document.documentElement;window.__themeFrames.push({at:performance.now(),placeholder:!!placeholder,background:placeholder?getComputedStyle(placeholder).backgroundColor:null,accent:root?.style.getPropertyValue("--c-500"),mode:root?.dataset.theme,scheme:root?.style.colorScheme});if(window.__themeFrames.length<180)requestAnimationFrame(sample);};requestAnimationFrame(sample);';
  await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
  let screenshot;
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    if (url.pathname === '/src/main.ts' || /^\/assets\/index-[^/]+\.js$/.test(url.pathname)) {
      result.delayedModules.push(url.pathname);
      setTimeout(async () => {
        try {
          const image = await win.webContents.capturePage();
          screenshot = join(output, savedTheme + '-startup.png');
          writeFileSync(screenshot, image.toPNG());
        } catch (error) { result.errors.push('capture: ' + error); }
        callback({});
      }, 1200);
      return;
    }
    callback({});
  });
  try {
    await win.loadURL(target);
    for (let i = 0; i < 300; i++) {
      const mounted = await win.webContents.executeJavaScript('!!document.querySelector(".desk .main") && !document.querySelector(".startup-placeholder")');
      if (mounted) break;
      if (i === 299) throw new Error('Application never mounted');
      await wait(30);
    }
    await wait(120);
    const state = await win.webContents.executeJavaScript('({frames:window.__themeFrames,accent:document.documentElement.style.getPropertyValue("--c-500"),mode:document.documentElement.dataset.theme,scheme:document.documentElement.style.colorScheme,mounted:!!document.querySelector(".desk .main")})');
    result.frames = state.frames;
    result.screenshot = screenshot;
    result.final = { accent: state.accent, mode: state.mode, scheme: state.scheme, mounted: state.mounted };
    const startup = state.frames.filter(frame => frame.placeholder);
    result.startupFrameCount = startup.length;
    assert.ok(result.delayedModules.length, 'app module was deliberately delayed');
    assert.ok(startup.length >= 5, 'expected multiple startup paints; observed ' + startup.length);
    for (const frame of startup) {
      assert.equal(frame.background, expectedAccent, 'wrong startup background at ' + frame.at + 'ms');
      assert.equal(frame.mode, expectedMode);
      assert.equal(frame.scheme, expectedMode);
    }
    for (const frame of state.frames) {
      if (frame.accent) assert.equal(frame.accent.toLowerCase(), expectedHex);
    }
    assert.equal(state.mode, expectedMode);
    assert.equal(state.scheme, expectedMode);
    assert.equal(state.accent.toLowerCase(), expectedHex);
    assert.ok(state.mounted);
    assert.deepEqual(result.errors, []);
    result.passed = true;
  } finally {
    win.webContents.session.webRequest.onBeforeRequest(null);
    win.destroy();
  }
}
app.whenReady().then(async () => {
  await verify('mercedes', '#27f4d2', 'rgb(39, 244, 210)', 'dark');
  await verify('mclaren', '#ff8000', 'rgb(255, 128, 0)', 'light');
  finish(0);
}).catch(error => finish(1, String(error.stack || error)));
