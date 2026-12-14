// Isolated layout regression: no production accounts or saved predictions are changed.
const { app, BrowserWindow, protocol, ipcMain } = require('electron');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
protocol.registerSchemesAsPrivileged([{ scheme: 'ovp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const out = resolve(process.env.OVP_TEST_OUTPUT || '.cache/predict-layout');
mkdirSync(out, { recursive: true });
app.setPath('userData', resolve(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [], measurements = [];
let server, dataDir, win, finished = false;
const timeout = setTimeout(() => finish(1, 'layout test timed out'), 180000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = code => win.webContents.executeJavaScript(code);
async function wait(code) {
  for (let i = 0; i < 150; i++) { if (await js(code)) return; await sleep(100); }
  throw Error('Timed out: ' + code);
}
async function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (error) console.error(error);
  if (error && win && !win.isDestroyed()) {
    try { writeFileSync(join(out, 'failure.png'), (await win.webContents.capturePage()).toPNG()); } catch {}
  }
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, measurements, error }, null, 2));
  if (win && !win.isDestroyed()) win.destroy();
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
const clickText = (selector, text) => js(`(() => {
  const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim() === ${JSON.stringify(text)});
  if (!button || button.disabled) throw Error('Missing active button: ' + ${JSON.stringify(text)});
  button.click();
})()`);
async function resize(width, height) {
  win.setContentSize(width, height);
  await wait(`Math.abs(innerWidth - ${width}) <= 1 && Math.abs(innerHeight - ${height}) <= 1`);
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
}
async function geometry() {
  return js(`(() => {
    const selectors = { game: '.game-wrap', stage: '.quiz-scroll', footer: '.q-foot', dots: '.dots', previous: '.q-foot .nav button:first-child', next: '.q-foot .nav button:last-child', status: '.save-message', title: '.quiz h2' };
    const rects = Object.fromEntries(Object.entries(selectors).map(([key, selector]) => {
      const el = document.querySelector(selector); if (!el) throw Error('Missing ' + selector);
      const r = el.getBoundingClientRect(); return [key, { x:r.x, y:r.y, width:r.width, height:r.height }];
    }));
    return { ...rects, viewport: { width:innerWidth,height:innerHeight }, scrollTop:document.querySelector('.quiz-scroll').scrollTop,
      scrollHeight:document.querySelector('.quiz-scroll').scrollHeight, clientHeight:document.querySelector('.quiz-scroll').clientHeight,
      overflow: ['.game-wrap', '.quiz-scroll', '.answer-area'].some(selector => {
        const el = document.querySelector(selector); return el.scrollWidth > el.clientWidth + 1;
      }) };
  })()`);
}
function stable(before, after, context) {
  for (const key of ['game', 'stage', 'footer', 'dots', 'previous', 'next', 'status']) {
    for (const field of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(before[key][field] - after[key][field]) <= 1,
        `${context}: ${key}.${field} moved from ${before[key][field]} to ${after[key][field]}`);
    }
  }
}
function visible(rects, context) {
  for (const key of ['footer', 'dots', 'previous', 'next']) {
    const r = rects[key];
    assert.ok(r.x >= -1 && r.y >= -1 && r.x + r.width <= rects.viewport.width + 1 && r.y + r.height <= rects.viewport.height + 1,
      `${context}: ${key} outside viewport`);
  }
  assert.equal(rects.overflow, false, `${context}: quiz overflows horizontally`);
  assert.ok(rects.title.y >= rects.stage.y - 1 && rects.title.y < rects.stage.y + rects.stage.height,
    `${context}: question title starts outside the visible content area`);
}
async function shot(name) {
  await win.webContents.capturePage();
  await wait(`[...document.querySelectorAll('.quiz img')].every(img => img.complete && img.naturalWidth > 0)`);
  await sleep(100);
  writeFileSync(join(out, name + '.png'), (await win.webContents.capturePage()).toPNG());
}

app.whenReady().then(async () => {
  ipcMain.handle('win:when-visible', () => {});
  ipcMain.handle('win:is-maximized', () => false);
  const { createGameServer } = await import(pathToFileURL(resolve('server/app.mjs')).href);
  dataDir = mkdtempSync(join(tmpdir(), 'ovp-layout-'));
  const now = Date.now(), future = new Date(now + 86400000).toISOString();
  server = createGameServer({ dataDir, distDir: resolve(process.env.OVP_TEST_DIST || 'dist'), adminKey: 'layout-admin', clock: () => now });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, method, body, token) => {
    const response = await fetch(base + '/api' + path, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
    const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); return result;
  };
  const drivers = ['Kimi Antonelli', 'George Russell', 'Max Verstappen', 'Lando Norris'];
  const question = (id, presentation, kind, options, extra = {}) => ({ id, label: id, points: 10, presentation, kind, options, ...extra });
  const questions = [
    question('podium', 'podium', 'driver', drivers, { label: '领奖台上的车手', multi: 3, ordered: true }),
    question('driver-picker', 'picker', 'driver', drivers, { label: '谁会获得杆位？' }),
    question('duel', 'duel', 'driver', drivers.slice(0, 2), { label: '哪位车手会先完成比赛？' }),
    question('choices', 'choices', 'choice', ['会', '不会'], { label: '是否会出动安全车？' }),
    question('range', 'range', 'choice', Array.from({ length: 11 }, (_, i) => String(i)), { label: '预计有几位车手退赛？' }),
    question('team-picker', 'picker', 'team', ['Mercedes', 'McLaren', 'Ferrari'], { label: '哪支车队获胜？' }),
    ...Array.from({ length: 22 }, (_, i) => question('extra-' + i, 'choices', 'choice', ['会', '不会'], { label: `预测题目 ${i + 7}` })),
    question('long', 'choices', 'choice', Array.from({ length: 30 }, (_, i) => `第${i + 1}个选项：在不同天气与安全车条件下的比赛结果`),
      { label: '请综合考虑天气、轮胎策略、发车位置与安全车等因素，选择你认为最有可能出现的比赛结果。'.repeat(3), hint: '这是用于验证长题目和较多选项时仍能固定导航位置的自定义题目。'.repeat(10) }),
    question('last', 'choices', 'choice', ['会', '不会'], { label: '最后一题' }),
  ];
  let round = await request('/admin/rounds', 'POST', { title: '布局稳定性测试', season: new Date(now).getFullYear(), deadline: future, questions }, 'layout-admin');
  round = await request(`/admin/rounds/${round.id}/publish`, 'POST', { revision: round.revision }, 'layout-admin');
  const player = await request('/register', 'POST', { name: '布局测试玩家', password: 'layout-password' });
  const data = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
  // Layout fixtures use existing bundled portraits, avoiding network-dependent captures.
  const portraits = readdirSync('public/season-visuals/2026/drivers');
  for (const driver of data.drivers) {
    const key = driver.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const portrait = portraits.find(name => name.startsWith(key + '-'));
    if (portrait) driver.headshot = '/season-visuals/2026/drivers/' + portrait;
  }
  const race = data.races.find(r => r.slug === 'abu-dhabi');
  race.sessions = [{ key:'qualifying', label:'排位赛', order:1, name:'Qualifying', startUtc:future, endUtc:future }];
  race.results = { race:[], qualifying:[], sprint:[], sprintQualifying:[], practice:[] };
  data.races = [race];
  const feed = JSON.parse(readFileSync('public/predict/snapshot.json', 'utf8'));
  feed.schedule = [feed.schedule.find(r => r.id === 23)];
  feed.schedule[0].deadline = future;
  const officialGame = feed.games[23];
  const published = structuredClone(officialGame);
  officialGame.questions.forEach(q => { q.Status = 2; q.Answer = []; });
  win = new BrowserWindow({ width:1280, height:900, show:false, webPreferences: { preload:resolve('electron/preload.cjs'), partition:'predict-layout', backgroundThrottling:false, contextIsolation:true } });
  win.webContents.setAudioMuted(true);
  win.webContents.session.protocol.handle('ovp', async req => {
    const url = new URL(req.url);
    if (url.pathname === '/client-config.json') return Response.json({ serverUrl:base });
    if (url.pathname === '/f1/data') return Response.json(data);
    if (url.pathname === '/f1/check') return Response.json({ data, changed:false });
    if (url.pathname === '/predict/snapshot.json') return Response.json(feed);
    if (url.pathname === '/f1/predict') return Response.json({ schedule:feed.schedule, game:officialGame, updatedAt:new Date(now).toISOString() });
    return fetch((process.env.OVP_TEST_FRONTEND || base) + url.pathname + url.search);
  });
  await win.loadURL('ovp://app/?page=predict');
  await wait(`!!document.querySelector('.account') && !document.querySelector('.main[inert]')`);
  await js(`localStorage.setItem(${JSON.stringify('overpitted.session:' + base)}, ${JSON.stringify(player.token)})`);
  await win.loadURL('ovp://app/?page=predict');
  await wait(`!document.querySelector('.prediction-account') && !!document.querySelector('.race-card') && !document.querySelector('.main[inert]')`);
  await js('document.fonts.ready');
  for (const mode of ['hunao', 'official']) {
    if (mode === 'official') {
      await clickText('.modes button', '官方预测');
      await wait(`document.querySelector('.head h1')?.textContent === '官方预测' && document.querySelectorAll('.race-card').length === 1 && !document.querySelector('.source button').disabled`);
      assert.match(await js(`document.querySelector('.head').textContent`), /积分 ×50/);
    }
    await clickText('.race-card button', '做出预测');
    const count = mode === 'hunao' ? 30 : 10;
    await wait(`document.querySelectorAll('.dot').length === ${count} && !!document.querySelector('.quiz-scroll') && !document.querySelector('.source button').disabled`);
    for (const [width, height] of [[1280,900], [1280,720], [650,820]]) {
      await resize(width, height);
      await js(`document.querySelector('.dot').click()`);
      await wait(`document.querySelector('.dot[aria-current="step"]')?.getAttribute('aria-label') === '第 1 题'`);
      await sleep(40);
      const initial = await geometry();
      visible(initial, `${mode} ${width}x${height}`);
      for (let index = 0; index < count; index++) {
        const rects = await geometry();
        if (mode === 'official') assert.match(await js(`document.querySelector('.multiplier-note').textContent`), /积分 ×50/);
        stable(initial, rects, `${mode} ${width}x${height} question ${index + 1}`);
        visible(rects, `${mode} ${width}x${height} question ${index + 1}`);
        measurements.push({ mode, size:[width,height], question:index + 1, rects });
        if (mode === 'hunao' && [0,2,28].includes(index)) await shot(`${mode}-${questions[index].id}-${width}x${height}`);
        if (mode === 'official' && [0,7].includes(index) && height === 900) await shot(`${mode}-${index + 1}-${width}x${height}`);
        if (mode === 'hunao' && index === 28) {
          assert.ok(rects.scrollHeight > rects.clientHeight + 50, 'long question should scroll inside the stage');
          await js(`document.querySelector('.quiz-scroll').scrollTop = 100000`);
          assert.ok((await geometry()).scrollTop > 0);
          stable(initial, await geometry(), 'scrolling long content does not move footer');
        }
        if (index < count - 1) {
          await wait(`!document.querySelector('.q-foot .nav button:last-child').disabled`);
          await clickText('.q-foot .nav button', '下一题');
          await wait(`document.querySelector('.dot[aria-current="step"]')?.getAttribute('aria-label') === '第 ${index + 2} 题'`);
          assert.equal((await geometry()).scrollTop, 0, 'new questions begin at the top of the content area');
        }
      }
      assert.equal(await js(`document.querySelector('.q-foot .nav button:last-child').textContent.trim()`), '保存预测');
      assert.equal(await js(`document.querySelector('.q-foot .nav button:last-child').disabled`), true);
      assert.match(await js(`document.querySelector('.save-message').textContent`), /未完成/);
      checks.push(`${mode}: ${count} questions at ${width}x${height}, including fixed last-step hint/save button`);
    }
  }
  // Submit through the real controls. The first podium pick is worth 5 before scaling.
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  for (const [index, q] of officialGame.questions.entries()) {
    await click(`.dot:nth-child(${index + 1})`);
    await wait(`document.querySelector('.quiz').dataset.question === 'official:${q.Id}'`);
    const expected = Number(q.Options[0].Points) * 50;
    if ([1, 2].includes(q.OptionTemplateId)) {
      await click('.place-1 .driver-slot');
      await wait(`!!document.querySelector('dialog[open] .pick')`);
      assert.equal(await js(`document.querySelector('.pick-points').textContent.trim()`), `${expected} Pitcoins`);
      for (let slot = 1; slot <= q.Config.ChoiceLimit; slot++) await click(`.pick:nth-child(${slot})`);
      await click('.picker-foot .primary');
      if (!index) await click('.boost-button');
    } else if (q.OptionTemplateId === 6) {
      await click('.range-stops button');
      assert.equal(await js(`document.querySelector('output small').textContent`), `${expected} Pitcoins`);
    } else {
      assert.equal(await js(`document.querySelector('.option-points').textContent.trim()`), `${expected} Pitcoins`);
      await click('.option');
    }
  }
  await clickText('.q-foot .nav button', '保存预测');
  await wait(`!!document.querySelector('#completion-title')`);
  const entry = `JSON.parse(localStorage.getItem('overpitted.predict')).entries['abu-dhabi']`;
  assert.equal(await js(`${entry}.officialQuestions[0].options[0].points`), 5);
  assert.equal(await js(`${entry}.answers[${entry}.officialQuestions[0].id]`), 'Kimi Antonelli|George Russell|Max Verstappen');
  await clickText('.completion button', '返回预测');
  await clickText('.race-card button', '修改预测');
  await click('.boost-button');
  await wait(`document.querySelector('.boost-button').getAttribute('aria-pressed') === 'false'`);
  feed.schedule[0].deadline = new Date(now - 1000).toISOString();
  officialGame.questions = published.questions;
  await clickText('.source button', '刷新题目');
  await wait(`document.querySelectorAll('.my-choice').length === 3 && ${entry}.settled`);
  assert.match(await js(`document.querySelector('.result-answer').textContent`), /双倍卡 ×2/);
  assert.deepEqual(await js(`[...document.querySelectorAll('.result-choice')].map(row => [...row.querySelectorAll('b,small')].map(el => el.textContent).join(' '))`),
    ['P1 维斯塔潘 500 Pitcoins', 'P2 皮亚斯特里 700 Pitcoins', 'P3 安东内利 250 Pitcoins']);
  assert.deepEqual(await js(`[...document.querySelectorAll('.my-choice span')].map(el => el.textContent)`), ['安东内利', '拉塞尔', '维斯塔潘']);
  const reward = await js(`${entry}.reward`);
  assert.equal(reward, ((5 + 10) * 2 + 10 + 10) * 50);
  for (const [width, height] of [[650,820], [1280,720]]) {
    await resize(width, height);
    const initial = await geometry();
    for (let i = 0; i < published.questions.length; i++) {
      await click(`.dot:nth-child(${i + 1})`);
      await sleep(40);
      const rects = await geometry();
      visible(rects, `answers ${width} Q${i + 1}`);
      stable(initial, rects, `answers ${width} Q${i + 1}`);
      assert.equal(await js(`document.querySelectorAll('.result-choice').length`), published.questions[i].Answer.length);
      assert.equal(await js(`document.querySelectorAll('.my-choice').length`), published.questions[i].Config.ChoiceLimit);
      if (!i) await shot(`results-${width}`);
    }
  }
  await clickText('.q-foot .nav button', '返回预测');
  await wait(`document.querySelector('.race-card')?.textContent.includes('已得 ${reward} Pitcoins')`);
  await clickText('.race-card button', '查看答案');
  await wait(`!!document.querySelector('.result-answer')`);
  assert.equal(await js(`${entry}.reward`), reward);
  checks.push('official: submit base points, discard unsaved edits on lock, review answers and selections across sizes');
  await js(`localStorage.removeItem('overpitted.predict')`);
  await win.loadURL('ovp://app/?page=predict');
  await wait(`!!document.querySelector('.modes') && !document.querySelector('.main[inert]')`);
  await clickText('.modes button', '官方预测');
  await wait(`document.querySelector('.race-card button')?.textContent === '查看答案'`);
  await clickText('.race-card button', '查看答案');
  await wait(`document.querySelector('.result-answer')?.textContent.includes('未作答')`);
  assert.equal(await js(`document.querySelectorAll('.result-choice').length`), 3);
  checks.push('official: published answers are visible without an entry');
  await finish(0);
}).catch(error => finish(1, error.stack));
