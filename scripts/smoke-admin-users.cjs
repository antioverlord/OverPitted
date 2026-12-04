// Isolated UI regression: no real accounts, passwords, sessions or server data are touched.
const { app, BrowserWindow } = require('electron');
const { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const out = resolve('.cache/admin-users-ui');
mkdirSync(out, { recursive: true });
app.setPath('userData', resolve(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [];
let server, dataDir, window, finishing = false;
const timeout = setTimeout(() => finish(1, 'UI test timeout'), 120000);
async function finish(code, error) {
  if (finishing) return;
  finishing = true;
  clearTimeout(timeout);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, error }, null, 2));
  if (window && !window.isDestroyed()) window.destroy();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = code => window.webContents.executeJavaScript(code);
async function wait(code) {
  for (let i = 0; i < 150; i++) {
    if (await js(code)) return;
    await sleep(100);
  }
  throw Error('UI condition timed out: ' + code);
}
const fill = (selector, value) => js(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) throw Error('Missing field: ' + ${JSON.stringify(selector)});
  el.value = ${JSON.stringify(value)};
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
const click = (selector, label) => js(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el =>
    ${label === undefined ? 'true' : `el.textContent.trim() === ${JSON.stringify(label)}`});
  if (!el || el.disabled) throw Error('Missing or disabled button: ' + ${JSON.stringify(label ?? selector)});
  el.click();
})()`);
const userRow = id => `.users-table tbody tr[data-user-id="${id}"]`;
async function shot(name) {
  await window.webContents.capturePage();
  await wait(`!document.querySelector('.main[inert]')`);
  await sleep(250);
  writeFileSync(join(out, `${name}.png`), (await window.webContents.capturePage()).toPNG());
}

app.whenReady().then(async () => {
  const { createGameServer } = await import(pathToFileURL(resolve('server/app.mjs')).href);
  dataDir = mkdtempSync(join(tmpdir(), 'ovp-admin-users-'));
  let now = Date.now();
  const adminKey = 'isolated-user-management-test-key';
  server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey, clock: () => now });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, method = 'GET', data, token, status = 200) => {
    const response = await fetch(base + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
  const admin = (path, method, data, status) => request('/admin' + path, method, data, adminKey, status);
  const state = token => request('/state', 'GET', undefined, token);
  const publish = async (title, deadline) => {
    const round = await admin('/rounds', 'POST', {
      title, season: new Date(now).getFullYear(), deadline: new Date(deadline).toISOString(),
      questions: [{ id: 'winner', label: '谁会获胜？', points: 20, options: ['A', 'B'] }],
    }, 201);
    return admin(`/rounds/${round.id}/publish`, 'POST', { revision: round.revision });
  };

  try {
    const alice = await request('/register', 'POST', { name: '测试玩家甲', password: 'old-alice-password' });
    const bob = await request('/register', 'POST', { name: '测试玩家乙', password: 'bob-test-password' });
    let settled = await publish('已结算用户测试赛', now + 60000);
    const locked = await publish('删除后仍锁定题目', now + 3600000);
    await request(`/rounds/${settled.id}/entry`, 'PUT', { revision: settled.revision, answers: { winner: 'A' } }, alice.token);
    await request(`/rounds/${settled.id}/entry`, 'PUT', { revision: settled.revision, answers: { winner: 'B' } }, bob.token);
    await request(`/rounds/${locked.id}/entry`, 'PUT', { revision: locked.revision, answers: { winner: 'A' } }, alice.token);
    now += 61000;
    settled = await admin(`/rounds/${settled.id}/settle`, 'POST', { revision: settled.revision, answers: { winner: 'A' } });

    window = new BrowserWindow({ width: 1380, height: 940, show: false,
      webPreferences: { partition: 'admin-users-test', backgroundThrottling: false, contextIsolation: true } });
    await window.loadURL(base + '/?page=admin');
    await wait(`!!document.querySelector('.access input') && !document.querySelector('.main[inert]') && document.querySelector('.connection').textContent.includes('已连接真人服务器')`);
    await fill('.access input', adminKey);
    await click('button', '进入管理');
    await wait(`!!document.querySelector('.editor')`);
    await click('button', '用户管理');
    await wait(`document.querySelectorAll('.users-table tbody tr').length === 2`);
    await shot('users-desktop');
    await fill('.user-search input', '测试玩家甲');
    await wait(`document.querySelectorAll('.users-table tbody tr').length === 1`);
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(userRow(alice.user.id))})`), true);
    await fill('.user-search input', '');
    await wait(`document.querySelectorAll('.users-table tbody tr').length === 2`);
    checks.push('admin logs in, lists account statistics and filters users by name');

    await click(userRow(alice.user.id) + ' .rename-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    await fill('.user-new-name', '测试玩家新昵称');
    await click('.user-dialog .user-confirm');
    await wait(`!document.querySelector('.user-dialog[open]') && document.querySelector(${JSON.stringify(userRow(alice.user.id))}).textContent.includes('测试玩家新昵称')`);
    assert.equal((await state(alice.token)).user.name, '测试玩家新昵称');
    assert.equal((await state()).leaderboard[0].name, '测试玩家新昵称');

    await click(userRow(alice.user.id) + ' .reset-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    await fill('.user-new-password', 'new-alice-password');
    await fill('.user-password-confirm', 'new-alice-password');
    await click('.user-dialog .user-confirm');
    await wait(`!document.querySelector('.user-dialog[open]')`);
    assert.equal((await state(alice.token)).user, null);
    await request('/login', 'POST', { name: '测试玩家新昵称', password: 'old-alice-password' }, undefined, 401);
    const newAlice = await request('/login', 'POST', { name: '测试玩家新昵称', password: 'new-alice-password' });
    checks.push('nickname updates existing sessions and ranking; password reset invalidates previous sessions and password');

    await click(userRow(alice.user.id) + ' .disable-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    await click('.user-dialog .user-confirm');
    await wait(`!document.querySelector('.user-dialog[open]') && document.querySelector(${JSON.stringify(userRow(alice.user.id))}).textContent.includes('已封禁')`);
    assert.equal((await state(newAlice.token)).user, null);
    assert.deepEqual((await state()).leaderboard.map(r => r.id), [bob.user.id]);
    await request('/login', 'POST', { name: '测试玩家新昵称', password: 'new-alice-password' }, undefined, 403);
    await fill('.user-status', 'banned');
    await wait(`document.querySelectorAll('.users-table tbody tr').length === 1`);
    await click(userRow(alice.user.id) + ' .disable-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    await click('.user-dialog .user-confirm');
    await wait(`!document.querySelector('.user-dialog[open]') && document.querySelectorAll('.users-table tbody tr').length === 0`);
    await fill('.user-status', 'all');
    await wait(`document.querySelectorAll('.users-table tbody tr').length === 2`);
    assert.deepEqual((await state()).leaderboard.map(r => r.id), [alice.user.id, bob.user.id]);
    const restoredAlice = await request('/login', 'POST', { name: '测试玩家新昵称', password: 'new-alice-password' });
    window.setSize(650, 820);
    await shot('users-narrow');
    window.setSize(1380, 940);
    checks.push('ban revokes sessions and hides ranking; status filter works; unban restores the saved result');

    await click(userRow(alice.user.id) + ' .delete-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    assert.equal(await js(`document.querySelector('.user-dialog .user-confirm').disabled`), true);
    await fill('.user-delete-confirm', '错误的昵称');
    assert.equal(await js(`document.querySelector('.user-dialog .user-confirm').disabled`), true);
    await fill('.user-delete-confirm', '测试玩家新昵称');
    await wait(`!document.querySelector('.user-dialog .user-confirm').disabled`);
    await shot('delete-confirmation');
    await click('.user-dialog .user-cancel');
    assert.equal((await admin('/users')).length, 2, 'cancel preserves the account');
    await click(userRow(alice.user.id) + ' .delete-user');
    await wait(`!!document.querySelector('.user-dialog[open]')`);
    await fill('.user-delete-confirm', '测试玩家新昵称');
    await click('.user-dialog .user-confirm');
    await wait(`!document.querySelector('.user-dialog[open]') && document.querySelectorAll('.users-table tbody tr').length === 1`);
    assert.deepEqual((await admin('/users')).map(u => u.id), [bob.user.id]);
    assert.equal((await state(restoredAlice.token)).user, null);
    assert.equal((await state(bob.token)).user.id, bob.user.id);
    assert.deepEqual((await state()).leaderboard.map(r => r.id), [bob.user.id]);
    const persisted = JSON.parse(readFileSync(join(dataDir, 'game.json'), 'utf8'));
    assert.ok(persisted.users.every(u => u.id !== alice.user.id));
    assert.ok(persisted.entries.every(e => e.userId !== alice.user.id));
    assert.ok(persisted.sessions.every(s => s.userId !== alice.user.id));
    const frozenRound = (await admin('/rounds')).find(r => r.id === locked.id);
    assert.equal(frozenRound.participants, 0);
    assert.equal(frozenRound.hasEntries, true);
    await admin(`/rounds/${locked.id}`, 'PUT', { ...frozenRound,
      questions: [{ ...frozenRound.questions[0], label: '不应允许改变' }] }, 409);
    checks.push('delete requires exact nickname, cancel is harmless; confirmed delete removes only that user and keeps answered rounds frozen');
    await shot('users-after-delete');
    await finish(0);
  } catch (error) {
    if (window && !window.isDestroyed()) {
      try { writeFileSync(join(out, 'failure.png'), (await window.webContents.capturePage()).toPNG()); } catch {}
    }
    await finish(1, error.stack);
  }
}).catch(error => finish(1, error.stack));
