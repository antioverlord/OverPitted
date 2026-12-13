// Audit and exercise the exact player ASAR. Use the file-backed smoke-desktop launcher.
const { app } = require('electron');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const metadata = JSON.parse(readFileSync('package.json', 'utf8'));
const argument = name => { const n = process.argv.indexOf(name); return n < 0 ? null : process.argv[n + 1]; };
const target = resolve(argument('--target') || resolve('..', `OverPitted-${metadata.version}-Windows-x64`, 'OverPitted'));
const officialCache = argument('--official-html-cache');
const initialF1Cache = argument('--initial-f1-cache');
const archive = join(target, 'resources', 'app.asar');
const out = resolve('.cache/distribution-smoke');
mkdirSync(out, { recursive: true });
app.setPath('userData', join(out, `profile-${Date.now()}`));
if (initialF1Cache) for (const folder of ['data','season']) {
  const destination = join(app.getPath('userData'), 'cache', folder);
  mkdirSync(destination, {recursive:true});
  cpSync(join(initialF1Cache,folder,'2026.json'),join(destination,'2026.json'));
}
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const report = { target, archive, checks: [], rendererErrors: [] };
const sourceRequests = [];
report.sourceRequests = sourceRequests;
const introductionRequests = [];
report.introductionRequests = introductionRequests;
const originalFetch = globalThis.fetch;
let releaseRaceClassification;
globalThis.fetch = (...args) => {
  const url = String(args[0]?.url ?? args[0]);
  // The introduction tab separately requests Australia's circuit profile.
  // Keep that UI fixture out of the season-cache request count.
  if (officialCache && url === 'https://www.formula1.com/en/racing/2026/australia') {
    introductionRequests.push(url);
    return Promise.resolve(new Response('<main>Circuit profile unavailable in this offline UI fixture</main>'));
  }
  if (/formula1\.com\/en\/(?:results|racing)\//.test(url)) {
    sourceRequests.push(url);
    if (officialCache) {
      const name = createHash('sha1').update(url).digest('hex').slice(0, 16) + '.html';
      const path = join(officialCache, name);
      if (!existsSync(path)) throw new Error('Unexpected detailed official request: ' + url);
      if (initialF1Cache && url.endsWith('/1302/abu-dhabi/race-result')) return new Promise(resolve => {
        releaseRaceClassification = () => resolve(new Response(readFileSync(path, 'utf8')));
      });
      return Promise.resolve(new Response(readFileSync(path, 'utf8')));
    }
  }
  return originalFetch(...args);
};
const watchdog = setTimeout(() => finish(1, 'Distribution check timed out'), 120000);
function finish(code, error) {
  clearTimeout(watchdog);
  writeFileSync(join(out, 'result.json'), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  app.exit(code);
}
function files(root) {
  const result = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (!name.endsWith('.asar') && statSync(path).isDirectory()) result.push(...files(path));
    else result.push(path);
  }
  return result;
}
function audit() {
  assert.ok(existsSync(archive), 'player app.asar exists');
  const outer = files(target).map(p => relative(target, p).replaceAll('\\', '/'));
  assert.deepEqual([...outer].sort(), [
    'LICENSE','LICENSES.chromium.html','OverPitted.exe','README.md','THIRD_PARTY_NOTICES.md','THIRD_PARTY_LICENSES.txt',
    'chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll',
    'electron_wer.dll','ffmpeg.dll','icudtl.dat','locales/en-US.pak','locales/zh-CN.pak',
    'resources.pak','resources/app.asar','snapshot_blob.bin','v8_context_snapshot.bin',
    'vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll',
  ].sort(), 'portable folder contains exactly the required runtime, player ASAR and legal notices');
  const badPath = /(?:^|\/)(?:server|src|scripts|tests?|docs?|\.cache|\.git|node_modules|app\.asar\.unpacked|default_app\.asar)(?:\/|$)|(?:^|\/)(?:\.env(?:\.|$)|.*\.(?:md|map|db|sqlite\d?|key|pem|pfx|tmp|log)$)|(?:Admin(?:Page|Users|RedeemCodes)|smoke-|probe-)/i;
  const userDocuments = ['README.md', 'THIRD_PARTY_NOTICES.md'];
  assert.deepEqual(outer.filter(p => !userDocuments.includes(p) && badPath.test(p)), [], 'outer runtime contains no development, server, admin, secret or user-state files');
  for (const [packaged, source] of [['README.md', 'docs/USER_GUIDE.md'], ['THIRD_PARTY_NOTICES.md', 'public/THIRD_PARTY_NOTICES.md']]) {
    assert.equal(readFileSync(join(target, packaged), 'utf8'), readFileSync(source, 'utf8'), `${packaged} matches the current user document`);
    assert.match(readFileSync(join(target, packaged), 'utf8'), /LEN5010\/AsoulTappo/);
  }
  assert.ok(readFileSync(join(target, 'THIRD_PARTY_LICENSES.txt'), 'utf8').includes(readFileSync('public/third-party/FastF1-LICENSE.txt', 'utf8')), 'FastF1 MIT license is preserved in full');
  assert.ok(outer.some(p => /LICENSES\.chromium\.html$/i.test(p)), 'Chromium legal notices are preserved');
  assert.ok(outer.some(p => /(?:^|\/)LICENSE(?:\.txt)?$/i.test(p)), 'Electron license is preserved');
  const inner = files(archive).map(p => relative(archive, p).replaceAll('\\', '/'));
  assert.deepEqual(readdirSync(archive).sort(), ['dist', 'main.cjs', 'package.json', 'preload.cjs']);
  assert.deepEqual(inner.filter(p => badPath.test(p)), [], 'ASAR contains no development, server, admin, secret or user-state files');
  const bundledPackage = JSON.parse(readFileSync(join(archive, 'package.json'), 'utf8'));
  assert.equal(bundledPackage.main, 'main.cjs');
  assert.equal(bundledPackage.version, metadata.version);
  assert.deepEqual(Object.keys(bundledPackage).sort(), ['main', 'name', 'productName', 'version']);
  const scripts = inner.filter(p => /\.(?:cjs|js|html|json|css)$/i.test(p));
  const forbiddenCode = /Admin(?:Page|Users|RedeemCodes)|\/admin\/(?:rounds|users|redeem-codes)|RACE CONTROL\s*·\s*ADMIN|后台管理|createGameServer|ADMIN_API_KEY|BEGIN (?:RSA |EC )?PRIVATE KEY/;
  const localPaths = [resolve('.'), resolve('.').replaceAll('\\', '/'), JSON.stringify(resolve('.')).slice(1, -1)];
  for (const path of scripts) {
    const text = readFileSync(join(archive, path), 'utf8');
    assert.equal(forbiddenCode.test(text) || localPaths.some(local => text.includes(local)), false, 'player bundle excludes backend/admin code and local build paths: ' + path);
  }
  const sourceAssets = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8'));
  const manifest = JSON.parse(readFileSync('dist-desktop/card-assets-manifest.json', 'utf8'));
  const faces = new Map(manifest.files.map(file => ['/cards/' + file.path, file]));
  for (const card of sourceAssets) {
    const deployed = readFileSync(join(archive, 'dist', card.image));
    assert.ok(deployed.length <= statSync(join('public', card.image)).size);
    assert.equal(createHash('sha256').update(deployed).digest('hex'), faces.get(card.image).sha256, 'desktop face hash: ' + card.id);
  }
  report.clientConfig = JSON.parse(readFileSync(join(archive, 'dist', 'client-config.json'), 'utf8'));
  report.onlineConfigured = !!report.clientConfig.serverUrl;
  report.files = { outer, asar: inner };
  report.checks.push({ audit: 'outer runtime and ASAR allowlist, legal notices, no admin/server/development code or local paths', runtimeFiles: outer.length, asarFiles: inner.length, verifiedFaces: sourceAssets.length });
}
app.on('browser-window-created', (_event, win) => {
  win.show = () => win.showInactive();
  win.webContents.setAudioMuted(true);
  win.webContents.on('render-process-gone', (_event, details) => report.rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) report.rendererErrors.push(details.message);
  });
  const js = code => win.webContents.executeJavaScript(code, true);
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const wait = async condition => {
    for (let n = 0; n < 140; n++) { if (await js(condition)) return; await delay(75); }
    throw Error('UI condition timed out: ' + condition);
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const ready = () => wait("!!document.querySelector('.side nav')&&!document.querySelector('.main').inert");
  let started = false;
  win.webContents.on('did-finish-load', async () => {
    if (started) return;
    started = true;
    try {
      await ready();
      assert.equal(await js("!!window.ovp&&window.isSecureContext&&!!navigator.locks"), true, 'ASAR preload and secure Web Locks are available');
      const nav = await js("[...document.querySelectorAll('.side nav button')].map(e=>e.getAttribute('aria-label'))");
      assert.deepEqual(nav, ['新闻', '日程', '数据', '介绍', '直播', '实时', '预测', '抽卡', '排名', '设置']);
      assert.equal(await js("new URL(document.querySelector('.logo img').src).pathname"), '/branding/overpitted-tire.svg');
      await wait("!!document.querySelector('.logo img')?.naturalWidth");
      const fonts = await js(`Promise.all(['Noto Sans SC','Formula1'].flatMap((family,i) =>
        (i ? [400,700,900] : [400,800,900]).map(async weight => {
          const loaded = await document.fonts.load(weight + ' 16px "' + family + '"', i ? 'F1 2026' : '新闻图鉴抽卡');
          return {family, weight, loaded: loaded.length > 0 && loaded.every(face => face.status === 'loaded')};
        })))`);
      assert.ok(fonts.every(face => face.loaded), JSON.stringify(fonts));
      report.checks.push({ fonts });
      if (initialF1Cache) {
        await win.loadURL('ovp://app/?page=data&tab=races&race=abu-dhabi');
        await ready();
        await wait("document.querySelectorAll('.tbl tbody tr').length===22");
        const classification = () => js("[...document.querySelectorAll('.tbl tbody tr')].slice(3,5).map(tr=>({driver:tr.querySelector('.c-driver b').textContent.trim(),cells:[...tr.querySelectorAll('td')].map(td=>td.textContent.trim())}))");
        const before = await classification();
        assert.equal(before[0].driver,'George Russell','newer bundled classification repairs the older local cache before the network responds');
        assert.deepEqual(before[1].cells.slice(-2),['+13.790s','10']);
        for (let n=0;n<140&&!releaseRaceClassification;n++) await delay(75);
        assert.ok(releaseRaceClassification,'recent R23 full classification is requested');
        releaseRaceClassification();
        const rechecked=await js("fetch('/f1/check',{method:'POST'}).then(response=>response.json())");
        assert.equal(rechecked.offline,false);
        assert.equal(rechecked.data.races.find(race=>race.round===23).results.race[3].driver,'George Russell');
        const after = await classification();
        assert.equal(after[0].cells.at(-1),'12');
        assert.equal(after[1].driver,'Lando Norris');
        assert.deepEqual(after[1].cells.slice(-2),['+13.790s','10']);
        assert.equal(await js("document.querySelector('.result-provisional')?.textContent.trim()"),'官方成绩仍待最终裁定');
        writeFileSync(join(out,'r23-updated.jpg'),(await win.webContents.capturePage()).toJPEG(88));
        report.checks.push({r23Migration:true,localFirst:true,before,after,provisional:true});
      }
      for (const [label, condition] of [
        ['新闻', "!!document.querySelector('.news-page')"],
        ['日程', "document.querySelectorAll('.race').length>0"],
        ['数据', "document.querySelector('h1')?.textContent==='数据'"],
        ['介绍', "!!document.querySelector('.card.driver')"],
        ['直播', "document.querySelectorAll('video').length===2"],
        ['预测', "document.querySelector('h1')?.textContent==='胡闹预测'"],
        ['抽卡', "!!document.querySelector('.fan-card img')?.naturalWidth"],
        ['排名', "document.querySelector('h1')?.textContent==='胡闹预测排行榜'"],
        ['设置', "!!document.querySelector('[data-testid=settings-account]')"],
      ]) {
        await click(`nav button[aria-label="${label}"]`);
        await wait(condition);
        assert.equal(await js("!!document.querySelector('nav button[aria-label=管理],.admin-page')"), false);
        assert.deepEqual(report.rendererErrors, []);
        report.checks.push({ page: label, loaded: true });
      }
      writeFileSync(join(out, 'settings.jpg'), (await win.webContents.capturePage()).toJPEG(78));
      await win.loadURL('ovp://app/?page=admin');
      await ready();
      assert.equal(await js("document.querySelector('h1')?.textContent"), '新闻', 'administration deep link falls back to news');
      const denied = await js("Promise.all(['/assets/AdminPage.js','/admin/rounds','/api/admin/users'].map(async path=>({path,status:(await fetch(path)).status})))");
      assert.ok(denied.every(r => r.status === 404), 'administration assets and endpoints are unavailable');
      report.checks.push({ rejectedAdminDeepLink: true, denied });
      await js("localStorage.removeItem('overpitted.gacha.v1');localStorage.setItem('overpitted.pitcoins.v1',JSON.stringify({coins:5000}));localStorage.setItem('overpitted.coins','5000')");
      await win.loadURL('ovp://app/?page=gacha');
      await ready();
      await wait("!!document.querySelector('[data-testid=gacha-draw-one]')");
      await click('[data-testid=gacha-collection]');
      const count = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8')).length;
      await wait(`document.querySelectorAll('.album-card').length===60 && document.querySelector('.collection-heading').dataset.total==='${count}'`);
      assert.equal(await js("Number(document.querySelector('.collection-pagination').dataset.pages)"), Math.ceil(count / 60));
      await click('[data-testid=gacha-page-next]');
      await wait("document.querySelector('.collection-pagination').dataset.page==='2' && document.querySelectorAll('.album-card img').length===60");
      const broken = await js("Promise.all([...document.querySelectorAll('.album-card img')].map(async e=>{const i=new Image();i.src=e.src;try{await i.decode();return null}catch{return e.src}})).then(a=>a.filter(Boolean))");
      assert.deepEqual(broken, [], 'second page faces decode from ASAR');
      writeFileSync(join(out, 'collection.jpg'), (await win.webContents.capturePage()).toJPEG(78));
      await click('.page-tabs [role=tab]:first-child');
      await js('void (Math.random=()=>.9)');
      await click('[data-testid=gacha-draw-one]');
      await wait("document.querySelector('dialog')?.dataset.phase==='sealed'");
      await js(`(() => {const tear = document.querySelector('[data-testid=gacha-tear-pack]');
        for(let i=0;i<4;i++) tear.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));})()`);
      await wait("document.querySelector('dialog')?.dataset.phase==='ready'");
      await js("document.querySelectorAll('.reveal-card').forEach(card => card.click())");
      await wait("document.querySelectorAll('.reveal-card.settled').length===10");
      await click('[data-testid=gacha-finish]');
      const save = await js("JSON.parse(localStorage.getItem('overpitted.gacha.v1'))");
      assert.equal(save.totalDraws, 10);
      assert.equal(save.localSpent, 300);
      assert.equal(save.history[0].economy, 'fixed-v2');
      await win.loadURL('ovp://app/?page=gacha');
      await ready();
      assert.deepEqual(await js("JSON.parse(localStorage.getItem('overpitted.gacha.v1'))"), save, 'player ASAR retains collection and spending after reload');
      report.checks.push({ gacha: 'pagination, image decoding and pack persistence after reload', cards: count });
      assert.equal(resolve(process.env.OVP_CACHE_DIR), resolve(app.getPath('userData'), 'cache'), 'network cache resolves inside the isolated user profile');
      assert.equal(existsSync(join(target, '.cache')), false, 'running the player ASAR never creates a cache in the published folder');
      report.cache = { path: process.env.OVP_CACHE_DIR, userData: app.getPath('userData'), targetCacheAbsent: true };
      const current = await js("fetch('/f1/data').then(response => response.json())");
      assert.equal(current.races.length, JSON.parse(readFileSync('src/data/f1.json', 'utf8')).races.length);
      if (officialCache) {
        const checked = await js("fetch('/f1/check',{method:'POST'}).then(response=>response.json())");
        assert.equal(checked.offline, false);
        assert.equal(checked.changed, false);
        const detailRequests=sourceRequests.filter(url=>url.endsWith('/race-result'));
        assert.equal(sourceRequests.length, 5, 'repeated page loads share four official index checks and one R23 classification check');
        assert.deepEqual(detailRequests,['https://www.formula1.com/en/results/2026/races/1302/abu-dhabi/race-result'],'only recently completed R23 is revalidated');
        assert.ok(existsSync(join(process.env.OVP_CACHE_DIR, 'data', `${current.season}.json`)), 'current data is saved in the user cache');
        assert.ok(existsSync(join(process.env.OVP_CACHE_DIR, 'season', `${current.season}.json`)), 'season data is saved in the user cache');
        for (const folder of ['data','season']) {
          const persisted=JSON.parse(readFileSync(join(process.env.OVP_CACHE_DIR,folder,'2026.json'),'utf8')).data;
          const r23=persisted.races.find(race=>race.round===23);
          assert.equal(r23.results.race[3].driver,'George Russell');
          assert.equal(r23.results.race[4].points,'10');
          assert.equal(r23.resultsProvisional,true);
        }
        report.checks.push({ cachedSeason: current.season, indexRequests: 4, detailRequests: 1, persistent: true });
      }
      report.cache.sourceRequests = sourceRequests;
      assert.deepEqual(report.rendererErrors, []);
      finish(0);
    } catch (error) {
      try { writeFileSync(join(out, 'failure.jpg'), (await win.webContents.capturePage()).toJPEG(78)); } catch {}
      finish(1, String(error.stack || error));
    }
  });
});
try { audit(); require(join(archive, 'main.cjs')); } catch (error) { finish(1, String(error.stack || error)); }
