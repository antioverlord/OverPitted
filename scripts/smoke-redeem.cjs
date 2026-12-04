// End-to-end redemption checks against a disposable local server and the packaged desktop frontend.
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
protocol.registerSchemesAsPrivileged([{ scheme: 'ovp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const out = resolve('.cache/redeem-smoke');
mkdirSync(out, { recursive: true });
app.setPath('userData', join(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [];
let server, dataDir, win, finishing = false;
const timeout = setTimeout(() => finish(1, 'Redeem UI check timed out'), 150000);
async function finish(code, error) {
  if (finishing) return;
  finishing = true; clearTimeout(timeout);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, error }, null, 2));
  if (win && !win.isDestroyed()) win.destroy();
  if (server?.listening) await new Promise(r => server.close(r));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
const delay = ms => new Promise(r => setTimeout(r, ms));
const js = async code => {
  try { return await win.webContents.executeJavaScript(code, true); }
  catch (error) { throw new Error(String(error.message || error) + '\nRenderer expression: ' + code.slice(0, 180), { cause: error }); }
};
async function wait(condition) {
  for (let n = 0; n < 150; n++) { if (await js(condition)) return; await delay(80); }
  throw new Error('UI condition timed out: ' + condition);
}
const fill = (selector, value) => js(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing field');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const click = (selector, label) => js(`(() => {const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>${label === undefined ? 'true' : `e.textContent.trim()===${JSON.stringify(label)}`});if(!e||e.disabled)throw Error('Missing or disabled button');e.click()})()`);
const wallet = () => js("Number(document.querySelector('.wallet b').textContent.replace(/[^0-9]/g,''))");
const ready = () => wait("!!document.querySelector('nav')&&!document.querySelector('.main').inert&&getComputedStyle(document.querySelector('.shutter')).visibility==='hidden'");
async function shot(name) {
  await ready();
  await delay(160);
  writeFileSync(join(out, name + '.jpg'), (await win.webContents.capturePage()).toJPEG(82));
}
app.whenReady().then(async () => {
  ipcMain.handle('win:when-visible', () => {});
  ipcMain.handle('win:is-maximized', () => win?.isMaximized() ?? false);
  const { createGameServer } = await import(pathToFileURL(resolve('server/app.mjs')).href);
  dataDir = mkdtempSync(join(tmpdir(), 'ovp-redeem-ui-'));
  let now = Date.now();
  const adminKey = 'isolated-redeem-smoke-admin';
  const packagedDist = resolve('release/OverPitted/resources/app/dist');
  assert.ok(readFileSync(join(packagedDist, 'index.html'), 'utf8').includes('script'));
  server = createGameServer({ dataDir, distDir: packagedDist, adminKey, clock: () => now });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, method = 'GET', data, token, status = 200) => {
    const response = await fetch(base + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json(); assert.equal(response.status, status, JSON.stringify(result)); return result;
  };
  const admin = (path, method = 'GET', data, status = 200) => request('/admin' + path, method, data, adminKey, status);
  const state = token => request('/state', 'GET', undefined, token);
  const createCode = (label, amount, code, extra = {}) => admin('/redeem-codes', 'POST', { label, amount, code, ...extra }, 201);
  try {
    const valid = await createCode('客户端兑换回归奖励', 2000, 'TEST-REDEEM-2000', { maxUses: 2 });
    const expiring = await createCode('到期测试', 100, 'TEST-EXPIRING-100', { expiresAt: new Date(now + 1000).toISOString() });
    const disabled = await createCode('停用测试', 100, 'TEST-DISABLED-100');
    await admin(`/redeem-codes/${disabled.id}`, 'PUT', { revision: disabled.revision, enabled: false });
    let round = await admin('/rounds', 'POST', { title: '兑换不计入排行测试', season: new Date(now).getFullYear(), deadline: new Date(now + 3600000).toISOString(), questions: [{ id: 'winner', label: '谁会获胜？', points: 40, options: ['A', 'B'] }] }, 201);
    round = await admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
    win = new BrowserWindow({ width: 1280, height: 860, show: false,
      webPreferences: { partition: 'redeem-smoke', preload: resolve('electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    win.on('ready-to-show', () => win.showInactive());
    win.webContents.session.protocol.handle('ovp', async req => {
      const url = new URL(req.url);
      if (url.pathname === '/client-config.json') return Response.json({ serverUrl: base });
      return fetch(base + url.pathname + url.search);
    });
    await win.loadURL('ovp://app/?page=settings'); await ready();
    await js("localStorage.removeItem('overpitted.gacha.v1');localStorage.setItem('overpitted.pitcoins.v1','{\"coins\":500}');localStorage.setItem('overpitted.coins','500');for(const key of Object.keys(localStorage))if(key.startsWith('overpitted.session:'))localStorage.removeItem(key)");
    await win.loadURL('ovp://app/?page=settings'); await ready();
    await wait("!!document.querySelector('[data-testid=redeem-code]')");
    assert.equal(await js("!!document.querySelector('.name-input')||document.querySelector('main.body').textContent.includes('本地练习用户名')"), false);
    assert.equal(await js("document.querySelector('[data-testid=redeem-submit]').disabled"), true);
    assert.equal(await wallet(), 500);
    await shot('settings-login-required');
    checks.push('settings shows the redemption form and requires an online account');

    await click('nav button[aria-label="预测"]'); await wait("!!document.querySelector('.predict-container')");
    assert.equal(await js("!!document.querySelector('input[autocomplete=username]')"), false);
    await click('nav button[aria-label="排名"]');await wait("!!document.querySelector('.online-page')");assert.equal(await js("!!document.querySelector('input[autocomplete=username]')"),false);
    assert.equal(await js("document.querySelector('.online-page').textContent.includes('仅统计胡闹预测获得的 Pitcoins，初始 500 和官方预测奖励不计入排名。')"),false);
    await click('[data-testid=settings-login-link]'); await ready();
    await wait("!!document.querySelector('input[autocomplete=username]')");
    await click('[data-testid=register-submit]');assert.equal(await js("!!document.querySelector('input[autocomplete=username]')"),true,'native registration validation blocks empty credentials');
    await fill('input[autocomplete=username]', '兑换回归玩家'); await fill('input[autocomplete=current-password]', 'redeem-ui-password');
    await click('[data-testid=register-submit]');
    await wait("document.querySelector('.connection')?.textContent.includes('兑换回归玩家')&&!document.querySelector('input[autocomplete=username]')");
    const alice = await request('/login', 'POST', { name: '兑换回归玩家', password: 'redeem-ui-password' });
    await request(`/rounds/${round.id}/entry`, 'PUT', { revision: round.revision, answers: { winner: 'A' } }, alice.token);
    now = Date.parse(round.deadline) + 1000;
    await admin(`/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { winner: 'A' } });
    const initial = await state(alice.token);
    assert.equal(initial.points, 40); assert.equal(initial.redemptionCoins, 0);
    await win.loadURL('ovp://app/?page=gacha'); await ready();
    await wait("!!document.querySelector('[data-testid=gacha-draw-ten]')&&document.querySelector('.wallet b').textContent.replace(/[^0-9]/g,'')==='540'");
    assert.equal(await js("document.querySelector('[data-testid=gacha-draw-ten]').disabled"), true);
    await click('nav button[aria-label="设置"]'); await wait("!!document.querySelector('[data-testid=redeem-code]')");
    const redeem = async (code, expected) => {
      await fill('[data-testid=redeem-code]', code); await click('[data-testid=redeem-submit]');
      await wait(`document.querySelector('[data-testid=redeem-message]')?.textContent.replace(/,/g,'').includes(${JSON.stringify(expected)})`);
    };
    await redeem('test redeem 2000', '2000');
    await wait("document.querySelector('.wallet b').textContent.replace(/[^0-9]/g,'')==='2540'");
    assert.equal((await state(alice.token)).redemptionCoins, 2000);
    await wait("document.querySelector('[data-testid=redeem-history]')?.textContent.includes('客户端兑换回归奖励')");
    assert.equal(await js("document.querySelector('main.body').textContent.includes('不区分大小写。奖励不计入预测排行榜，抽卡消费记录保存在本机。')"),false);
    const afterClaim = await state(alice.token); assert.deepEqual(afterClaim.leaderboard, initial.leaderboard); assert.equal(afterClaim.points, 40);
    await shot('settings-redeemed');
    checks.push('a valid normalized code credits 2000 online Pitcoins, updates the wallet/history immediately, and leaves prediction ranking unchanged');
    for (const [code, message] of [[valid.code, '已经'], ['TEST-INVALID-0000', '无效'], [expiring.code, '过期'], [disabled.code, '无效']]) {
      await redeem(code, message); assert.equal(await wallet(), 2540); assert.equal((await state(alice.token)).redemptionCoins, 2000);
    }
    checks.push('duplicate, invalid, expired and disabled codes show errors without adding coins');
    await win.loadURL('ovp://app/?page=settings'); await ready(); await wait("document.querySelector('[data-testid=redeem-history]')?.textContent.includes('客户端兑换回归奖励')");
    assert.equal(await wallet(), 2540);
    await click('nav button[aria-label="抽卡"]'); await wait("!!document.querySelector('[data-testid=gacha-draw-ten]')&&!document.querySelector('[data-testid=gacha-draw-ten]').disabled");
    await js('void(Math.random=()=>0.9)'); await click('[data-testid=gacha-draw-ten]');
    await wait("document.querySelector('dialog')?.dataset.phase==='ready'&&document.querySelectorAll('.reveal-card').length===10");
    await click('[data-testid=gacha-results-close]'); await wait("!document.querySelector('dialog')?.open");
    const gacha = await js("JSON.parse(localStorage.getItem('overpitted.gacha.v1'))");
    assert.equal(gacha.localSpent, 500); assert.equal(gacha.onlineSpent[JSON.stringify([base, alice.user.id])], 1100);
    assert.equal(await wallet(), 940 + gacha.recycledCoins);
    assert.deepEqual((await state(alice.token)).leaderboard, initial.leaderboard);
    assert.equal((await state(alice.token)).redemptionCoins, 2000);
    checks.push('claimed credits enable ten-pull spending; local and per-account online ledgers debit correctly while redemption totals and prediction ranking stay intact');
    await win.loadURL('ovp://app/?page=settings'); await ready(); await wait("!!document.querySelector('[data-testid=redeem-code]')");
    assert.equal(await wallet(), 940 + gacha.recycledCoins);
    win.setSize(1024, 700); await js("[...document.querySelectorAll('.theme')].find(b=>b.querySelector('.t-main b')?.textContent.trim()==='Mercedes').click()");
    await js("document.querySelector('[data-testid=redeem-code]').scrollIntoView({block:'center'})");
    await shot('settings-redeem-dark-compact');
    assert.equal(await js("document.querySelector('main.body').scrollWidth<=document.querySelector('main.body').clientWidth+1"), true);
    await click('[data-testid=logout]');
    await wait("!!document.querySelector('input[autocomplete=username]')");
    assert.equal(await wallet(), gacha.recycledCoins);
    await fill('input[autocomplete=username]', '兑换回归另一玩家'); await fill('input[autocomplete=current-password]', 'redeem-other-password'); await click('[data-testid=register-submit]');
    await wait("document.querySelector('.connection')?.textContent.includes('兑换回归另一玩家')&&!document.querySelector('input[autocomplete=username]')");
    assert.equal(await wallet(), gacha.recycledCoins);
    await click('nav button[aria-label="设置"]'); await wait("!!document.querySelector('[data-testid=redeem-code]')");
    assert.equal(await js("document.querySelector('[data-testid=redeem-history]')?.textContent.includes('客户端兑换回归奖励')||false"), false);
    await redeem(valid.code, '2000'); assert.equal(await wallet(), 2000 + gacha.recycledCoins);
    assert.deepEqual((await state(alice.token)).leaderboard, initial.leaderboard);
    checks.push('redeemed credits survive reload, fit compact dark settings, and belong to the signed-in account; a second account can independently claim an available code');
    const managed = await admin('/redeem-codes'); assert.equal(managed.find(c => c.id === valid.id).usedCount, 2); assert.equal(managed.some(c => Object.hasOwn(c, 'code') || Object.hasOwn(c, 'codeHash')), false);
    await click('[data-testid=logout]');
    await wait("!!document.querySelector('input[autocomplete=username]')");
    await fill('input[autocomplete=username]', '兑换回归玩家'); await fill('input[autocomplete=current-password]', 'redeem-ui-password'); await click('[data-testid=login-submit]');
    await wait("document.querySelector('.connection')?.textContent.includes('兑换回归玩家')&&!document.querySelector('input[autocomplete=username]')");
    assert.equal(await wallet(), 940 + gacha.recycledCoins);
    checks.push('switching back restores the original account credits minus its own gacha spending');
    for(const name of ['预测','排名']){await click(`nav button[aria-label="${name}"]`);await ready();assert.equal(await js("!!document.querySelector('input[autocomplete=username],[data-testid=logout]')"),false)}
    checks.push('registration, login and logout are centralized in Settings; prediction/ranking contain no credential forms or logout controls');
    await finish(0);
  } catch (error) { try { if (win) await shot('failure'); } catch {} await finish(1, String(error.stack || error)); }
}).catch(error => finish(1, String(error.stack || error)));
