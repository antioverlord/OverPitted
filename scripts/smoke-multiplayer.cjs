// Run with electron.exe and ELECTRON_RUN_AS_NODE unset. All accounts and data are isolated.
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
protocol.registerSchemesAsPrivileged([{ scheme: 'ovp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const { mkdirSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const out = resolve('.cache/multiplayer-ui');
mkdirSync(out, { recursive: true });
app.setPath('userData', resolve(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [], windows = [];
let server, dataDir, finishing = false;
const timeout = setTimeout(() => finish(1, 'timeout'), 150000);
async function finish(code, error) {
  if (finishing) return;
  finishing = true;
  clearTimeout(timeout);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, error }, null, 2));
  for (const w of windows) if (!w.isDestroyed()) w.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = (w, code) => w.webContents.executeJavaScript(code);
async function wait(w, code) {
  for (let i = 0; i < 150; i++) { if (await js(w, code)) return; await sleep(100); }
  throw Error('Timed out: ' + code);
}
const click = (w, selector, text) => js(w, `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)});
  if (!el || el.disabled) throw Error('Missing or disabled button: ' + ${JSON.stringify(text)});
  el.click();
})()`);
const fill = (w, selector, value) => js(w, `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) throw Error('Missing field: ' + ${JSON.stringify(selector)});
  el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
async function shot(w, name) {
  await w.webContents.capturePage();
  await wait(w, `!document.querySelector('.main[inert]')`);
  // Portrait requests can finish after Vue's layout; capture the rendered state.
  for (let i = 0; i < 30; i++) {
    if (await js(w, `[...document.querySelectorAll('.quiz img')].every(img => img.complete && img.naturalWidth > 0)`)) break;
    await sleep(100);
  }
  await sleep(200);
  writeFileSync(join(out, name + '.png'), (await w.webContents.capturePage()).toPNG());
}
app.whenReady().then(async () => {
  ipcMain.handle('win:when-visible', () => {});
  const { createGameServer } = await import(pathToFileURL(resolve('server/app.mjs')).href);
  dataDir = mkdtempSync(join(tmpdir(), 'ovp-ui-'));
  let now = Date.now();
  server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'ui-test-admin', clock: () => now });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = async () => (await fetch(base + '/api/state')).json();
  async function windowFor(page, partition, desktop = false) {
    const w = new BrowserWindow({ width: 1280, height: 900, show: false,
      webPreferences: { partition, ...(desktop ? { preload: resolve('electron/preload.cjs') } : {}), backgroundThrottling: false, contextIsolation: true } });
    windows.push(w);
    if (desktop) w.webContents.session.protocol.handle('ovp', async req => {
      const url = new URL(req.url);
      if (url.pathname === '/client-config.json') return new Response(JSON.stringify({ serverUrl: base }), { headers: { 'Content-Type': 'application/json' } });
      return fetch(base + url.pathname + url.search);
    });
    await w.loadURL(`${desktop ? 'ovp://app' : base}/?page=${page}`);
    await wait(w, `!!document.querySelector('.account') && !document.querySelector('.main[inert]')`);
    return w;
  }
  try {
    const admin = await windowFor('admin', 'admin-test');
    await wait(admin, `document.querySelector('.connection').textContent.includes('已连接真人服务器')`);
    assert.equal(await js(admin, `document.querySelector('.sync b').textContent`), '预测服务已连接');
    await fill(admin, '.access input', 'ui-test-admin');
    await click(admin, 'button', '进入管理');
    await wait(admin, `document.querySelectorAll('.question-editor').length === 5`);
    assert.equal(await js(admin, `!!document.querySelector('input[autocomplete="username"]')`), false);
    await fill(admin, '.round-fields input', '胡闹完整题型测试赛');
    await fill(admin, '.question-editor:nth-of-type(1) .option-points', 17);
    await fill(admin, '.question-editor:nth-of-type(1) .option-chance', 37.5);
    await click(admin, '.actions button', '添加题目');
    await wait(admin, `document.querySelectorAll('.question-editor').length === 6`);
    await js(admin, `document.querySelectorAll('.question-editor')[5].open = true`);
    await fill(admin, '.question-editor:nth-of-type(6) .question-label', '哪支车队获得最多积分？');
    await fill(admin, '.question-editor:nth-of-type(6) .presentation', 'picker');
    await wait(admin, `!!document.querySelector('.question-editor:nth-of-type(6) .question-kind')`);
    await fill(admin, '.question-editor:nth-of-type(6) .question-kind', 'team');
    await click(admin, 'button', '保存并发布给玩家');
    await wait(admin, `document.querySelector('.message').textContent.includes('已发布')`);
    const round = (await state()).rounds[0];
    assert.equal(round.source, 'hunao');
    assert.deepEqual(round.questions.map(q => q.presentation), ['podium', 'picker', 'duel', 'choices', 'range', 'picker']);
    assert.equal(round.questions[0].optionPoints[round.questions[0].options[0]], 17);
    assert.equal(round.questions[0].optionChances[round.questions[0].options[0]], 37.5);
    assert.equal(round.questions[5].kind, 'team');
    checks.push('admin customizes and publishes all five layouts, team picker, per-option points and chance');
    await shot(admin, 'admin');
    const players = [];
    for (const [playerIndex, name] of ['测试玩家甲', '测试玩家乙'].entries()) {
      const w = await windowFor('predict', `player-${playerIndex}`, true);
      players.push(w);
      await wait(w, `!!document.querySelector('[data-testid="settings-login-link"]')`);
      await js(w, `localStorage.setItem('overpitted.server', 'http://127.0.0.1:1')`);
      await w.loadURL('ovp://app/?page=admin');
      await wait(w, `!!document.querySelector('nav') && !document.querySelector('.main[inert]')`);
      assert.equal(await js(w, `!!document.querySelector('.admin-page')`), false);
      assert.equal(await js(w, `!!document.querySelector('nav button[aria-label="管理"]')`), false);
      await w.loadURL('ovp://app/?page=predict');
      await wait(w, `!!document.querySelector('[data-testid="settings-login-link"]') && !document.querySelector('.main[inert]')`);
      assert.equal(await js(w, `!!document.querySelector('input[autocomplete="username"]')`), false);
      assert.equal(await js(w, `!!document.querySelector('.account details')`), false);
      assert.equal(await js(w, `document.querySelector('.predict-container').textContent.includes('管理员')`), false);
      assert.deepEqual(await js(w, `[...document.querySelectorAll('.modes [role="tab"]')].map(el => el.textContent.trim())`), ['胡闹预测', '官方预测']);
      await js(w, `document.querySelector('[data-testid="settings-login-link"]').click()`);
      await wait(w, `!!document.querySelector('[data-testid="settings-account"] input[autocomplete="username"]')`);
      await fill(w, 'input[autocomplete="username"]', name);
      await fill(w, 'input[autocomplete="current-password"]', `test-password-${playerIndex}`);
      await js(w, `document.querySelector('[data-testid="register-submit"]').click()`);
      await wait(w, `document.querySelector('.connection').textContent.includes(${JSON.stringify(name)}) && !document.querySelector('input[autocomplete="username"]')`);
      await js(w, `document.querySelector('nav button[aria-label="预测"]').click()`);
      await wait(w, `!!document.querySelector('.race-card') && !document.querySelector('input[autocomplete="username"]')`);
      assert.equal(await js(w, `document.querySelector('.wallet b').textContent`), '10,000', 'new players start with 10,000 Pitcoins');
      await click(w, '.race-card button', '做出预测');
      await wait(w, `document.querySelectorAll('.dot').length === 6`);
      for (const [questionIndex, q] of round.questions.entries()) {
        await js(w, `document.querySelectorAll('.dot')[${questionIndex}].click()`);
        await wait(w, `document.querySelector('.quiz')?.dataset.question === ${JSON.stringify(q.id)}`);
        if (q.presentation === 'podium' || q.presentation === 'picker') {
          const chosen = q.options.slice(0, q.multi);
          if (playerIndex && q.presentation === 'podium') chosen.reverse();
          else if (playerIndex) chosen[0] = q.options[1];
          await js(w, `document.querySelector('.driver-slot').click()`);
          await wait(w, `!!document.querySelector('.picker-dialog[open] .pick')`);
          for (const [slot, value] of chosen.entries()) {
            await js(w, `document.querySelectorAll('.picker-slots button')[${slot}].click()`);
            await js(w, `(() => {
              const el = [...document.querySelectorAll('.pick')].find(el => el.querySelector('.pick-name b').textContent === ${JSON.stringify(value)});
              if (!el || el.disabled) throw Error('Unavailable picker option'); el.click();
            })()`);
            if (slot === 0 && q.multi > 1) {
              await js(w, `document.querySelectorAll('.picker-slots button')[1].click()`);
              assert.equal(await js(w, `[...document.querySelectorAll('.pick')].find(el => el.querySelector('.pick-name b').textContent === ${JSON.stringify(value)}).disabled`), true);
            }
          }
          await click(w, '.picker-foot button', '保存选择');
          await wait(w, `!document.querySelector('.picker-dialog[open]')`);
        } else if (q.presentation === 'range') {
          await fill(w, '.range-answer input', playerIndex);
        } else {
          await js(w, `document.querySelectorAll('.quiz .option')[${playerIndex}].click()`);
        }
        if (questionIndex === 0 && playerIndex === 0) {
          await wait(w, `!document.querySelector('.boost-button').disabled`);
          await js(w, `document.querySelector('.boost-button').click()`);
          assert.equal(await js(w, `document.querySelector('.boost-button').getAttribute('aria-pressed')`), 'true');
        }
        if (playerIndex === 0) {
          await shot(w, q.presentation === 'picker' ? `predict-picker-${q.kind}` : `predict-${q.presentation}`);
          if (questionIndex === 0 || q.presentation === 'range') {
            w.setSize(650, 820);
            await shot(w, `predict-${q.presentation}-narrow`);
            assert.equal(await js(w, `(() => { const el = document.querySelector('.game-wrap'); return el.scrollWidth <= el.clientWidth + 1; })()`), true, 'quiz should not overflow horizontally');
            w.setSize(1280, 900);
          }
        }
      }
      await wait(w, `[...document.querySelectorAll('.nav button')].some(el => el.textContent.trim() === '保存预测' && !el.disabled)`);
      await click(w, '.nav button', '保存预测');
      await wait(w, `document.querySelector('.completion h2')?.textContent === 'COMPLETE'`);
      if (playerIndex === 0) await shot(w, 'predict-complete');
    }
    checks.push('two clients auto-connect despite obsolete saved URLs; no admin entry; complete all layouts, unique podium and double chip');
    assert.equal((await state()).rounds[0].participants, 2);
    const beforeOfficial = (await state()).leaderboard;
    await click(players[0], '.modes button', '官方预测');
    await wait(players[0], `document.querySelector('.head h1')?.textContent === '官方预测' && document.querySelectorAll('.race-card').length > 0`);
    assert.equal(await js(players[0], `document.querySelector('.modes').textContent.includes('不计入排名')`), false);
    assert.equal(await js(players[0], `!!document.querySelector('.account')`), false);
    await shot(players[0], 'official-overview');
    assert.deepEqual((await state()).leaderboard, beforeOfficial);
    checks.push('official prediction is separate, retains its own overview and does not modify the server leaderboard');
    now = Date.parse(round.deadline) + 1000;
    await admin.loadURL(base + '/?page=admin');
    await wait(admin, `!!document.querySelector('.access input') && !document.querySelector('.main[inert]') && document.querySelector('.connection').textContent.includes('已连接真人服务器')`);
    await fill(admin, '.access input', 'ui-test-admin');
    await click(admin, 'button', '进入管理');
    await wait(admin, `document.querySelectorAll('.round-select option').length > 1`);
    await fill(admin, '.round-select', round.id);
    await wait(admin, `document.querySelectorAll('.truth-question').length === 6`);
    for (const [questionIndex, q] of round.questions.entries()) {
      for (let slot = 0; slot < q.multi; slot++) {
        await js(admin, `(() => { const s = document.querySelectorAll('.truth-question')[${questionIndex}].querySelectorAll('select')[${slot}];
          s.value = ${JSON.stringify(q.options[slot])}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      }
    }
    await click(admin, 'button', '公布答案并结算');
    await wait(admin, `document.querySelector('.message').textContent.includes('答案已公布')`);
    const settled = await state();
    assert.deepEqual(settled.leaderboard.map(r => [r.name, r.points]), [['测试玩家甲', 198], ['测试玩家乙', 47]]);
    checks.push('admin settles ordered answers; exact positions and 2x chip yield 198 vs 47 points');
    for (const w of players) {
      await js(w, `document.querySelector('nav button[aria-label="排名"]').click()`);
      await wait(w, `document.querySelectorAll('.online-page tbody tr').length === 2 && document.querySelector('.online-page tbody tr td:nth-child(3)')?.textContent === '198'`);
      assert.equal(await js(w, `document.querySelectorAll('.online-page tbody tr')[1].querySelector('td:nth-child(3)').textContent`), '47');
    }
    for (const [i, w] of players.entries()) {
      await wait(w, `document.querySelector('.wallet b').textContent === '${i === 0 ? '10,198' : '10,047'}'`);
    }
    checks.push('both clients share the Hunao-only ranking; wallets add rewards to the initial 10,000 Pitcoins');
    await shot(players[0], 'ranking');
    players[0].setSize(650, 820);
    await shot(players[0], 'ranking-narrow');
    await finish(0);
  } catch (e) { await finish(1, e.stack); }
}).catch(e => finish(1, e.stack));
