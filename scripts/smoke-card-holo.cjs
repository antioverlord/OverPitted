// Exercise the packaged or local renderer with isolated saves and real Chromium input.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const reduced = process.argv.includes('--reduced-motion');
const argument = name => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  assert.ok(value && !value.startsWith('--'), `${name} requires a value`);
  return value;
};
const target = argument('--target');
const localUrl = argument('--url');
assert.ok(Boolean(target) !== Boolean(localUrl), 'Specify exactly one of --target or --url');
const main = target ? resolve(target, 'resources/app.asar/main.cjs') : undefined;
const pageUrl = new URL(localUrl || 'ovp://app/');
pageUrl.searchParams.set('page', 'gacha');
const out = resolve('.cache/card-holo-smoke', reduced ? 'reduced' : 'normal');
const cards = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8'));
const available = cards.filter(c => c.imageStatus !== 'missing' && c.image);
const pageSize = 60;
const setKey = card => (card.setName?.trim() || card.series.split(' · ')[0].trim()).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const metadata = JSON.parse(readFileSync('src/data/card-effects.json', 'utf8'));
const colors = { common: '#778798', rare: '#438cde', epic: '#a668d8', uncommon: '#a8b4c2', skin: '#da729d', legendary: '#d7a444' };
const checks = [], samples = [], errors = [];
mkdirSync(out, { recursive: true });
app.setPath('userData', mkdtempSync(resolve(out, 'profile-')));
const timeout = setTimeout(() => finish(1, 'Card holo smoke timed out'), 180000);
function finish(code, error) {
  clearTimeout(timeout);
  writeFileSync(resolve(out, 'result.json'), JSON.stringify({ passed: code === 0, reduced, main, url: pageUrl.href, checks, samples, errors, error }, null, 2));
  app.exit(code);
}
app.on('browser-window-created', (_event, win) => {
  win.show = () => win.emit('show');
  win.webContents.setAudioMuted(true);
  win.webContents.on('render-process-gone', (_e, details) => errors.push(details));
  win.webContents.on('console-message', (_e, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) errors.push(details.message);
  });
  const js = code => win.webContents.executeJavaScript(code, true);
  const delay = ms => new Promise(done => setTimeout(done, ms));
  const wait = async code => {
    for (let n = 0; n < 200; n++) { if (await js(code)) return; await delay(50); }
    throw new Error('UI condition timed out: ' + code);
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const input = (selector, value, event = 'change') => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}))})()`);
  const selectRarity = async rarity => {
    await click('[data-testid=gacha-rarity-filter]');
    await wait("document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='true'");
    await click(`[role=option][data-rarity="${rarity}"]`);
    await wait(`document.querySelector('[data-testid=gacha-rarity-filter]').dataset.rarity===${JSON.stringify(rarity)}&&document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='false'`);
  };
  const locateCard = async card => {
    await input('.search input', card.name, 'input');
    await input('.season-filter', /^(?:19|20)\d{2}/.exec(card.series)?.[0] || 'all');
    await input('[data-testid=gacha-set-filter]', setKey(card));
    await selectRarity(card.rarity);
    await input('[aria-label="筛选收藏状态"]', 'all');
    await wait("document.querySelector('[data-testid=gacha-pagination]')?.dataset.page==='1'");
    const selector = `.album-card[data-card-id="${card.id}"]`;
    const pages = await js("Number(document.querySelector('[data-testid=gacha-pagination]').dataset.pages)");
    for (let page = 1; !(await js(`!!document.querySelector(${JSON.stringify(selector)})`)) && page < pages; page++) {
      await click('[data-testid=gacha-page-next]');
      await wait(`document.querySelector('[data-testid=gacha-pagination]').dataset.page==='${page + 1}'`);
    }
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
    return selector;
  };
  const key = async (value, code, windowsVirtualKeyCode) => {
    const event = { key: value, code, windowsVirtualKeyCode };
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const textStyle = selector => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e);return{color:s.color,background:s.backgroundImage,filter:s.filter,animation:s.animationName,position:s.backgroundPosition}})()`);
  const sameRarityText = (actual, expected, label) => {
    for (const key of ['color', 'background', 'filter', 'animation']) assert.equal(actual[key], expected[key], `${label}: ${key}`);
  };
  const shot = async name => { writeFileSync(resolve(out, name + '.jpg'), (await win.webContents.capturePage()).toJPEG(82)); };
  const move = async (selector, x = .82, y = .22) => {
    const point = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.left+r.width*${x},y:r.top+r.height*${y}}})()`);
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  };
  const leave = () => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 12, y: 90 });
  const state = selector => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e),r=e.querySelector('.card-face-rotator');return{interactive:e.dataset.interactive,rarity:e.dataset.rarity,tracking:e.classList.contains('holo-tracking'),transform:getComputedStyle(r).transform,intensity:e.style.getPropertyValue('--holo-intensity'),pointerX:e.style.getPropertyValue('--holo-pointer-x'),backgroundX:e.style.getPropertyValue('--holo-background-x'),gain:s.getPropertyValue('--holo-gain').trim(),spectrum:e.querySelector('.card-material-shine')&&getComputedStyle(e.querySelector('.card-material-shine')).backgroundImage}})()`);
  const neutral = async selector => {
    const current = await state(selector);
    assert.equal(current.interactive, 'false');
    assert.equal(current.intensity, '');
    assert.equal(current.tracking, false);
    assert.equal(current.transform, 'none');
    return current;
  };
  const follow = async selector => {
    await wait(`!document.querySelector(${JSON.stringify(selector)}).classList.contains('effects-paused')${reduced ? '' : `&&document.querySelector(${JSON.stringify(selector)}).classList.contains('holo-interactive')`}`);
    await leave();
    await move(selector);
    if (reduced) {
      await delay(100);
      const sample = await state(selector);
      assert.equal(sample.tracking, false);
      assert.equal(sample.intensity, '');
      assert.equal(sample.transform, 'none');
      return sample;
    }
    await wait(`Number(document.querySelector(${JSON.stringify(selector)}).style.getPropertyValue('--holo-intensity'))>.95`);
    const sample = await state(selector);
    assert.equal(sample.interactive, 'true');
    assert.equal(sample.tracking, true);
    assert.match(sample.transform, /^matrix3d/);
    assert.ok(parseFloat(sample.pointerX) > 65, 'glare follows pointer rather than remaining at center');
    assert.ok(parseFloat(sample.backgroundX) > 53, 'foil moves with the pointer');
    return sample;
  };
  const rest = async selector => {
    await leave();
    await wait(`!document.querySelector(${JSON.stringify(selector)}).classList.contains('holo-tracking')&&document.querySelector(${JSON.stringify(selector)}).style.getPropertyValue('--holo-intensity')===''`);
    const transform = (await state(selector)).transform;
    assert.ok(transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)', 'card returns flat');
  };
  let started = false;
  win.webContents.on('did-finish-load', async () => {
    if (started) return;
    started = true;
    let frames;
    try {
      ipcMain.removeHandler('win:when-visible'); ipcMain.handle('win:when-visible', () => {});
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      // A hidden native window needs real compositor frames to run renderer rAF and CSS animations.
      let capturing = false;
      frames = setInterval(async () => { if (capturing || win.isDestroyed()) return; capturing = true; try { await win.webContents.capturePage(); } catch { /* The compositor may briefly reset between navigations. */ } finally { capturing = false; } }, 40);
      const snapshot = { version: 3, revision: 1, collection: Object.fromEntries(available.map(c => [c.id, { count: 1, firstAt: 1, lastAt: 1 }])), totalDraws: available.length, history: [], recycledCount: 0, recycledCoins: 0, pity: { legendary: 0, skin: 0 }, localSpent: available.length * 160, onlineSpent: {} };
      const wallet = snapshot.localSpent + 100000;
      await js(`localStorage.setItem('overpitted.gacha.v1',${JSON.stringify(JSON.stringify(snapshot))});localStorage.setItem('overpitted.pitcoins.v1',JSON.stringify({coins:${wallet}}));localStorage.setItem('overpitted.coins','${wallet}');localStorage.setItem('overpitted.sound.v1',JSON.stringify({interfaceEnabled:false,cardEnabled:false,volume:0}));`);
      await win.loadURL(pageUrl.href);
      await wait("!!document.querySelector('.gacha-page')&&!document.querySelector('.main').inert");
      await move('.fan-card .card-face'); await neutral('.fan-card .card-face');
      checks.push('pool preview has no pointer animation before any card is opened');
      await click('[data-testid=gacha-collection]');
      await wait(`document.querySelectorAll('.album-card').length===${Math.min(pageSize, cards.length)}&&Number(document.querySelector('[data-testid=gacha-collection-heading]').dataset.total)===${cards.length}`);
      const neutralColors = await js("(()=>{const e=document.createElement('span');document.body.append(e);const colors={};for(const token of ['ink','ink-2','ink-3']){e.style.color='var(--'+token+')';colors[token]=getComputedStyle(e).color}e.remove();return colors})()");
      const rows = await js("[...document.querySelectorAll('.album-card')].map(e=>{const s=getComputedStyle(e.querySelector('.rarity-label .rarity-text'));return{id:e.dataset.cardId,rarity:e.dataset.rarity,name:getComputedStyle(e.querySelector('.album-name')).color,driver:getComputedStyle(e.querySelector('.album-driver')).color,label:{color:s.color,background:s.backgroundImage,filter:s.filter,animation:s.animationName}}})");
      assert.equal(rows.length, Math.min(pageSize, cards.length));
      for (const row of rows) {
        assert.equal(row.name, neutralColors['ink-2'], row.id + ' card name');
        assert.equal(row.driver, neutralColors.ink, row.id + ' driver');
      }
      await click('[data-testid=gacha-rarity-filter]');
      await wait("document.querySelectorAll('[role=option]').length===7");
      const options = await js(`(()=>{const rgb=hex=>{const e=document.createElement('span');e.style.color=hex;document.body.append(e);const c=getComputedStyle(e).color;e.remove();return c};const colors=${JSON.stringify(colors)};return [...document.querySelectorAll('[role=option]')].filter(e=>e.dataset.rarity!=='all').map(e=>{const s=getComputedStyle(e.querySelector('.rarity-text'));return{rarity:e.dataset.rarity,color:s.color,background:s.backgroundImage,filter:s.filter,animation:s.animationName,expected:rgb(colors[e.dataset.rarity])}})})()`);
      assert.equal(options.length, 6);
      for (const row of rows) sameRarityText(row.label, options.find(option => option.rarity === row.rarity), row.id + ' album rarity matches filter');
      for (const option of options.filter(o => !['uncommon', 'legendary'].includes(o.rarity))) assert.equal(option.color, option.expected, option.rarity);
      const silver = await textStyle('[role=option][data-rarity=uncommon] .rarity-text');
      assert.match(silver.background, /gradient/); assert.match(silver.filter, /drop-shadow/);
      const rainbow = await textStyle('[role=option][data-rarity=legendary] .rarity-text');
      assert.match(rainbow.background, /gradient/);
      if (reduced) assert.equal(rainbow.animation, 'none');
      else {
        assert.notEqual(rainbow.animation, 'none');
        const animationFrames = [];
        for (let n = 0; n < 40; n++) {
          await win.webContents.capturePage();
          await delay(75);
          const frame = await js("(()=>{const e=document.querySelector('[role=option][data-rarity=legendary] .rarity-text'),a=e.getAnimations()[0];return{position:getComputedStyle(e).backgroundPosition,time:a?.currentTime,start:a?.startTime,state:a?.playState,visibility:document.visibilityState}})()");
          animationFrames.push(frame);
          if (frame.position !== rainbow.position) break;
        }
        writeFileSync(resolve(out, 'rainbow-frames.json'), JSON.stringify({ initial: rainbow, frames: animationFrames }, null, 2));
        assert.notEqual(animationFrames.at(-1).position, rainbow.position, 'rainbow scrolls after compositor startup');
      }
      await shot('rarity-options');
      await key('Home', 'Home', 36); await key('ArrowDown', 'ArrowDown', 40); await key('Enter', 'Enter', 13);
      await wait("document.querySelector('[data-testid=gacha-rarity-filter]').dataset.rarity==='common'&&document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='false'");
      assert.equal(await js("document.activeElement?.dataset.testid"), 'gacha-rarity-filter', 'selection restores trigger focus');
      await key('ArrowDown', 'ArrowDown', 40);
      await wait("document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='true'");
      await key('Escape', 'Escape', 27);
      await wait("document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='false'");
      assert.equal(await js("document.activeElement?.dataset.testid"), 'gacha-rarity-filter', 'Escape restores trigger focus');
      await key('ArrowDown', 'ArrowDown', 40);
      await wait("document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='true'");
      await key('Tab', 'Tab', 9);
      await wait("document.querySelector('[data-testid=gacha-rarity-filter]').getAttribute('aria-expanded')==='false'");
      assert.notEqual(await js("document.activeElement?.dataset.testid"), 'gacha-rarity-filter', 'Tab leaves the filter');
      await selectRarity('all');
      checks.push(`${rows.length} collection names stay neutral and rarity labels match filter colors, silver glow and scrolling rainbow; keyboard dismissal works`);
      await move('.album-card .card-face'); await neutral('.album-card .card-face');
      await shot('collection');
      const details = Object.keys(colors).map(rarity => available.find(c => c.rarity === rarity && c.orientation !== 'landscape') || available.find(c => c.rarity === rarity));
      const wideSignature = available.find(c => c.orientation === 'landscape' && metadata[c.id]?.signatureMask);
      if (wideSignature) details.push(wideSignature);
      for (const card of details) {
        const selector = await locateCard(card);
        assert.equal(await js(`[...document.querySelectorAll('.album-card')].every(e=>e.dataset.rarity===${JSON.stringify(card.rarity)})`), true, 'selected rarity filters the album');
        const selectedText = await textStyle('[data-testid=gacha-rarity-filter] .rarity-text');
        if (['uncommon', 'legendary'].includes(card.rarity)) assert.match(selectedText.background, /gradient/);
        else assert.equal(selectedText.color, options.find(o => o.rarity === card.rarity).expected);
        sameRarityText(await textStyle(selector + ' .rarity-label .rarity-text'), selectedText, card.id + ' album rarity matches selection');
        await click(selector);
        await wait("document.querySelector('dialog').open&&document.querySelector('.detail-image img')?.naturalWidth>0&&!document.querySelector('.detail-image .card-face').classList.contains('effects-paused')");
        sameRarityText(await textStyle('.detail-info .rarity-label .rarity-text'), selectedText, card.id + ' detail rarity matches selection');
        const idle = await state('.detail-image .card-face');
        assert.equal(idle.rarity, card.rarity); assert.equal(idle.intensity, '');
        const sample = await follow('.detail-image .card-face');
        if (card.rarity !== 'common') assert.match(sample.spectrum, /gradient/);
        else assert.equal(sample.gain, '0');
        if (['uncommon', 'skin', 'legendary'].includes(card.rarity)) assert.equal(await js("document.querySelectorAll('.detail-image .card-material-texture,.detail-image .card-material-sparkles').length"), 0, 'watermark-like texture and tiled sparkles are removed');
        assert.equal(await js("getComputedStyle(document.querySelector('.detail-info h3')).color"), neutralColors.ink, 'detail name stays neutral');
        assert.equal(await js("getComputedStyle(document.querySelector('.detail-driver')).color"), neutralColors.ink, 'detail driver stays neutral');
        const geometry = await js("(()=>{const e=document.querySelector('.detail-image .card-face'),p=e.querySelector('.card-face-plane'),i=e.querySelector('img'),m=e.querySelector('.card-face-material'),scale=Math.min(p.clientWidth/i.naturalWidth,p.clientHeight/i.naturalHeight);return{image:i.getAttribute('src'),turned:e.dataset.turned,fit:getComputedStyle(i).objectFit,material:[m.clientWidth,m.clientHeight],expected:[i.naturalWidth*scale,i.naturalHeight*scale],signature:!!e.querySelector('[data-testid=signature-glow]')}})()");
        assert.equal(geometry.turned, 'false'); assert.equal(geometry.fit, 'contain');
        assert.equal(geometry.signature, !!metadata[card.id]?.signatureMask);
        assert.equal(new URL(geometry.image, 'ovp://app').pathname, card.image);
        geometry.material.forEach((size, i) => assert.ok(Math.abs(size - geometry.expected[i]) < 2, 'material aligns to the full native card image'));
        samples.push({ card: card.id, rarity: card.rarity, sample, geometry });
        await shot('detail-' + card.rarity + (card.orientation === 'landscape' ? '-landscape' : ''));
        await rest('.detail-image .card-face');
        if (!reduced && card.rarity === 'epic') {
          await follow('.detail-image .card-face'); await js("window.dispatchEvent(new Event('blur'))");
          await wait("!document.querySelector('.detail-image .card-face').classList.contains('holo-tracking')");
          await move('.detail-image .card-face', .3, .8);
          await wait("document.querySelector('.detail-image .card-face').classList.contains('holo-tracking')");
          await js("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'))");
          await wait("!document.querySelector('.detail-image .card-face').classList.contains('holo-tracking')");
          await js("delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'))");
          checks.push('blur and document hiding immediately clear active tracking');
        }
        await click('.modal-close');
      }
      checks.push('all six tiers and a native landscape signature card render, follow only after opening, and return to rest');
      await click('.page-tabs button');
      await js('void (Math.random=()=>.0005)');
      await click('[data-testid=gacha-draw-one]');
      await wait("document.querySelector('dialog').dataset.phase==='ready'&&document.querySelectorAll('.reveal-card').length===1");
      assert.equal(await js("document.querySelectorAll('.card-front .card-face-material,.card-front .card-face-effects').length"), 0, 'sealed cards hide rarity materials');
      await click('[data-testid=gacha-reveal-all]');
      await wait("!!document.querySelector('.reveal-card.settled .card-face-material')");
      await move('.card-front .card-face'); await neutral('.card-front .card-face');
      checks.push('a normal draw and reveal-all never enable hover tracking or expose effects through sealed cards');
      await click('.reveal-card');
      await wait("!!document.querySelector('[data-testid=gacha-spotlight-face] img')?.naturalWidth&&!document.querySelector('.spotlight-face .card-face').classList.contains('effects-paused')");
      await click('[data-testid=gacha-spotlight-face]');
      assert.equal(await js("!!document.querySelector('[data-testid=gacha-spotlight]')"), true, 'clicking the enlarged card keeps it open');
      await follow('.spotlight-face .card-face'); await shot('spotlight');
      await rest('.spotlight-face .card-face');
      await click('[data-testid=gacha-spotlight]');
      await wait("!document.querySelector('[data-testid=gacha-spotlight]')");
      await neutral('.card-front .card-face');
      await click('.reveal-card'); await wait("!!document.querySelector('[data-testid=gacha-spotlight]')");
      const hit = await js("(()=>{const b=document.querySelector('[data-testid=gacha-spotlight-close]').getBoundingClientRect();return document.elementFromPoint(b.left+b.width/2,b.top+b.height/2).closest('button').dataset.testid})()");
      assert.equal(hit, 'gacha-spotlight-close', 'spotlight close is above the results header');
      await click('[data-testid=gacha-spotlight-close]');
      assert.equal(await js("document.querySelector('dialog').open"), true);
      checks.push('result cards enable tracking only in the opened spotlight; card click, backdrop, and top close preserve the correct modal');
      await click('[data-testid=gacha-results-close]');
      await wait("!document.querySelector('dialog').open");
      win.setSize(1024, 700);
      await click('[data-testid=gacha-collection]');
      await click(await locateCard(available.find(c => c.rarity === 'legendary')));
      await wait("!!document.querySelector('.detail-image img')?.naturalWidth");
      await follow('.detail-image .card-face');
      const fits = await js("(()=>{const d=document.querySelector('dialog'),r=d.getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1&&r.left>=0&&r.right<=innerWidth+1})()");
      assert.equal(fits, true, 'compact details have no horizontal overflow');
      await shot('compact-detail');
      checks.push('compact 1024x700 detail stays within the viewport');
      assert.deepEqual(errors, []);
      clearInterval(frames); finish(0);
    } catch (error) {
      try { await shot('failure'); } catch {}
      clearInterval(frames); finish(1, String(error.stack || error));
    }
  });
});
try {
  if (main) { assert.ok(existsSync(main), 'Packaged entry exists: ' + main); require(main); }
  else app.whenReady().then(() => {
    const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { backgroundThrottling: false } });
    return win.loadURL(pageUrl.href);
  }).catch(error => finish(1, String(error.stack || error)));
} catch (error) { finish(1, String(error.stack || error)); }
