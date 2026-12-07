// Isolated feature UI regression with synthetic content and an existing brand image as the upload fixture.
// Requires a current web build. No real accounts, persisted app profiles or deployment data are changed.
const { app, BrowserWindow } = require('electron');
const { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const output = resolve('.cache/admin-customization-ui');
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [], rendererErrors = [], layoutWarnings = [], screenshots = [];
let phase = 'startup';
let server, dataDir, adminWindow, playerWindow, target, finishing = false;
const deadline = setTimeout(() => finish(1, 'UI regression timeout'), 180000);
const pause = ms => new Promise(done => setTimeout(done, ms));
const js = code => target.webContents.executeJavaScript(code);
async function wait(code) {
  for (let i = 0; i < 180; i++) { if (await js(code)) return; await pause(100); }
  throw new Error('UI condition timed out: ' + code);
}
const fill = (selector, value) => js(`(() => {
  const input=document.querySelector(${JSON.stringify(selector)});
  if(!input || input.disabled)throw Error('Missing or disabled input: '+${JSON.stringify(selector)});
  input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
})()`);
const click = (selector, label) => js(`(() => {
  const button=[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>${label === undefined ? 'true' : `el.textContent.trim()===${JSON.stringify(label)}`});
  if(!button || button.disabled)throw Error('Missing or disabled button: '+${JSON.stringify(label ?? selector)});button.click();
})()`);
async function shot(name) {
  await target.webContents.capturePage();
  await wait(`!document.querySelector('.main[inert]')`);
  await js(`document.querySelector('.admin-page')?.scrollTo({top:0,behavior:'instant'})`);
  await pause(250);
  await target.webContents.capturePage();
  await pause(100);
  const file = join(output, name + '.png');
  writeFileSync(file, (await target.webContents.capturePage()).toPNG()); screenshots.push(file);
}
function createWindow(partition) {
  const window = new BrowserWindow({ width: 1380, height: 980, show: false, webPreferences: { partition, backgroundThrottling: false, contextIsolation: true } });
  window.webContents.on('console-message', (_event, level, message) => {
    if (level < 3 || /ERR_BLOCKED_BY_CLIENT|Failed to load resource/.test(message)) return;
    const entry={message,page:window.webContents.getURL(),phase};
    if(message==='ResizeObserver loop completed with undelivered notifications.')layoutWarnings.push(entry);else rendererErrors.push(entry);
  });
  window.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details.reason));
  return window;
}
async function finish(code, error) {
  if (finishing) return; finishing = true; clearTimeout(deadline);
  if (code && target && !target.isDestroyed()) {
    try { writeFileSync(join(output, 'failure.png'), (await target.webContents.capturePage()).toPNG());
      writeFileSync(join(output, 'failure-dom.txt'), await js('document.body.innerText')); } catch {}
  }
  writeFileSync(join(output, 'result.json'), JSON.stringify({ passed: code === 0, fixture: 'isolated synthetic schedule, image, gacha configuration and prediction round', checks, rendererErrors, layoutWarnings, screenshots, error }, null, 2));
  for (const window of [adminWindow, playerWindow]) if (window && !window.isDestroyed()) window.destroy();
  if (server?.listening) await new Promise(done => server.close(done));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
app.whenReady().then(async () => {
  try {
    const { createGameServer } = await import(pathToFileURL(resolve('server/app.mjs')).href);
    dataDir = mkdtempSync(join(tmpdir(), 'ovp-admin-customization-'));
    const adminKey = 'isolated-customization-test-key';
    let now = Date.now();
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey, clock: () => now });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (path, method = 'GET', data, token = adminKey, status = 200) => {
      const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      const value = await res.json(); assert.equal(res.status, status, JSON.stringify(value)); return value;
    };
    const localInput = value => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    adminWindow = createWindow('admin-customization-admin'); playerWindow = createWindow('admin-customization-player');
    for (const window of [adminWindow, playerWindow]) window.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(base) && !details.url.startsWith('data:') && !details.url.startsWith('devtools:') }));
    target = adminWindow;
    await target.loadURL(base + '/?page=admin');
    await wait(`!!document.querySelector('.access input') && !document.querySelector('.main[inert]') && document.querySelector('.connection')?.textContent.includes('已连接真人服务器')`);
    await fill('.access input', adminKey); await click('button', '进入管理'); await wait(`!!document.querySelector('.admin-tabs')`);

    await click('.admin-tabs button', '日程与图片');
    await wait(`document.querySelector('.content-editor select') && !document.querySelector('.content-editor fieldset')?.disabled`);
    const source = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
    const original = source.races.find(race => race.slug === 'china') || source.races[0];
    await fill('.content-editor form > fieldset > label select', original.slug);
    await wait(`document.querySelectorAll('.session-row').length > 0`);
    const updatedStart = new Date(Date.parse(original.sessions[0].startUtc) + 10 * 60000).toISOString();
    await fill('.session-row input[type="datetime-local"]', localInput(updatedStart));
    await click('.content-editor button', '保存日程');
    await wait(`document.querySelector('.content-editor').textContent.includes('日程已保存')`);
    let saved = await request('/season-content');
    assert.equal(saved.schedules[0].sessions.find(item => item.key === original.sessions[0].key).startUtc, new Date(localInput(updatedStart)).toISOString());
    await shot('01-schedule-editor');
    target = playerWindow; await target.loadURL(base + `/?page=schedule&year=${source.season}&race=${original.slug}`);
    const timeText = localInput(updatedStart).slice(-5);
    await wait(`!document.querySelector('.main[inert]') && document.body.innerText.includes(${JSON.stringify(timeText)})`);
    checks.push('admin changes a session; public schedule displays the saved local time');
    target = adminWindow; await click('.content-editor button', '恢复默认日程');
    await wait(`document.querySelector('.content-editor').textContent.includes('已恢复为默认内容')`);
    assert.equal((await request('/season-content')).schedules.length, 0);
    checks.push('restoring schedule removes only the override and keeps built-in source data');

    await click('.content-editor .tabs button', '车队 / 车手图片');
    await fill('.content-editor input[list="season-content-names"]', 'Lewis Hamilton');
    const png = readFileSync('public/branding/overpitted-icon.png').toString('base64');
    await js(`(() => { const bytes=Uint8Array.from(atob(${JSON.stringify(png)}),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],'isolated-image.png',{type:'image/png'}));const input=document.querySelector('.content-editor input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await wait(`document.querySelector('.content-editor .image-editor input[type=text]')?.value.startsWith('/media/') && !document.querySelector('.content-editor fieldset')?.disabled`);
    await click('.content-editor button', '保存图片');
    await wait(`document.querySelector('.content-editor').textContent.includes('图片已保存')`);
    saved = await request('/season-content');
    assert.equal(saved.images.length, 1); assert.equal(saved.images[0].name, 'Lewis Hamilton');
    const uploaded = saved.images[0].image;
    await shot('02-image-editor-fixture');
    target = playerWindow; await target.loadURL(base + '/?page=profile');
    await wait(`(() => { const img=document.querySelector('img[alt="Lewis Hamilton"]');return img?.getAttribute('src')===${JSON.stringify(uploaded)} && img.complete && img.naturalWidth>0; })()`);
    checks.push('admin file input uploads a PNG under 1 MB; player profile decodes the persisted image');

    target = adminWindow; await click('.admin-tabs button', '抽卡规则');
    await wait(`document.querySelector('.gacha-settings fieldset') && !document.querySelector('.gacha-settings fieldset').disabled`);
    await fill('.rates-grid label:nth-child(1) input', '79'); await fill('.rates-grid label:nth-child(2) input', '13');
    await fill('.pity-grid label:nth-child(1) input', '12'); await fill('.pity-grid label:nth-child(2) input', '34');
    await click('.gacha-settings button', '保存配置');
    await wait(`document.querySelector('.gacha-settings .message')?.textContent.includes('抽卡配置已保存')`);
    let config = await request('/gacha/config');
    assert.equal(config.rates.common, 79); assert.equal(config.rates.rare, 13); assert.equal(config.pity.skin, 12); assert.equal(config.pity.legendary, 34);
    await click('.gacha-settings button', '刷新配置');
    await wait(`!document.querySelector('.gacha-settings fieldset').disabled && document.querySelector('.pity-grid label:nth-child(2) input').value==='34'`);
    await shot('03-gacha-rules');
    const player = await request('/register', 'POST', { name: '定制功能测试玩家', password: 'isolated-player-password' }, undefined);
    target = playerWindow; await js(`localStorage.setItem('overpitted.session:'+location.origin,${JSON.stringify(player.token)})`);
    await target.loadURL(base + '/?page=gacha');
    await wait(`document.querySelector('[data-pity="skin"]')?.textContent.includes('/ 12') && document.querySelector('[data-pity="legendary"]')?.textContent.includes('/ 34')`);
    await click('[data-testid="gacha-rules"]');
    await wait(`document.querySelector('.rules-body')?.textContent.includes('79%') && document.querySelector('.rules-body')?.textContent.includes('使用服务器当前配置')`);
    await shot('04-player-gacha-rules');
    checks.push('admin edits and reloads probabilities and independent pity; signed-in player sees server values');

    target = adminWindow; await click('.admin-tabs button', '比赛管理');
    await fill('.round-fields label:nth-child(1) input', '活动日倍数 · 隔离界面测试');
    await fill('.round-fields input[type="datetime-local"]', localInput(now + 86400000));
    while (await js(`document.querySelectorAll('.question-editor').length > 1`)) {
      await js(`document.querySelector('.question-editor:last-of-type').open=true`);
      await click('.question-editor:last-of-type button', '删除这道题');
    }
    await fill('.question-editor .presentation', 'choices');
    await fill('.question-editor .question-label', '活动日测试题：是否获得奖励？');
    await fill('.question-editor fieldset > label input', '基础奖励 10 Pitcoins，活动倍数与本题倍数叠加后为 200。');
    await click('button', '全部题目 ×10');
    await fill('.question-multiplier input', '2');
    await click('.editor .actions button', '保存草稿');
    await wait(`document.querySelector('.round-select')?.value && document.body.innerText.includes('草稿已保存')`);
    let rounds = await request('/admin/rounds');
    let round = rounds.find(item => item.title === '活动日倍数 · 隔离界面测试');
    assert.equal(round.multiplier, 10); assert.equal(round.questions[0].multiplier, 2);
    await click('.round-management .toolbar button', '重新载入');
    await wait(`document.querySelector('[aria-label="整场活动倍数"]')?.value==='10' && document.querySelector('.question-multiplier input')?.value==='2'`);
    await shot('05-prediction-multipliers');
    await click('button', '保存并发布给玩家');
    await wait(`document.body.innerText.includes('已发布，玩家现在可以参与胡闹预测')`);
    round = (await request('/admin/rounds')).find(item => item.id === round.id);
    target = playerWindow; await target.loadURL(base + '/?page=predict');
    await wait(`document.querySelector('.race-card h2')?.textContent.includes('活动日倍数')`);
    await click('.race-card button');
    await wait(`document.querySelector('.multiplier-note')?.textContent.includes('×20') && document.querySelector('.option-points')?.textContent.trim().startsWith('200')`);
    assert.equal(await js(`document.body.innerText.includes('活动奖励 ×10')`), true);
    await shot('06-player-multiplied-rewards');
    await click('.options .option'); await click('button', '保存预测');
    await wait(`document.querySelector('#completion-title')?.textContent==='COMPLETE'`);
    now = Date.parse(round.deadline) + 1000;
    const settled = await request(`/admin/rounds/${round.id}/settle`, 'POST', { revision: round.revision, answers: { [round.questions[0].id]: round.questions[0].options[0] } });
    assert.ok(settled.result);
    const state = await request('/state', 'GET', undefined, player.token);
    assert.equal(state.rounds.find(item => item.id === round.id).mine.score.points, 200);
    checks.push('draft and refresh retain round ×10 and question ×2; player sees 200 Pitcoins and settlement awards 200');

    target = adminWindow; await click('.admin-tabs button', '日程与图片');
    await wait(`document.querySelector('.content-editor fieldset') && !document.querySelector('.content-editor fieldset').disabled`);
    phase = 'narrow-window-resize';
    adminWindow.setSize(920, 900); await pause(200);
    await shot('07-admin-narrow');
    const overflow = await js(`(() => { const el=document.querySelector('.content-editor');return {width:el.clientWidth,scrollWidth:el.scrollWidth}; })()`);
    assert.ok(overflow.scrollWidth <= overflow.width + 2, JSON.stringify(overflow));
    checks.push('content editor fits the narrower application window without horizontal overflow');
    const warningCount=layoutWarnings.length;
    await pause(1500);
    assert.equal(layoutWarnings.length,warningCount,'layout observer should settle after the resize');
    assert.ok(layoutWarnings.length<=1,JSON.stringify(layoutWarnings));
    assert.deepEqual(rendererErrors, []);
    await finish(0);
  } catch (error) { await finish(1, error?.stack || String(error)); }
});
