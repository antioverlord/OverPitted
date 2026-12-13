// Isolated Electron UI regression; run against a local Vite dev/preview URL.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const urlArg = process.argv.indexOf('--url');
const url = new URL(urlArg >= 0 ? process.argv[urlArg + 1] : 'http://127.0.0.1:5184/');
url.searchParams.set('page', 'gacha');
const out = resolve('.cache/gacha-layout');
mkdirSync(out, { recursive: true });
app.setPath('userData', mkdtempSync(resolve(out, 'profile-')));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
ipcMain.handle('win:when-visible', () => true);
ipcMain.handle('win:is-maximized', () => false);
const checks = [], measurements = [];
let win;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = code => win.webContents.executeJavaScript(code);
async function wait(code) {
  for (let i = 0; i < 200; i++) { if (await js(code)) return; await delay(100); }
  throw Error('Timed out: ' + code);
}
const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
async function shot(name) { writeFileSync(resolve(out, name + '.png'), (await win.webContents.capturePage()).toPNG()); }
async function accessible(selector) {
  await js('document.querySelector(' + JSON.stringify(selector) + ').scrollIntoView({block:"center",inline:"nearest"})');
  await delay(50);
  const result = await js('(() => {const e=document.querySelector(' + JSON.stringify(selector) + '),r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {x:r.x,y:r.y,width:r.width,height:r.height,visible:r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,uncovered:!!hit&&(e.contains(hit)||hit.contains(e))}})()');
  assert.ok(result.visible && result.uncovered, selector + ' stays visible and uncovered: ' + JSON.stringify(result));
}
async function noTextClipping(selector) {
  const clipped = await js('Array.from(document.querySelectorAll(' + JSON.stringify(selector) + ')).filter(e => e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1).map(e=>({text:e.textContent,client:[e.clientWidth,e.clientHeight],scroll:[e.scrollWidth,e.scrollHeight]}))');
  assert.deepEqual(clipped, [], 'text has enough room: ' + selector);
}
app.whenReady().then(async () => {
  win = new BrowserWindow({show:false,width:1280,height:860,webPreferences:{backgroundThrottling:false,preload:resolve('electron/preload.cjs')}});
  win.webContents.setAudioMuted(true);
  await win.loadURL(url.href);
  await wait("!!document.querySelector('.pool')&&getComputedStyle(document.querySelector('.shutter')).visibility==='hidden'");
  await js('document.fonts.ready');
  for (const [width,height,zoom] of [[1280,860,1],[1024,700,1],[1024,700,1.25],[1180,780,1.5],[1024,700,1.75]]) {
    win.setContentSize(width,height);win.webContents.setZoomFactor(zoom);await delay(200);
    await js("document.querySelector('.draw-content').scrollTop=0");
    const geometry = await js("(() => {const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}},c=document.querySelector('.draw-content');return {size:[innerWidth,innerHeight],pool:rect('.pool'),dock:rect('.draw-dock'),note:rect('.purchase-note'),strip:rect('.collection-strip'),horizontalOverflow:c.scrollWidth>c.clientWidth+1}})()");
    measurements.push({width,height,zoom,...geometry});
    assert.ok(geometry.dock.top>=geometry.pool.bottom,'purchase controls do not cover pool copy');
    assert.ok(geometry.note.top>=geometry.dock.bottom,'package description does not hide beneath controls');
    assert.ok(geometry.strip.top>=geometry.note.bottom,'collection summary does not cover description');
    assert.equal(geometry.horizontalOverflow,false,'draw page fits horizontally');
    assert.equal(await js("/保底/.test(document.querySelector('.gacha-page').textContent)"),false);
    for (const selector of ['.pool-link','.draw-button.ten','.purchase-note','.collection-strip button']) await accessible(selector);
    await noTextClipping('.draw-button,.draw-button>span,.balance>b,.purchase-note');
    await shot('draw-' + width + '-' + zoom);
    checks.push('draw content and buttons accessible at ' + width + 'x' + height + ', ' + zoom*100 + '%');
  }
  await click('[data-testid=gacha-rules]');await wait("document.querySelector('dialog').open");
  assert.equal(await js("/保底/.test(document.querySelector('.rules-body').textContent)"),false);
  assert.equal(await js("document.querySelectorAll('.rules-body tbody tr').length"),6);
  await accessible('.rules-body .ui-btn');await click('.modal-close');
  checks.push('rules show six probabilities without guarantee settings');
  await click('[data-testid=gacha-collection]');await wait("document.querySelectorAll('.album-card').length===60");
  await click('[data-testid=gacha-rarity-filter]');await wait("!!document.querySelector('.rarity-options')");
  await accessible('.rarity-option:last-child');await click('.rarity-option[data-rarity="all"]');
  checks.push('rarity menu options remain reachable in a compact collection viewport');
  const catalog=JSON.parse(readFileSync('src/data/topps-cards.json','utf8'));
  const longest=catalog.filter(c=>c.image).sort((a,b)=>b.driver.length-a.driver.length)[0];
  await js('(()=>{const i=document.querySelector(".search input");i.value='+JSON.stringify(longest.name)+';i.dispatchEvent(new Event("input",{bubbles:true}))})()');
  await wait("document.querySelectorAll('.album-card').length>0");
  await noTextClipping('.album-driver,.album-name,.album-meta');
  await accessible('.album-card .album-name');await shot('collection-long-names');
  await click('.album-card');await wait("document.querySelector('dialog').open");
  await noTextClipping('.modal-head h2,.detail-info h3,.detail-driver');
  await accessible('.detail-driver');await shot('detail-long-names');await click('.modal-close');
  checks.push('long card and driver names are readable in collection and detail dialog');
  await js("document.querySelector('.page-tabs button').click()");await wait("!!document.querySelector('.draw-dock')");
  await accessible('[data-testid=gacha-draw-one]');await click('[data-testid=gacha-draw-one]');
  await wait("document.querySelector('dialog').dataset.phase==='sealed'");
  await js("(()=>{const e=document.querySelector('[data-testid=gacha-tear-pack]');for(let i=0;i<4;i++)e.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))})()");
  await wait("document.querySelector('dialog').dataset.phase==='ready'&&document.querySelectorAll('.reveal-card').length===10");
  await js("document.querySelectorAll('.reveal-card').forEach(e=>e.click())");
  await wait("document.querySelectorAll('.reveal-caption.visible').length===10");
  await noTextClipping('.reveal-caption>b,.reveal-caption>small');
  await accessible('.reveal-card:first-child .reveal-caption');await accessible('.reveal-card:last-child .reveal-caption');
  await accessible('[data-testid=gacha-finish]');await shot('pack-results');
  const state=await js("JSON.parse(localStorage.getItem('overpitted.gacha.v1'))");
  assert.equal(state.totalDraws,10);assert.equal(Object.hasOwn(state,'pity'),false);
  await click('[data-testid=gacha-finish]');await wait("!document.querySelector('dialog').open");
  checks.push('a pack opens and reveals ten cards with accessible captions and no saved pity counters');
  writeFileSync(resolve(out,'result.json'),JSON.stringify({passed:true,checks,measurements},null,2));
  console.log(JSON.stringify({passed:true,checks}));app.exit(0);
}).catch(async error=>{
  try {await shot('failure')}catch{}
  writeFileSync(resolve(out,'result.json'),JSON.stringify({passed:false,checks,measurements,error:String(error.stack||error)},null,2));
  console.error(error);app.exit(1);
});
