// Packaged gacha UI regression checks, with isolated saved data. --normal-motion checks animation/audio.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const normal = process.argv.includes('--normal-motion');
const landscapeOnly = process.argv.includes('--landscape-only');
const hidden = process.argv.includes('--hidden') || process.argv.includes('--url');
const argument = name => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith('--'), `${name} requires a value`);
  return value;
};
const target = argument('--target');
const localUrl = argument('--url');
assert.ok(!(target && localUrl), 'Specify --target or --url, not both');
const main = localUrl ? undefined : target ? resolve(target, 'resources/app.asar/main.cjs') : resolve(__dirname, '../release/OverPitted/resources/app/main.cjs');
const pageUrl = new URL(localUrl || 'ovp://app/');
pageUrl.searchParams.set('page', 'gacha');
const out = resolve('.cache/gacha-smoke', landscapeOnly ? normal ? 'landscape-normal' : 'landscape-reduced' : normal ? 'normal' : 'reduced');
const catalog = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8'));
const available = catalog.filter(c => c.imageStatus !== 'missing' && c.image);
const missingCards = catalog.filter(c => c.imageStatus === 'missing' || !c.image);
const pageSize = 60;
const seasonOf = card => /^(?:19|20)\d{2}/.exec(card.series)?.[0] || '';
const setName = card => card.setName?.trim() || card.series.split(' · ')[0].trim();
const setKey = card => setName(card).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const effectsPath = resolve('src/data/card-effects.json');
const effects = existsSync(effectsPath) ? JSON.parse(readFileSync(effectsPath, 'utf8')) : {};
const versionedAsset = (path, version) => path + (version ? '?v=' + encodeURIComponent(version) : '');
const common = available.filter(c => c.rarity === 'common');
const realism = JSON.parse(readFileSync('src/data/gacha-realism.json', 'utf8'));
const legacyRefunds = JSON.parse(readFileSync('src/data/gacha-legacy-refunds.json', 'utf8'));
const refunds = {common:20,uncommon:180,rare:360,epic:360,skin:360,legendary:360};
const tierOrder = ['common','uncommon','rare','epic','skin','legendary'];
const fixedRates = tierOrder.map(rarity => realism.rates[rarity] + '%');
let rateEdge = 0;
const tierRoll = Object.fromEntries([...tierOrder].reverse().map(rarity => { const rate = Math.round(realism.rates[rarity] * 100); const midpoint = (rateEdge + rate / 2) / 10000; rateEdge += rate; return [rarity, midpoint]; }));
const originalCatalogPath = [resolve('.cache/gridgarage-import/baseline/cards.json'),resolve('.cache/card-expansion/baseline-24.json')].find(existsSync);
const previousCatalog = originalCatalogPath ? JSON.parse(readFileSync(originalCatalogPath, 'utf8')) : [];
const originalCatalog = Array.isArray(previousCatalog) ? previousCatalog : previousCatalog.cards;
const checks = [];
mkdirSync(out, { recursive: true });
app.setPath('userData', mkdtempSync(resolve(out, 'profile-')));
if (!normal) app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const timeout = setTimeout(() => finish(1, 'Gacha UI check timed out'), 240000);
function finish(code, error) {
  clearTimeout(timeout);
  writeFileSync(resolve(out, 'result.json'), JSON.stringify({ passed: code === 0, main, url: pageUrl.href, hidden, normalMotion: normal, cardCount: catalog.length, availableCount: available.length, missingCount: missingCards.length, checks, error }, null, 2));
  app.exit(code);
}
app.on('browser-window-created', (_event, win) => {
  // Hidden UI checks release the startup visibility gate without exposing a native window.
  // Startup visibility itself is covered by smoke-startup.cjs.
  win.show = hidden ? () => win.emit('show') : () => win.showInactive();
  win.webContents.setAudioMuted(true);
  const rendererErrors = [];
  win.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) rendererErrors.push(details.message);
  });
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code, true); }
    catch(error) { throw new Error(`${error.message}\nRenderer expression: ${code.slice(0,2500)}`,{cause:error}); }
  };
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const animatedSample = selector => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return {phase:document.querySelector('dialog')?.dataset.phase,visibility:document.visibilityState,transform:getComputedStyle(e).transform,animation:getComputedStyle(e).animation,animations:e.getAnimations().map(a=>({time:a.currentTime,state:a.playState,start:a.startTime,timeline:a.timeline?.currentTime})),now:performance.now()}})()`);
  const wait = async condition => {
    for (let i = 0; i < 150; i++) { if (await js(condition)) return; await delay(70); }
    const state = await js(`(() => ({url:location.href,ready:document.readyState,visible:document.visibilityState,page:document.querySelector('h1')?.textContent,gacha:!!document.querySelector('.gacha-page'),inert:document.querySelector('.main')?.inert,shutter:document.querySelector('.shutter')?.outerHTML.slice(0,450),dialog:document.querySelector('dialog')?.dataset.phase}))()`);
    writeFileSync(resolve(out, 'failure-state.json'), JSON.stringify({condition,state,window:{visible:win.isVisible(),minimized:win.isMinimized(),bounds:win.getBounds()},rendererErrors},null,2));
    throw new Error('UI condition timed out: ' + condition);
  };
  const shot = async name => {
    await js("Promise.all([...document.images].filter(i=>{const r=i.getBoundingClientRect();return r.width&&r.height&&r.bottom>0&&r.top<innerHeight}).map(i=>Promise.race([i.decode().catch(()=>{}),new Promise(done=>setTimeout(done,2000))])))");
    await delay(120);writeFileSync(resolve(out, name + '.jpg'), (await win.webContents.capturePage()).toJPEG(82));
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const saved = () => js("JSON.parse(localStorage.getItem('overpitted.gacha.v1'))");
  const balance = () => js("Number(document.querySelector('.balance b').textContent.replace(/[^0-9]/g, ''))");
  const waitPage = () => wait("!!document.querySelector('.gacha-page') && !document.querySelector('.main').inert");
  const input = (selector, value, event = 'input') => js(`(() => {const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}))})()`);
  const openRarityFilter = async () => {await click('button[data-testid=gacha-rarity-filter]');await wait("!!document.querySelector('[role=option][data-rarity=all]')")};
  const filterRarity = async rarity => {await openRarityFilter();await click(`[role=option][data-rarity="${rarity}"]`)};
  const rarityOptions = async () => {await openRarityFilter();const values=await js("[...document.querySelectorAll('[role=option][data-rarity]')].filter(o=>o.dataset.rarity!=='all').map(o=>o.dataset.rarity)");await click('button[data-testid=gacha-rarity-filter]');return values};
  const albumCount = async total => {
    await wait(`Number(document.querySelector('[data-testid=gacha-collection-heading]')?.dataset.total)===${total}&&document.querySelectorAll('.album-card').length===${Math.min(total,pageSize)}`);
    if(total) assert.equal(await js("document.querySelector('[data-testid=gacha-pagination]').dataset.page"),'1','changing filters returns to page one');
  };
  const clearFilters = async () => {
    await input('.search input',''); await input('.season-filter','all','change');
    await input('[data-testid=gacha-set-filter]','all','change'); await filterRarity('all');
    await input('[aria-label="筛选收藏状态"]','all','change');
  };
  const locateCard = async card => {
    assert.ok(card,'requested sample exists in the drawable catalog');
    await input('.search input',card.name); await input('.season-filter',seasonOf(card)||'all','change');
    await input('[data-testid=gacha-set-filter]',setKey(card),'change'); await filterRarity(card.rarity);
    await input('[aria-label="筛选收藏状态"]','all','change');
    await wait("document.querySelector('[data-testid=gacha-pagination]')?.dataset.page==='1'");
    const selector=`.album-card[data-card-id="${card.id}"]`;
    const pages=await js("Number(document.querySelector('[data-testid=gacha-pagination]').dataset.pages)");
    for(let page=1;!(await js(`!!document.querySelector(${JSON.stringify(selector)})`))&&page<pages;page++){
      await click('[data-testid=gacha-page-next]');await wait(`document.querySelector('[data-testid=gacha-pagination]').dataset.page==='${page+1}'`);
    }
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    return selector;
  };
  const reset = async (snapshot = null, coins = 5000) => {
    await js(`localStorage.${snapshot ? 'setItem' : 'removeItem'}('overpitted.gacha.v1'${snapshot ? ', ' + JSON.stringify(JSON.stringify(snapshot)) : ''});
      localStorage.setItem('overpitted.pitcoins.v1', JSON.stringify({coins:${coins}}));localStorage.setItem('overpitted.coins',String(${coins}));localStorage.setItem('overpitted.page-turn-sound','true');localStorage.setItem('overpitted.sound.v1',JSON.stringify({interfaceEnabled:true,cardEnabled:true,volume:100}));`);
    await win.loadURL(pageUrl.href); await waitPage();
  };
  const roll = rarity => js(`void (Math.random=()=>${tierRoll[rarity]})`);
  const board = count => wait(`document.querySelector('dialog')?.open && document.querySelector('dialog').dataset.phase==='ready' && document.querySelectorAll('.reveal-card').length===${count}`);
  const draw = async (rarity,count=1) => {await roll(rarity);await click(`[data-testid="gacha-draw-${count===10?'ten':'one'}"]`);await board(count)};
  const closeBoard = async () => {await click('[data-testid="gacha-results-close"]');await wait("!document.querySelector('dialog')?.open");await delay(480)};
  const revealAll = async n => {await click('[data-testid="gacha-reveal-all"]');await wait(`document.querySelectorAll('.reveal-caption.visible').length===${n}`);await wait("[...document.querySelectorAll('.card-front img')].every(i=>i.complete&&i.naturalWidth>0)")};
  const boardFits = async () => {
    const fits = await js(`(() => {const g=document.querySelector('.reveal-grid'),r=g.getBoundingClientRect();return {width:g.clientWidth,scrollWidth:g.scrollWidth,height:g.clientHeight,scrollHeight:g.scrollHeight,all:[...g.querySelectorAll('.reveal-card')].every(e=>{const b=e.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&b.top>=r.top-1&&b.bottom<=r.bottom+1})}})()`);
    assert.ok(fits.scrollWidth<=fits.width+1&&fits.scrollHeight<=fits.height+1&&fits.all,'all ten result cards and captions fit without scrolling: '+JSON.stringify(fits));
  };
  const cardBackLayout = async (selector, expected) => {
    await wait(`[...document.querySelectorAll(${JSON.stringify(selector)})].length===${expected}&&[...document.querySelectorAll(${JSON.stringify(selector)})].every(e=>e.querySelector('.back-emblem img')?.complete&&e.querySelector('.back-emblem img')?.naturalWidth>0)`);
    const result = await js(`(()=>[...document.querySelectorAll(${JSON.stringify(selector)})].map(e=>{const box=n=>{const s=getComputedStyle(n);return {x:parseFloat(s.left),y:parseFloat(s.top),w:parseFloat(s.width),h:parseFloat(s.height)}},parts=['.back-emblem','.back-circuit'].map(s=>box(e.querySelector(s)));return {width:e.clientWidth,height:e.clientHeight,image:e.querySelector('img').getAttribute('src'),parts}}))()`);
    for (const back of result) {
      assert.equal(back.image, '/branding/overpitted-tire.svg', 'card backs use the shipped OverPitted tire icon');
      assert.ok(back.width > 0 && back.height > 0, 'card back fills a measurable slot');
      for (let i=0;i<back.parts.length;i++) {
        const p=back.parts[i];
        assert.ok(p.x>=-1&&p.y>=-1&&p.x+p.w<=back.width+1&&p.y+p.h<=back.height+1, 'emblem and circuit stay inside the card');
        if(i) assert.ok(back.parts[i-1].y+back.parts[i-1].h<=p.y+1, 'circuit sits below the emblem without overlap');
      }
    }
    return result;
  };
  const bottomAlbum = async name => {
    await wait("document.querySelectorAll('.album-card').length>0");await delay(120);
    await js("document.querySelector('.album').scrollTop=document.querySelector('.album').scrollHeight");
    await wait("(()=>{const e=document.querySelector('.album');return Math.abs(e.scrollTop+e.clientHeight-e.scrollHeight)<2})()");
    await shot(name);
  };
  const wide = async selector => {
    const f=await js(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}),i=b?.querySelector('img'),r=b?.getBoundingClientRect(),p=b.querySelector('.card-face-plane'),scale=Math.min(p.clientWidth/i.naturalWidth,p.clientHeight/i.naturalHeight);return{ratio:r?.width/r?.height,natural:i?.naturalWidth/i?.naturalHeight,fit:i&&getComputedStyle(i).objectFit,gaps:[(p.clientWidth-i.naturalWidth*scale)/p.clientWidth,(p.clientHeight-i.naturalHeight*scale)/p.clientHeight]}})()`);
    assert.ok(f.ratio>1&&f.natural>1,'landscape asset is presented in a wide slot');assert.equal(f.fit,'contain');
    assert.ok(f.gaps.every(g=>g>=-.01)&&Math.min(...f.gaps)<.01,'native wide face remains uncropped and fills one axis');
    assert.equal(await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}).querySelector('.card-face');return e.dataset.presentation==='native'&&e.dataset.turned==='false'})()`),true,'album and detail retain the native wide presentation');
  };
  const portraitFill = async selector => {
    await wait(`[...document.querySelectorAll(${JSON.stringify(selector)})].length>0&&[...document.querySelectorAll(${JSON.stringify(selector)})].every(e=>e.querySelector('img')?.naturalWidth>0)`);
    await delay(100);
    const faces=await js(`(()=>[...document.querySelectorAll(${JSON.stringify(selector)})].map(e=>{const p=e.querySelector('.card-face-plane'),i=e.querySelector('img'),s=e.querySelector('svg'),m=new DOMMatrix(getComputedStyle(p).transform),turned=e.dataset.turned==='true',scale=Math.min(p.clientWidth/i.naturalWidth,p.clientHeight/i.naturalHeight),paintWidth=(turned?i.naturalHeight:i.naturalWidth)*scale,paintHeight=(turned?i.naturalWidth:i.naturalHeight)*scale;return {src:i.getAttribute('src'),presentation:e.dataset.presentation,turned,host:[e.clientWidth,e.clientHeight],plane:[p.clientWidth,p.clientHeight],rotation:Math.atan2(m.b,m.a)*180/Math.PI,gapX:(e.clientWidth-paintWidth)/e.clientWidth/2,gapY:(e.clientHeight-paintHeight)/e.clientHeight/2,fit:getComputedStyle(i).objectFit,svg:s?{parent:s.parentElement.className,width:s.clientWidth,height:s.clientHeight}:null}}))()`);
    for(const face of faces){const c=available.find(c=>new URL(c.image,'ovp://app').pathname===new URL(face.src,'ovp://app').pathname);assert.ok(c);assert.equal(face.presentation,'portrait');assert.equal(face.turned,c.orientation==='landscape');assert.equal(face.fit,'contain');if(face.turned){assert.ok(Math.abs(face.rotation-90)<.01);assert.ok(Math.abs(face.plane[0]-face.host[1])<2&&Math.abs(face.plane[1]-face.host[0])<2,'rotated plane fills the portrait slot');assert.ok(face.gapX>=-.01&&face.gapY>=-.01&&Math.min(face.gapX,face.gapY)<.01,'contain shows the whole rotated face and fills at least one axis for its native aspect ratio: '+JSON.stringify(face));if(face.svg){assert.equal(face.svg.parent,'card-face-plane');assert.ok(Math.abs(face.svg.width-face.plane[0])<2&&Math.abs(face.svg.height-face.plane[1])<2,'signature/foil SVG shares the image plane')}}}
    return faces;
  };
  const rulesTable = async () => {await click('[data-testid="gacha-rules"]');await wait("document.querySelector('dialog')?.open&&document.querySelectorAll('.rules-body tbody tr').length===6");const rows=await js("[...document.querySelectorAll('.rules-body tbody tr')].map(r=>[...r.cells].map(c=>c.textContent.trim()))");assert.deepEqual(rows.map(r=>r[0]),['普通','闪卡','稀有','史诗','珍藏','传奇']);assert.deepEqual(rows.map(r=>r[1]),tierOrder.map(r=>String(available.filter(c=>c.rarity===r).length)));assert.deepEqual(rows.map(r=>r[2]),fixedRates);assert.deepEqual(rows.map(r=>r[3]),tierOrder.map(r=>'+'+refunds[r]));await click('.modal-close');return rows};
  const drawFaces = async cards => {const values=cards.flatMap(c=>{const tier=available.filter(x=>x.rarity===c.rarity);return [tierRoll[c.rarity],(tier.findIndex(x=>x.id===c.id)+.5)/tier.length]});await js(`(()=>{const v=${JSON.stringify(values)};let n=0;Math.random=()=>v[n++]??.9})()`);await click(`[data-testid="gacha-draw-${cards.length===10?'ten':'one'}"]`);await board(cards.length);assert.deepEqual((await saved()).history[0].cards.map(c=>c.cardId),cards.map(c=>c.id))};
  const order = async () => {
    const rows=await js("[...document.querySelectorAll('.album-card')].map(e=>({id:e.dataset.cardId,wide:e.classList.contains('landscape'),y:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom}))");
    const expected=catalog.filter(c=>rows.some(r=>r.id===c.id)).sort((a,b)=>Number(a.orientation==='landscape')-Number(b.orientation==='landscape')).map(c=>c.id);
    assert.deepEqual(rows.map(r=>r.id),expected,'each filter preserves portrait-then-landscape catalog order');
    const p=rows.filter(r=>!r.wide),l=rows.filter(r=>r.wide);
    if(p.length&&l.length)assert.ok(Math.min(...l.map(r=>r.y))>=Math.max(...p.map(r=>r.bottom)),'all landscape cards start below the final portrait row');
  };
  const seed=(cards,pity={legendary:0,skin:0},extras=0)=>({version:3,revision:1,collection:Object.fromEntries(cards.map(c=>[c.id,{count:1,firstAt:1,lastAt:1}])),totalDraws:cards.length+extras,history:[],recycledCount:extras,recycledCoins:extras*20,pity,localSpent:(cards.length+extras)*160,onlineSpent:{}});
  const fund=async snapshot=>reset(snapshot,5000+snapshot.localSpent-snapshot.recycledCoins);
  const effectDetail = async card => {
    await click('[data-testid="gacha-collection"]');
    await click(await locateCard(card));
    await wait("document.querySelector('dialog')?.open&&!!document.querySelector('.detail-image .card-face-image')?.naturalWidth");
    const metadata=effects[card.id];
    if(card.rarity==='uncommon')await wait("!!document.querySelector('.detail-image [data-testid=card-foil]')");
    if(metadata?.signatureMask)await wait("!!document.querySelector('.detail-image [data-testid=signature-glow]')");
    const face=await js(`(() => {const e=document.querySelector('.detail-image .card-face'),i=e.querySelector('img'),s=e.querySelector('svg');return{image:i.getAttribute('src'),foil:!!e.querySelector('[data-testid=card-foil]'),signature:!!e.querySelector('[data-testid=signature-glow]'),viewBox:s?.getAttribute('viewBox'),preserve:s?.getAttribute('preserveAspectRatio'),animations:[...e.querySelectorAll('.foil-beam,.sparkle,.signature-halo')].map(n=>({name:getComputedStyle(n).animationName,state:getComputedStyle(n).animationPlayState})),mask:e.querySelector('.signature-ink')?.getAttribute('href')}})()`);
    const imageUrl=new URL(face.image,'ovp://app');assert.equal(imageUrl.pathname,new URL(card.image,'ovp://app').pathname,'effect keeps original face asset');assert.equal(imageUrl.searchParams.get('v'),metadata.imageVersion,'face URL uses the current image content version');assert.equal(face.foil,card.rarity==='uncommon');assert.equal(face.signature,!!metadata?.signatureMask);
    if(face.foil||face.signature){assert.equal(face.viewBox,`0 0 ${metadata.width} ${metadata.height}`);assert.equal(face.preserve,'xMidYMid meet')}
    if(face.signature){const maskUrl=new URL(face.mask,'ovp://app');assert.equal(maskUrl.pathname,new URL(metadata.signatureMask,'ovp://app').pathname);assert.equal(maskUrl.searchParams.get('v'),metadata.signatureVersion,'mask URL uses the current signature content version');assert.equal(await js(`new Promise(resolve=>{const i=new Image();i.onload=()=>resolve(i.naturalWidth===${metadata.width}&&i.naturalHeight===${metadata.height});i.onerror=()=>resolve(false);i.src=${JSON.stringify(face.mask)}})`),true)}
    if(normal&&face.animations.length){await wait("!document.querySelector('.detail-image .card-face').classList.contains('effects-paused')");assert.ok(face.animations.some(a=>a.name!=='none'));const active=await js("document.querySelector('.detail-image .foil-beam,.detail-image .signature-halo').getAnimations()[0]?.currentTime");await delay(150);assert.ok(await js(`document.querySelector('.detail-image .foil-beam,.detail-image .signature-halo').getAnimations()[0]?.currentTime>${active}`),'normal effects advance automatically')}
    else assert.ok(face.animations.every(a=>a.name==='none'),'reduced motion presents static effects');
    await shot((normal?'normal':'reduced')+'-effect-'+card.id);await click('.modal-close');
  };
  let started=false;
  win.webContents.on('did-finish-load',async()=>{
    if(started)return;started=true;
    try{
      if(hidden){ipcMain.removeHandler('win:when-visible');ipcMain.handle('win:when-visible',()=>{});}
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:normal?'no-preference':'reduce'}]});
      if(hidden){
        // A never-shown native window may leave compositor animations waiting for
        // their first painted frame (running/currentTime=0/startTime=null). Keep
        // sampling real frames so normal-motion assertions exercise actual CSS.
        let capturing=false;
        const frames=setInterval(async()=>{if(capturing||win.isDestroyed())return;capturing=true;try{await win.webContents.capturePage()}catch{}finally{capturing=false}},40);
        win.once('closed',()=>clearInterval(frames));
        assert.equal(win.isVisible(),false,'fixture keeps the native window hidden');
      }
      await reset();assert.equal(await js('!!navigator.locks&&window.isSecureContext'),true);assert.equal(await balance(),5000);
      assert.match(await js("document.querySelector('[data-testid=gacha-draw-one]').textContent"),/160/);assert.match(await js("document.querySelector('[data-testid=gacha-draw-ten]').textContent"),/1600/);assert.equal(await js("!!document.querySelector('[data-testid=gacha-draw-ten] s')"),false);
      // The importer validates every asset; browser decoding covers a bounded sample
      // spanning pages, sets, rarity/orientation pairs and every annotated signature.
      const sampleCards=[...new Map([...available.slice(0,pageSize),...available.filter(c=>effects[c.id]?.signatureMask),...tierOrder.flatMap(r=>['portrait','landscape'].map(o=>available.find(c=>c.rarity===r&&(c.orientation||'portrait')===o))),...new Map(available.map(c=>[setKey(c),c])).values()].filter(Boolean).map(c=>[c.id,c])).values()];
      const badFaces=await js(`(async()=>{const cards=${JSON.stringify(sampleCards.map(c=>({id:c.id,image:versionedAsset(c.image,effects[c.id]?.imageVersion),orientation:c.orientation||'portrait'})))};const bad=[];let next=0;await Promise.all(Array.from({length:4},async()=>{while(next<cards.length){const card=cards[next++],i=new Image();i.src=card.image;try{await Promise.race([i.decode(),new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),10000))]);if(!i.naturalWidth||(i.naturalWidth>i.naturalHeight)!==(card.orientation==='landscape'))bad.push(card.id+': orientation mismatch')}catch{bad.push(card.id+': decode failed')}}}));return bad})()`);assert.deepEqual(badFaces,[]);
      checks.push(`${sampleCards.length} representative faces decode in Chromium; reference pricing is 160/1600 without a ten-pull discount`);
      const masks=Object.values(effects).filter(e=>e.signatureMask).map(e=>({...e,signatureMask:versionedAsset(e.signatureMask,e.signatureVersion)}));const badMasks=await js(`Promise.all(${JSON.stringify(masks)}.map(async e=>{const i=new Image();i.src=e.signatureMask;try{await i.decode();return i.naturalWidth===e.width&&i.naturalHeight===e.height?null:e.signatureMask}catch{return e.signatureMask}})).then(a=>a.filter(Boolean))`);assert.deepEqual(badMasks,[]);
      assert.equal(await js("!!document.querySelector('.topbar .wallet svg')&&!document.querySelector('.topbar .wallet img')"),true,'header wallet uses the vector coin');
      const fans=await portraitFill('.fan-card .card-face');assert.equal(fans.length,3);await shot('portrait-fan');
      const showcase=['rare','legendary','epic'].map(r=>available.find(c=>c.rarity===r&&c.orientation==='landscape')||available.find(c=>c.rarity===r));
      await drawFaces([showcase[0]]);await revealAll(1);await portraitFill('.card-front .card-face');await shot('landscape-single');await closeBoard();
      const mixed=[...showcase,...Array.from({length:7},()=>common[0])];await drawFaces(mixed);await revealAll(10);const mixedFaces=await portraitFill('.card-front .card-face');assert.equal(mixedFaces.filter(f=>f.turned).length,mixed.filter(c=>c.orientation==='landscape').length);const mixedDurations=await js("[...document.querySelectorAll('.reveal-card')].slice(0,3).map(e=>parseInt(e.style.getPropertyValue('--flip-ms')))");assert.ok(mixedDurations[0]<mixedDurations[2]&&mixedDurations[2]<mixedDurations[1],'rare flips faster than epic, and legendary lingers longest');await boardFits();await shot('landscape-ten');win.setSize(1024,700);await delay(180);const compactFaces=await portraitFill('.card-front .card-face');await boardFits();await shot('landscape-ten-compact');win.setSize(1280,860);writeFileSync(resolve(out,'portrait-layout.json'),JSON.stringify({fans,full:mixedFaces,compact:compactFaces},null,2));await closeBoard();await reset();checks.push('three homepage fans and representative single/mixed ten-pull faces fill portrait slots; landscape SVG effects rotate with the image, while the header coin stays vector');
      if(landscapeOnly){finish(0);return}
      if(normal){
        await js(`window.audioStats={contexts:0,starts:0,decodes:0};const Native=window.AudioContext;window.AudioContext=class extends Native{constructor(...a){super(...a);audioStats.contexts++}async decodeAudioData(...a){const b=await super.decodeAudioData(...a);audioStats.decodes++;return b}createBufferSource(){const s=super.createBufferSource(),f=s.start.bind(s);s.start=(...a)=>{audioStats.starts++;return f(...a)};return s}};window.phaseTrace=[];new MutationObserver(()=>{const phase=document.querySelector('dialog')?.dataset.phase;if(phase&&phaseTrace.at(-1)?.phase!==phase)phaseTrace.push({phase,at:performance.now()})}).observe(document.querySelector('.gacha-page'),{subtree:true,attributes:true,attributeFilter:['data-phase']})`);
        await roll('common');await js("document.querySelector('[data-testid=gacha-draw-ten]').click();document.querySelector('[data-testid=gacha-draw-ten]').click()");await wait("document.querySelector('dialog')?.open");
        assert.equal(await js("document.querySelector('[data-testid=gacha-draw-one]').disabled&&document.querySelector('[data-testid=gacha-draw-ten]').disabled"),true);await shot('opening-pack');await wait("document.querySelector('dialog')?.dataset.phase==='tear'");const tearStart=await animatedSample('.pack-strip');await delay(150);const tearEnd=await animatedSample('.pack-strip');writeFileSync(resolve(out,'tear-samples.json'),JSON.stringify({tearStart,tearEnd},null,2));assert.notEqual(tearStart.transform,tearEnd.transform,'the packet seam physically tears');await shot('opening-tear');await wait("document.querySelector('dialog')?.dataset.phase==='burst'");const burstStart=await js("getComputedStyle(document.querySelector('.pop-card')).transform");await delay(150);assert.notEqual(await js("getComputedStyle(document.querySelector('.pop-card')).transform"),burstStart,'card backs pop from the packet');assert.equal(await js("document.querySelectorAll('.pop-card').length"),10);await cardBackLayout('.pop-card .collection-back',10);await shot('opening-burst');await board(10);
        const phases=await js('phaseTrace');assert.deepEqual(phases.filter(x=>['pack','tear','burst','deal','ready'].includes(x.phase)).map(x=>x.phase),['pack','tear','burst','deal','ready']);
        const r=await js("(()=>{const r=document.querySelector('dialog').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,iw:innerWidth,ih:innerHeight}})()");assert.ok(Math.abs(r.x)<2&&Math.abs(r.y)<2&&Math.abs(r.w-r.iw)<2&&Math.abs(r.h-r.ih)<2,'results cover the whole desktop');
        assert.equal((await saved()).history.length,1);assert.equal(await js("document.querySelectorAll('.reveal-caption.visible').length"),0);assert.equal(await js("document.querySelectorAll('.reveal-card .new-tag,.reveal-card .duplicate-stamp').length"),0);await cardBackLayout('.card-back .collection-back',10);await boardFits();await shot('ten-sealed');
        const commonStart=Date.now();await click('.reveal-card');assert.equal(await js("document.querySelectorAll('.reveal-caption.visible').length"),0,'captions wait for card turn');await wait("document.querySelectorAll('.reveal-caption.visible').length===1");const commonFlipMs=Date.now()-commonStart;assert.ok(commonFlipMs>=600);assert.ok((await js('audioStats')).starts>0,'bundled recordings reach audio output');
        await click('[data-testid="gacha-sound-toggle"]');assert.equal(await js("JSON.parse(localStorage.getItem('overpitted.sound.v1')).cardEnabled"),false);const n=(await js('audioStats')).starts;await revealAll(10);await delay(200);assert.equal((await js('audioStats')).starts,n,'muted flips start no sources');await boardFits();await shot('ten-revealed');win.setSize(1024,700);await delay(180);await boardFits();await shot('ten-revealed-compact');win.setSize(1280,860);
        await click('[data-testid="gacha-results-close"]');assert.equal(await js("document.querySelector('dialog').dataset.phase"),'closing');await wait("!document.querySelector('dialog')?.open");const guarded=await js("(()=>{const b=document.querySelector('[data-testid=gacha-draw-ten]');const down=new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true}),up=new KeyboardEvent('keyup',{key:' ',bubbles:true,cancelable:true});b.dispatchEvent(down);b.dispatchEvent(up);return down.defaultPrevented&&up.defaultPrevented})()");assert.equal(guarded,true,'held keyboard input after closing is guarded');assert.equal((await saved()).history.length,1);await delay(480);const audio=await js('audioStats');await win.loadURL(pageUrl.href);await waitPage();assert.equal(await js("JSON.parse(localStorage.getItem('overpitted.sound.v1')).cardEnabled"),false);
        writeFileSync(resolve(out,'animation-trace.json'),JSON.stringify({phases,audio,commonFlipMs},null,2));checks.push('pack/tear/burst/deal/ready transitions, delayed captions, full desktop results, double-click guard and persistent audio mute pass');
        await effectDetail(available.find(c=>c.rarity==='uncommon'));await effectDetail(available.find(c=>effects[c.id]?.signatureMask&&c.orientation==='landscape'));
        await effectDetail(available.find(c=>c.id==='chrome-2024-cms-ham'));
        await effectDetail(available.find(c=>c.id==='chrome-2024-cms-nor'));
        await reset();await draw('uncommon');assert.equal(await js("document.querySelectorAll('.card-front [data-testid=card-foil],.card-front [data-testid=signature-glow]').length"),0,'effect does not reveal sealed rarity');await click('.reveal-card');const flashDuration=await js("parseInt(document.querySelector('.reveal-card').style.getPropertyValue('--flip-ms'))");assert.ok(flashDuration>mixedDurations[2]&&flashDuration<mixedDurations[1],'flash quality lingers longer than epic and less than legendary');assert.equal(await js("document.querySelectorAll('.card-front [data-testid=card-foil]').length"),0,'effect waits until flip settles');await wait("!!document.querySelector('.card-front [data-testid=card-foil]')");await closeBoard();
        await reset();await draw('legendary');const legendaryStart=Date.now();await click('.reveal-card');const legendaryCss=await js("document.querySelector('.reveal-card').style.getPropertyValue('--flip-ms')");await delay(800);assert.equal(await js("document.querySelector('.reveal-card').classList.contains('settled')"),false);assert.equal(await js("document.querySelectorAll('.card-front [data-testid=signature-glow]').length"),0);await shot('legendary-midflip');await wait("document.querySelector('.reveal-card').classList.contains('settled')");const legendaryFlipMs=Date.now()-legendaryStart;assert.ok(legendaryFlipMs>commonFlipMs+800);assert.ok(parseInt(legendaryCss)>=1600);await shot('legendary-settled');await closeBoard();
        await reset();await roll('common');await click('[data-testid=gacha-draw-one]');await wait("document.querySelector('dialog')?.dataset.phase==='tear'");assert.equal((await saved()).totalDraws,1);await closeBoard();await delay(1800);assert.equal((await saved()).totalDraws,1);assert.equal(await js("document.querySelector('dialog').open"),false);assert.equal(await js("document.querySelectorAll('.reveal-card.settled').length"),0);
        checks.push('normal foil/signature effects animate only after settling; legendary flips linger longer than common and interrupting a tear cancels later animation without another charge');finish(0);return;
      }
      if(originalCatalog.length){const previous=seed(originalCatalog,{legendary:12,skin:7},5);await fund(previous);assert.deepEqual(await saved(),previous);await win.loadURL(pageUrl.href);await waitPage();assert.deepEqual(await saved(),previous);assert.equal(await balance(),5000);checks.push(`${originalCatalog.length} original card IDs, collection entries and spending remain unchanged after catalog expansion and reload`);await reset()}
      await shot('draw');const emptyRules=await rulesTable();
      await click('[data-testid="gacha-rules"]');
      const rules=await js("document.querySelector('.rules-body').textContent");
      for(const rate of fixedRates)assert.ok(rules.includes(rate));
      assert.equal(Object.hasOwn(realism,'pity'),false);assert.doesNotMatch(rules,/保底/);assert.equal(rules.includes('卡图待补'),missingCards.length>0);
      await shot('rules');await click('.modal-close');
      await draw('common',10);let snapshot=await saved();
      const repeats=9,refund=repeats*20;
      assert.equal(snapshot.version,3);assert.equal(snapshot.totalDraws,10);assert.equal(snapshot.localSpent,1600);
      assert.equal(snapshot.recycledCount,repeats);assert.equal(snapshot.recycledCoins,refund);assert.equal(Object.hasOwn(snapshot,'pity'),false);
      assert.equal(snapshot.history[0].economy,'fixed-v1');assert.equal(Object.keys(snapshot.collection).length,1);
      assert.equal(new Set(snapshot.history[0].cards.map(c=>c.cardId)).size,1);assert.equal(await balance(),3400+refund);
      assert.equal(await js("document.querySelectorAll('.reveal-caption.visible').length"),0);
      const backs=await cardBackLayout('.card-back .collection-back',10);await boardFits();await shot('ten-sealed');
      win.setSize(1024,700);await delay(180);const compactBacks=await cardBackLayout('.card-back .collection-back',10);await boardFits();await shot('ten-sealed-compact');win.setSize(1280,860);
      writeFileSync(resolve(out,'card-back-layout.json'),JSON.stringify({full:backs,compact:compactBacks},null,2));
      checks.push('ten sealed branded card backs fit at full and compact sizes without text or emblem overlap');
      await revealAll(10);await shot('ten-revealed');await closeBoard();
      checks.push('fixed tier draws repeat normally, credit nine common refunds and do not create guarantee counters');
      await click('[data-testid="gacha-collection"]');await albumCount(catalog.length);await order();
      assert.deepEqual(await rarityOptions(),tierOrder,'rarity filter follows the current classification order');
      assert.equal(await js("!!document.querySelector('[data-testid=gacha-favorite],.zoom-hint,.zoom-body,.filters option[value=favorites]')"),false);
      const effectClasses=await js("[...document.querySelectorAll('.album-card')].filter(e=>e.querySelector('.card-face')).map(e=>({id:e.dataset.cardId,foil:e.querySelector('.card-face').classList.contains('has-foil'),signature:e.querySelector('.card-face').classList.contains('has-signature')}))");
      for(const face of effectClasses){const c=catalog.find(c=>c.id===face.id);assert.equal(face.foil,c.rarity==='uncommon');assert.equal(face.signature,!!effects[c.id]?.signatureMask)}
      if(catalog.length>pageSize){
        const first=await js("[...document.querySelectorAll('.album-card')].map(e=>e.dataset.cardId)");
        await click('[data-testid=gacha-page-next]');await wait("document.querySelector('[data-testid=gacha-pagination]').dataset.page==='2'");
        const second=await js("[...document.querySelectorAll('.album-card')].map(e=>e.dataset.cardId)");
        assert.ok(second.length<=pageSize&&second.every(id=>!first.includes(id)),'adjacent pages contain distinct card IDs');await order();
        assert.equal(await js("document.querySelector('.album').scrollTop"),0,'new pages start at the top');
        await shot('collection-page-two');await click('[data-testid=gacha-page-prev]');await albumCount(catalog.length);
        assert.deepEqual(await js("[...document.querySelectorAll('.album-card')].map(e=>e.dataset.cardId)"),first,'previous page restores its exact slice');
        await click('[data-testid=gacha-page-next]');await wait("document.querySelector('[data-testid=gacha-pagination]').dataset.page==='2'");
      }
      await filterRarity('common');await albumCount(catalog.filter(c=>c.rarity==='common').length);await clearFilters();
      for(const card of [available.find(c=>c.rarity==='common'),available.find(c=>c.rarity==='uncommon'),available.find(c=>effects[c.id]?.signatureMask&&c.orientation!=='landscape'),available.find(c=>effects[c.id]?.signatureMask&&c.orientation==='landscape')])await effectDetail(card);
      checks.push('foil and reviewed signature masks retain original face geometry with static reduced-motion effects');
      await clearFilters();await input('.search input','维斯塔潘');
      await wait("Number(document.querySelector('[data-testid=gacha-collection-heading]').dataset.total)>0&&document.querySelectorAll('.album-card').length>0");await order();
      const translatedIds=await js("[...document.querySelectorAll('.album-card')].map(e=>e.dataset.cardId)");
      assert.ok(translatedIds.every(id=>/Max Verstappen/i.test(catalog.find(c=>c.id===id).driver)),'Chinese driver aliases match across products');
      await input('.search input','');
      for(const rarity of tierOrder){await filterRarity(rarity);await albumCount(catalog.filter(c=>c.rarity===rarity).length);await order()}
      await filterRarity('all');
      const seasons=[...new Set(['2024','2025','2026',...catalog.map(seasonOf).filter(Boolean)])].sort();
      assert.deepEqual(await js("[...document.querySelector('.season-filter').options].map(e=>e.value)"),['all',...seasons]);
      assert.equal(await js("document.querySelector('.season-filter').getAttribute('aria-label')"),'筛选赛季');
      assert.ok(seasons.includes('1991'),'expanded catalog includes the historic 1991 season');
      for(const season of seasons){await input('.season-filter',season,'change');await albumCount(catalog.filter(c=>seasonOf(c)===season).length);await order();if(season==='1991')await shot('collection-1991')}
      await input('.season-filter','all','change');
      const setKeys=[...new Set(catalog.map(setKey))];
      const optionSets=await js("[...document.querySelector('[data-testid=gacha-set-filter]').options].map(e=>e.value)");
      assert.deepEqual([...optionSets].sort(),['all',...setKeys].sort(),'every product has a filter option');
      const representativeSets=[...new Set([setKey(catalog.find(c=>seasonOf(c)==='1991')),setKey(catalog.find(c=>c.setName)||catalog[0]),setKey(catalog.at(-1))])];
      for(const key of representativeSets){await input('[data-testid=gacha-set-filter]',key,'change');await albumCount(catalog.filter(c=>setKey(c)===key).length);await order()}
      await input('[data-testid=gacha-set-filter]','all','change');
      for(const owned of ['owned','missing']){await input('[aria-label="筛选收藏状态"]',owned,'change');await albumCount(owned==='owned'?Object.keys(snapshot.collection).length:catalog.length-Object.keys(snapshot.collection).length);await order()}
      await input('[aria-label="筛选收藏状态"]','all','change');
      if(missingCards.length){
        const missing=missingCards[0],selector=await locateCard(missing);
        assert.equal(await js("!!document.querySelector('[data-testid=gacha-missing-image]')"),true);
        assert.equal(await js('!!document.querySelector('+JSON.stringify(selector)+').querySelector("img,.card-face")'),false,'missing catalog entry has a placeholder instead of an empty face');
        assert.match(await js('document.querySelector('+JSON.stringify(selector)+').textContent'),/卡图待补.*暂不参与抽取/s);
        await shot('collection-missing-image');await click(selector);
        await wait("document.querySelector('dialog')?.open&&!!document.querySelector('.detail-image .image-fallback')");
        assert.equal(await js("document.querySelectorAll('.detail-image img,.detail-image .card-face,img[src=\"\"]').length"),0,'missing details never emit an empty src');
        assert.match(await js("document.querySelector('.detail-image').textContent"),/卡图待补/);
        await shot('detail-missing-image');await click('.modal-close');
      }
      checks.push('60-card pagination, filter reset, 1991, product and ownership filters retain exact totals; missing faces remain visible without empty image requests');
      const landscape=[...new Map(tierOrder.map(r=>available.find(c=>c.rarity===r&&c.orientation==='landscape')).filter(Boolean).map(c=>[c.id,c])).values()];assert.ok(landscape.length>0);
      for(const c of landscape){
        const selector=await locateCard(c);await wait('!!document.querySelector('+JSON.stringify(selector)+').querySelector("img")?.naturalWidth');await order();
        await wide(selector+' .album-art');await click(selector);await wait("document.querySelector('dialog')?.open&&!!document.querySelector('.detail-image img')?.naturalWidth");await wide('.detail-image');
        assert.equal(await js("document.querySelector('.source-link').href"),c.sourceUrl);await shot('detail-'+c.id);await click('.modal-close');
      }
      await bottomAlbum('landscape-bottom');checks.push(landscape.length+' representative wide faces retain native proportions and source details');
      win.setSize(1024,700);await click('nav button[aria-label="设置"]');await wait("document.querySelectorAll('.theme').length===12");
      await js("[...document.querySelectorAll('.theme')].find(b=>b.querySelector('.t-main b')?.textContent.trim()==='Mercedes').click()");
      await click('nav button[aria-label="抽卡"]');await waitPage();await click('[data-testid="gacha-collection"]');
      const compactSelector=await locateCard(landscape[0]);await wait('!!document.querySelector('+JSON.stringify(compactSelector)+').querySelector("img")?.naturalWidth');
      await order();await bottomAlbum('landscape-bottom-dark-compact');await wide(compactSelector+' .album-art');await click(compactSelector);
      await wait("document.querySelector('dialog')?.open&&!!document.querySelector('.detail-image img')?.naturalWidth");await wide('.detail-image');await shot('detail-dark-compact');await click('.modal-close');
      checks.push('compact dark collection retains native-ratio wide details');win.setSize(1280,860);
      await fund(seed(available));assert.deepEqual(await rulesTable(),emptyRules,'owning all drawable faces does not change tier odds or catalog counts');
      for(const rarity of tierOrder){const before=await balance();await draw(rarity);snapshot=await saved();const id=snapshot.history[0].cards[0].cardId;assert.equal(available.find(c=>c.id===id)?.rarity,rarity,'only available faces are drawn');assert.equal(snapshot.history[0].cards[0].isNew,false);assert.equal(snapshot.history[0].cards[0].recycledCoins,refunds[rarity]);assert.equal(await balance(),before-160+refunds[rarity]);assert.equal(Object.keys(snapshot.collection).length,available.length);await closeBoard()}
      checks.push('all six tiers use calibrated odds and normal duplicate refunds; missing-image records never enter draws');
      await fund(seed(available,{legendary:399,skin:199},399));await draw('common');snapshot=await saved();
      assert.equal(available.find(c=>c.id===snapshot.history[0].cards[0].cardId).rarity,'common');assert.equal(Object.hasOwn(snapshot,'pity'),false);await closeBoard();
      await win.loadURL(pageUrl.href);await waitPage();assert.equal(Object.hasOwn(await saved(),'pity'),false);
      checks.push('historic pity counters are retired after drawing and do not force a tier or return after reload');
      const legacyCard=catalog.find(c=>legacyRefunds[c.id]!==undefined)||common[0];
      const legacyCredit=2*(legacyRefunds[legacyCard.id]??{common:10,uncommon:20,rare:20,epic:30,skin:40,legendary:40}[legacyCard.rarity]);
      const legacy={version:1,revision:3,collection:{[legacyCard.id]:{count:3,firstAt:1,lastAt:3}},totalDraws:3,history:[],favorites:[legacyCard.id],localSpent:150,onlineSpent:{}};
      await reset(legacy,500);await wait("JSON.parse(localStorage.getItem('overpitted.gacha.v1')).version===3");snapshot=await saved();
      assert.equal(snapshot.collection[legacyCard.id].count,1);assert.equal(snapshot.recycledCoins,legacyCredit);assert.equal(await balance(),350+legacyCredit);assert.equal(Object.hasOwn(snapshot,'pity'),false);
      await win.loadURL(pageUrl.href);await waitPage();assert.equal(await balance(),350+legacyCredit);
      checks.push('legacy saves preserve original-ID refund values with one-time conversion despite reclassification');
      await reset(null,159);assert.equal(await js("document.querySelector('[data-testid=gacha-draw-one]').disabled&&document.querySelector('[data-testid=gacha-draw-ten]').disabled"),true);checks.push('insufficient balance disables both draw buttons');finish(0);
    }catch(error){try{await shot('failure')}catch{}finish(1,String(error.stack||error))}
  });
});
try {
  if(main){assert.ok(existsSync(main), `Player main entry not found: ${main}`);require(main);}
  else app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{backgroundThrottling:false}});return win.loadURL(pageUrl.href)}).catch(error=>finish(1,String(error.stack||error)));
}
catch(error) { finish(1,String(error.stack||error)); }


