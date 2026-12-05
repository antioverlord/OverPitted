/** Measure the actual player EXE with isolated profiles and optional copied fetch caches. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, copyFileSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { target: { type: 'string' }, runs: { type: 'string', default: '3' }, label: { type: 'string', default: 'player' }, 'cache-dir': { type: 'string' } } });
if (!values.target) throw Error('Usage: node scripts/benchmark-player-startup.mjs --target <player-directory> [--runs 3] [--label name] [--cache-dir <cache-directory>]');
const runs = Number(values.runs), target = resolve(values.target), executable = join(target, 'OverPitted.exe');
if (!Number.isInteger(runs) || runs < 1 || runs > 20 || !/^[a-z0-9-]+$/i.test(values.label)) throw Error('Invalid runs or label');
if (!existsSync(executable)) throw Error(`Player executable not found: ${executable}`);
const output = join(root, '.cache', 'player-startup', `${values.label}-${randomUUID()}`);
mkdirSync(output, { recursive: true });
const cacheDirectory = values['cache-dir'] ? resolve(values['cache-dir']) : null, cacheFiles = [];
function inventoryCache(relative = '') {
  const current = join(cacheDirectory, relative), info = lstatSync(current);
  if (info.isSymbolicLink()) throw Error(`Cache cannot contain symlinks: ${relative || '.'}`);
  if (info.isFile()) cacheFiles.push({ relative, bytes: info.size });
  else if (info.isDirectory()) for (const name of readdirSync(current)) inventoryCache(join(relative, name));
  else throw Error(`Unsupported cache entry: ${relative || '.'}`);
}
if (cacheDirectory) {
  if (!lstatSync(cacheDirectory).isDirectory()) throw Error('cache-dir must be a directory');
  inventoryCache();
}
const cache = { copied: !!cacheDirectory, fileCount: cacheFiles.length, bytes: cacheFiles.reduce((sum, file) => sum + file.bytes, 0) };
const delay = ms => new Promise(done => setTimeout(done, ms));
async function connect(url) {
  const socket = new WebSocket(url), pending = new Map(); let id = 0;
  await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data), request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id); clearTimeout(request.timer);
    if (message.error) request.reject(Error(message.error.message)); else request.resolve(message.result);
  });
  socket.addEventListener('close', () => { for (const request of pending.values()) { clearTimeout(request.timer); request.reject(Error('CDP closed')); } pending.clear(); });
  return {
    send(method, params = {}) { return new Promise((resolveResult, reject) => {
      const requestId = ++id, timer = setTimeout(() => { pending.delete(requestId); reject(Error(`CDP timeout: ${method}`)); }, 5000);
      pending.set(requestId, { resolve: resolveResult, reject, timer }); socket.send(JSON.stringify({ id: requestId, method, params }));
    }); },
    close() { socket.close(); },
  };
}
const expression = `(() => {
  const main = document.querySelector('.main'), side = document.querySelector('.side'), shutter = document.querySelector('.shutter');
  const navigation = performance.getEntriesByType('navigation')[0];
  const ready = !!document.querySelector('.news-page') && !!main && !!side && !!shutter && !main.inert && !side.inert && getComputedStyle(shutter).visibility === 'hidden';
  return { ready, now: performance.now(), timeOrigin: performance.timeOrigin, domContentLoaded: navigation?.domContentLoadedEventEnd,
    loadEventEnd: navigation?.loadEventEnd, firstContentfulPaint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
    brand: shutter?.querySelector('.title b')?.textContent, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches };
})()`;
const results = [];
for (let run = 1; run <= runs; run++) {
  const profile = join(output, `profile-${run}`), log = openSync(join(output, `run-${run}.log`), 'w');
  // Copy only the selected cache, never account/localStorage files. Default
  // copyFile creates independent files, without hard links or reflink flags.
  for (const file of cacheFiles) {
    const destination = join(profile, 'cache', file.relative);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(cacheDirectory, file.relative), destination);
  }
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  // Exclude cache preparation from startup timing.
  const started = Date.now(); let child, exited = false, browser, page;
  const report = { run, executable, profile, started, passed: false };
  try {
    child = spawn(executable, [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'], { cwd: target, env, windowsHide: true, stdio: ['ignore', log, log] });
    const childError = new Promise((_, reject) => child.once('error', reject));
    child.once('exit', code => { exited = true; report.exitCode = code; });
    const activePort = join(profile, 'DevToolsActivePort');
    await Promise.race([childError, (async () => {
      while (!existsSync(activePort)) { if (exited || Date.now() - started > 30000) throw Error('Player exited or did not expose CDP in its isolated profile'); await delay(10); }
    })()]);
    const [port, browserPath] = readFileSync(activePort, 'utf8').trim().split(/\r?\n/);
    if (!/^\d+$/.test(port) || !browserPath?.startsWith('/devtools/browser/')) throw Error('Invalid DevToolsActivePort');
    report.debugPortReadyMs = Date.now() - started;
    browser = await connect(`ws://127.0.0.1:${port}${browserPath}`);
    let pageTarget;
    while (!pageTarget) {
      if (exited || Date.now() - started > 30000) throw Error('Player page did not appear');
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
      pageTarget = (await response.json()).find(item => item.type === 'page' && item.url.startsWith('ovp://app'));
      if (!pageTarget) await delay(10);
    }
    page = await connect(pageTarget.webSocketDebuggerUrl);
    report.attachedMs = Date.now() - started;
    while (true) {
      const evaluated = await page.send('Runtime.evaluate', { expression, returnByValue: true });
      if (evaluated.exceptionDetails) throw Error(evaluated.exceptionDetails.text);
      const state = evaluated.result.value;
      if (state.ready) {
        report.interactiveMs = Date.now() - started;
        report.pageTiming = state;
        report.documentLoadedMs = state.loadEventEnd ? Math.round(state.timeOrigin + state.loadEventEnd - started) : null;
        report.firstContentfulPaintMs = state.firstContentfulPaint ? Math.round(state.timeOrigin + state.firstContentfulPaint - started) : null;
        report.passed = true; break;
      }
      if (exited || Date.now() - started > 30000) throw Error('Player never became interactive');
      await delay(10);
    }
  } catch (error) { report.error = String(error.stack || error); }
  finally {
    page?.close();
    if (browser) { try { await browser.send('Browser.close'); } catch { /* Electron may close CDP before its acknowledgement. */ } browser.close(); }
    const closeDeadline = Date.now() + 3000;
    while (child && !exited && Date.now() < closeDeadline) await delay(20);
    if (child && !exited) child.kill(); // Only the exact child spawned by this run.
    closeSync(log);
    writeFileSync(join(output, `run-${run}.json`), JSON.stringify(report, null, 2) + '\n');
  }
  if (!report.passed) throw Error(`Run ${run} failed; see ${join(output, `run-${run}.json`)}`);
  results.push(report); console.log(`Run ${run}: interactive ${report.interactiveMs} ms; document ${report.documentLoadedMs} ms`);
}
const sorted = results.map(result => result.interactiveMs).sort((a, b) => a - b);
const summary = { target, runs, cache, method: 'Real OverPitted.exe spawned directly with a fresh --user-data-dir per run and local CDP polling. Optional cache copying finishes before timing starts; no account storage is copied. OS file cache is not flushed. Ready means news page mounted, navigation enabled and startup shutter hidden; remote news content may still be loading. CDP setup/polling can overestimate readiness and this is not Explorer double-click timing.', medianInteractiveMs: (sorted[Math.floor((runs - 1) / 2)] + sorted[Math.floor(runs / 2)]) / 2, results };
writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ medianInteractiveMs: summary.medianInteractiveMs, report: join(output, 'summary.json') }));
