// Final single-title-flag UI check against the real bundled 2026 data.
// node scripts/smoke-desktop.mjs scripts/smoke-race-flags.cjs
const { app, BrowserWindow, ipcMain } = require('electron');
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } = require('node:fs');
const { resolve, join, extname, sep } = require('node:path');
const assert = require('node:assert/strict');
const output = resolve('.cache/race-flags-smoke');
const distribution = resolve('dist-desktop');
const snapshot = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
const british = snapshot.races.find(race => race.title === 'British Grand Prix');
const countryLabels = { ae:'阿联酋',ar:'阿根廷',at:'奥地利',au:'澳大利亚',az:'阿塞拜疆',be:'比利时',bh:'巴林',br:'巴西',ca:'加拿大',ch:'瑞士',cn:'中国',de:'德国',es:'西班牙',fi:'芬兰',fr:'法国',gb:'英国',hu:'匈牙利',in:'印度',it:'意大利',jp:'日本',kr:'韩国',ma:'摩洛哥',mc:'摩纳哥',mx:'墨西哥',my:'马来西亚',nl:'荷兰',nz:'新西兰',pt:'葡萄牙',qa:'卡塔尔',ru:'俄罗斯',sa:'沙特阿拉伯',se:'瑞典',sg:'新加坡',tr:'土耳其',us:'美国',za:'南非' };
let gallery;
function galleryHtml() {
  const codes = readdirSync(join(distribution, 'flags')).filter(name => /^[a-z]{2}\.svg$/.test(name)).map(name => name.slice(0, 2)).sort();
  const card = (code, detail = false) => `<article data-code="${code}" class="${detail ? 'detail' : 'flag-card'}"><b>${code.toUpperCase()} · ${countryLabels[code] || code}</b><div class="sizes"><figure><img src="/flags/${code}.svg" width="${detail ? 144 : 64}" height="${detail ? 144 : 64}" alt="${code}"><figcaption>${detail ? 144 : 64} px</figcaption></figure><figure><img src="/flags/${code}.svg" width="18" height="18" alt="${code}"><figcaption>18 px</figcaption></figure></div></article>`;
  return `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>Native circular flags</title><style>*{box-sizing:border-box}body{margin:0;padding:24px 32px;background:#f5f4f0;color:#262621;font:14px/1.35 "Segoe UI","Microsoft YaHei",sans-serif}h1{margin:0 0 5px;font-size:25px}p{margin:0 0 18px;color:#68675f}.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}article{padding:10px 12px;background:white;border:1px solid #deddd7;border-radius:10px}article b{font-size:13px}.sizes{display:flex;align-items:center;justify-content:space-around;gap:12px;margin-top:8px}figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:5px}figcaption{font-size:10px;color:#777}img{display:block;object-fit:contain}h2{font-size:17px;margin:20px 0 10px}.details{display:grid;grid-template-columns:repeat(5,1fr);gap:10px}.detail{padding:12px}.detail .sizes{gap:8px}.footer{margin:10px 0 0;font-size:11px}</style><h1>原生圆形国旗 · 36种素材检查</h1><p>同一份 SVG 在 64 px 与实际界面 18 px 显示；下方放大查看中国、美国、澳大利亚、新西兰和英国。</p><main class="grid">${codes.map(code => card(code)).join('')}</main><h2>细节检查 · 原始图形不加圆角、不裁切</h2><section class="details">${['cn','us','au','nz','gb'].map(code => card(code, true)).join('')}</section><p class="footer">HatScripts/circle-flags · 从最终桌面构建中的 /flags/ 读取 · object-fit: contain</p></html>`;
}
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
const checks = [], rendererErrors = [], blockedExternal = [];
const pause = ms => new Promise(done => setTimeout(done, ms));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2', '.wav': 'audio/wav' };
let win, server, base, finished = false;
const watchdog = setTimeout(() => finish(1, 'Flags smoke timed out'), 60000);
const js = code => win.webContents.executeJavaScript(code, true);
async function wait(condition) {
  for (let n = 0; n < 120; n++) { if (await js(condition)) return; await pause(50); }
  throw Error('UI condition timed out: ' + condition);
}
async function run() {
  assert.ok(british, 'Real snapshot contains British Grand Prix');
  for (const page of ['data', 'schedule']) {
    await win.loadURL(base + '?' + new URLSearchParams({ page, tab: 'races', year: '2026', race: british.slug }));
    await wait(`document.querySelector('.main h1')?.textContent===${JSON.stringify(page === 'data' ? '数据' : '日程')} && !document.querySelector('.main[inert]') && document.querySelector('.race-head h2')?.textContent==='British Grand Prix'`);
    const rowSelector = page === 'data' ? '.race-list .rr' : '.races .race';
    const titleSelector = page === 'data' ? '.rr-main b' : '.rtitle';
    const addressSelector = page === 'data' ? '.rr-main small' : '.rmeta';
    await wait(`document.querySelectorAll(${JSON.stringify(rowSelector)}).length===23`);
    const result = await js(`(async () => {
      await Promise.all([...document.querySelectorAll('.country-flag')].map(img=>img.decode()));
      const rows = [...document.querySelectorAll(${JSON.stringify(rowSelector)})];
      rows.find(el=>el.classList.contains('on')).scrollIntoView({block:'center'});
      return {page:${JSON.stringify(page)},totalFlags:document.querySelectorAll('.country-flag').length,headerFlags:document.querySelectorAll('.race-head .country-flag').length,detailFlags:document.querySelectorAll('.race-body .country-flag,.detail .country-flag').length,rows:rows.map(row=>({title:row.querySelector(${JSON.stringify(titleSelector)})?.textContent.trim(),flags:row.querySelectorAll('.country-flag').length,titleFlags:row.querySelectorAll(${JSON.stringify(titleSelector + ' .country-flag')}).length,addressFlags:row.querySelectorAll(${JSON.stringify(addressSelector + ' .country-flag')}).length,flag:[...row.querySelectorAll('.country-flag')].map(img=>({src:img.getAttribute('src'),alt:img.alt,width:getComputedStyle(img).width,height:getComputedStyle(img).height,borderRadius:getComputedStyle(img).borderRadius,objectFit:getComputedStyle(img).objectFit,naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,decoded:img.complete&&img.naturalWidth>0}))}))};
    })()`);
    assert.equal(result.rows.length, 23);
    assert.equal(result.totalFlags, 23, page + ': exactly one flag for every race');
    assert.equal(result.headerFlags, 0, page + ': no detail heading flags');
    assert.equal(result.detailFlags, 0, page + ': no detail flags');
    for (const row of result.rows) {
      assert.equal(row.flags, 1, page + '/' + row.title + ': one flag');
      assert.equal(row.titleFlags, 1, page + '/' + row.title + ': flag is beside list title');
      assert.equal(row.addressFlags, 0, page + '/' + row.title + ': address has no flag');
      assert.deepEqual([row.flag[0].width, row.flag[0].height, row.flag[0].borderRadius, row.flag[0].decoded], ['18px', '18px', '50%', true]);
      assert.equal(row.flag[0].objectFit, 'contain', page + '/' + row.title + ': full original artwork remains visible');
      assert.equal(row.flag[0].naturalWidth, row.flag[0].naturalHeight, page + '/' + row.title + ': source artwork has a square canvas');
    }
    await win.webContents.capturePage(undefined, { stayHidden: true });
    await pause(450);
    result.screenshot = join(output, `british-${page}-single-title-flag.png`);
    writeFileSync(result.screenshot, (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
    checks.push(result);
  }
  win.setContentSize(1280, 1320);
  await win.loadURL(base + 'flag-gallery');
  gallery = await js(`(async()=>{const imgs=[...document.images];await Promise.all(imgs.map(img=>img.decode()));return {codes:[...document.querySelectorAll('.flag-card')].map(el=>el.dataset.code),details:[...document.querySelectorAll('.details article')].map(el=>el.dataset.code),height:document.documentElement.scrollHeight,viewport:innerHeight,images:imgs.map(img=>({src:img.getAttribute('src'),naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,objectFit:getComputedStyle(img).objectFit,displayWidth:img.width,displayHeight:img.height}))};})()`);
  assert.equal(gallery.codes.length, 36, 'Gallery includes every bundled circular flag');
  assert.equal(new Set(gallery.codes).size, 36);
  assert.equal(gallery.images.length, 82, 'Each original has large and actual UI sizes, plus five detail pairs');
  assert.deepEqual(gallery.details, ['cn','us','au','nz','gb']);
  assert.ok(gallery.height <= gallery.viewport, 'Entire contact sheet fits the screenshot');
  for (const flag of gallery.images) {
    assert.ok(flag.naturalWidth > 0, flag.src + ': image decoded');
    assert.equal(flag.naturalWidth, flag.naturalHeight, flag.src + ': source canvas is square');
    assert.equal(flag.objectFit, 'contain', flag.src + ': no image cropping');
  }
  await win.webContents.capturePage(undefined, { stayHidden: true });
  await pause(450);
  gallery.screenshot = join(output, 'circular-flag-gallery.png');
  writeFileSync(gallery.screenshot, (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
  assert.deepEqual(rendererErrors, []);
}
async function finish(code, error) {
  if (finished) return;
  finished = true; clearTimeout(watchdog);
  writeFileSync(join(output, 'report.json'), JSON.stringify({ passed: code === 0, checkedAt: new Date().toISOString(), distribution, checks, gallery, rendererErrors, blockedExternal, error }, null, 2));
  if (win && !win.isDestroyed()) win.destroy();
  server?.close(); app.exit(code);
}
app.whenReady().then(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/flag-gallery') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(galleryHtml()); return; }
    const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    if (url.pathname === '/f1/data' || url.pathname === '/f1/sync') { json(snapshot); return; }
    if (url.pathname.startsWith('/f1/')) { json({ ok: true, status: 200 }); return; }
    if (url.pathname.startsWith('/api/')) { res.statusCode = 503; json({ error: 'Offline local UI test' }); return; }
    const file = resolve(distribution, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(distribution + sep) || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(readFileSync(file));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); base = `http://127.0.0.1:${server.address().port}/`;
  ipcMain.handle('win:when-visible', () => {}); ipcMain.handle('win:is-maximized', () => false);
  win = new BrowserWindow({ width: 1280, height: 860, useContentSize: true, show: false, frame: false, webPreferences: { preload: resolve('electron/preload.cjs'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.webContents.setAudioMuted(true);
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, done) => { const external = new URL(details.url).origin !== new URL(base).origin; if (external) blockedExternal.push(details.url); done({ cancel: external }); });
  win.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => { if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) rendererErrors.push(details.message); });
  try { await run(); await finish(0); } catch (error) { await finish(1, String(error.stack || error)); }
}).catch(error => finish(1, String(error.stack || error)));
