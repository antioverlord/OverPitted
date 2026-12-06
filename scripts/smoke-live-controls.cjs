// Offline UI regression against the current development build (no packaged release required).
// Start Vite on 5184, then run through the file-backed Electron launcher:
// node scripts/smoke-desktop.mjs scripts/smoke-live-controls.cjs
// LIVE_TEST_URL may point to another local dev/preview server, including ?page=live.
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const assert = require('node:assert/strict');

const out = resolve('.cache/live-controls-smoke');
const target = new URL(process.env.LIVE_TEST_URL || 'http://127.0.0.1:5184/?page=live');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) throw Error('LIVE_TEST_URL must use a local server');
target.searchParams.set('page', 'live');
target.searchParams.delete('play');
const defaults = { a: 'https://www.qie.tv/10193696', b: 'https://live.bilibili.com/23954427', bKind: 'stream' };
mkdirSync(out, { recursive: true });
app.setPath('userData', join(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const checks = [], measurements = [], rendererErrors = [];
let win, finished = false;
const watchdog = setTimeout(() => finish(1, 'Live controls regression timed out'), 180000);
const delay = ms => new Promise(done => setTimeout(done, ms));
const js = code => win.webContents.executeJavaScript(code, true);
const card = side => `.control-card[data-side="${side}"]`;
const video = side => `.pane[data-side="${side}"] video`;
const click = selector => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) throw Error('Missing enabled control: ' + ${JSON.stringify(selector)}); el.click(); })()`);
const key = (selector, key, shiftKey = false) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw Error('Missing key target'); el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, shiftKey: ${shiftKey}, bubbles: true })); })()`);
const chooseLayout = text => js(`(() => { const button = [...document.querySelectorAll('.layouts button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!button) throw Error('Missing layout'); button.click(); })()`);
const change = (selector, value) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw Error('Missing change target'); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
async function wait(condition) {
  for (let i = 0; i < 120; i++) {
    if (await js(condition)) return;
    await delay(100);
  }
  throw Error('UI condition timed out: ' + condition);
}
async function ready() {
  await wait("document.querySelectorAll('.control-card').length === 2 && document.querySelectorAll('video').length === 2 && !document.querySelector('.main[inert]')");
  await delay(100);
}
async function reload(saved) {
  if (saved !== undefined) await js(`localStorage.setItem('overpitted.live', ${JSON.stringify(typeof saved === 'string' ? saved : JSON.stringify(saved))})`);
  await win.loadURL(target.href);
  await ready();
}
async function shot(name) {
  // Hidden windows may return the preceding composited frame on the first capture.
  await win.webContents.capturePage(undefined,{stayHidden:true});
  await delay(100);
  writeFileSync(join(out, name + '.png'), (await win.webContents.capturePage(undefined,{stayHidden:true})).toPNG());
}
async function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  if (error && win && !win.isDestroyed()) await shot('failure').catch(() => {});
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: code === 0, target: target.href, checks, measurements, rendererErrors, error }, null, 2));
  if (win && !win.isDestroyed()) win.destroy();
  app.exit(code);
}
async function setVolume(side, value) {
  await js(`(() => { const input = document.querySelector(${JSON.stringify(card(side) + ' .volume-range')}); input.value = ${JSON.stringify(String(value))}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await assertVolume(side, value);
}
async function assertVolume(side, value) {
  const actual = await js(`(() => {
    const control = document.querySelector(${JSON.stringify(card(side))});
    const media = document.querySelector(${JSON.stringify(video(side))});
    return { input: Number(control.querySelector('.volume-range').value), label: control.querySelector('.volume-value').textContent.trim(), volume: media.volume, muted: media.muted };
  })()`);
  assert.equal(actual.input, value, side + ': slider value');
  assert.equal(actual.label, value + '%', side + ': visible percentage');
  assert.ok(Math.abs(actual.volume - value / 100) < 0.00001, side + ': actual media volume');
  assert.equal(actual.muted, value === 0, side + ': actual media mute');
}
async function assertControlsVisible(label) {
  assert.equal(await js(`['a','b'].every(side => {
    const el = document.querySelector('.control-card[data-side="' + side + '"] .volume-range');
    const rect = el?.getBoundingClientRect();
    const dock = el?.closest('.control-dock'), style = dock && getComputedStyle(dock);
    return rect && rect.width > 0 && rect.height > 0 && !el.disabled && !dock.inert && style.visibility !== 'hidden' && Number(style.opacity) > 0.99;
  })`), true, label + ': both audio controls remain visible');
}
async function pointer(x, y, extra = {}) {
  await js("window.liveTestLastPointer = null; document.addEventListener('pointermove', event => { window.liveTestLastPointer = {x:event.clientX,y:event.clientY,target:event.target.className}; }, {once:true,capture:true})");
  if (!win.webContents.debugger.isAttached()) {
    // Hidden windows need focus emulation; Chromium input preserves real hover
    // and slider pointer capture instead of simulating DOM state directly.
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  }
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type:'mouseMoved', x:Math.round(x), y:Math.round(y), buttons:extra.modifiers?.includes('leftButtonDown') ? 1 : 0 });
  await delay(90);
  const observed = await js('window.liveTestLastPointer');
  measurements.push({label:'pointer event',requested:{x,y},observed});
  assert.ok(observed,'hidden-window test must deliver a real browser pointer event');
}
async function fullscreenPicture(label) {
  const actual = await js(`(() => {
    const selectors = ['.screens','.pane[data-side="a"] .screen','.pane[data-side="a"] video'];
    return { width:innerWidth,height:innerHeight,boxes:selectors.map(selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return { selector,x:r.x,y:r.y,width:r.width,height:r.height };
    }), headsHidden:[...document.querySelectorAll('.pane-head')].every(el => getComputedStyle(el).display === 'none') };
  })()`);
  measurements.push({ label, ...actual });
  for (const box of actual.boxes) {
    assert.ok(Math.abs(box.x) <= 1 && Math.abs(box.y) <= 1 && Math.abs(box.width - actual.width) <= 1 && Math.abs(box.height - actual.height) <= 1, label + ': picture must fill viewport ' + box.selector);
  }
  assert.equal(actual.headsHidden,true,label + ': pane headers must not reserve picture space');
}
async function assertHiddenControls(label) {
  await wait("document.querySelector('.stage').classList.contains('controls-hidden')");
  // Allow opacity transitions, while keeping the five-second trigger check separate.
  await delay(250);
  assert.equal(await js(`['.toolbar','.control-dock'].every(selector => {
    const el = document.querySelector(selector), style = getComputedStyle(el);
    return el.inert && Number(style.opacity) === 0 && style.pointerEvents === 'none';
  })`),true,label + ': hidden overlays must be invisible and noninteractive');
}
async function immersiveFullscreen() {
  await fixture();
  await chooseLayout('只看主');
  await click('.fullscreen-button');
  await wait("document.fullscreenElement === document.querySelector('.stage') && document.querySelector('.fullscreen-button').textContent.includes('退出全屏')");
  const viewport = await js('({width:innerWidth,height:innerHeight})');
  const center = { x:Math.round(viewport.width / 2),y:Math.round(viewport.height / 2) };
  await pointer(center.x,12);
  await assertControlsVisible('fullscreen top edge'); await assertPlaying('fullscreen solo');
  await setVolume('b',58);
  await assertGeometry('fullscreen overlays visible');
  await fullscreenPicture('fullscreen overlays visible');
  await shot('fullscreen-solo');
  await delay(5300);
  await assertControlsVisible('top edge held beyond timeout');

  await pointer(center.x,center.y);
  await delay(4400);
  assert.equal(await js("document.querySelector('.stage').classList.contains('controls-hidden')"),false,'picture controls remain during five-second grace period');
  await delay(850);
  await assertHiddenControls('picture idle after five seconds');
  await fullscreenPicture('fullscreen overlays hidden');
  await assertPlaying('hidden controls preserve both streams');
  await shot('fullscreen-immersive');
  await pointer(center.x + 25,center.y + 10);
  assert.equal(await js("document.querySelector('.stage').classList.contains('controls-hidden')"),true,'center motion must not reveal hidden overlays');

  await pointer(center.x,viewport.height - 10);
  await wait("!document.querySelector('.stage').classList.contains('controls-hidden')");
  await assertControlsVisible('fullscreen bottom edge');
  await setVolume('b',41);
  await fullscreenPicture('bottom overlay leaves full picture');
  const range = await js(`(() => { const r = document.querySelector(${JSON.stringify(card('b') + ' .volume-range')}).getBoundingClientRect(); return {x:r.x + r.width / 2,y:r.y + r.height / 2}; })()`);
  await pointer(range.x,range.y);
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:Math.round(range.x),y:Math.round(range.y),button:'left',buttons:1,clickCount:1});
  await pointer(center.x,center.y,{modifiers:['leftButtonDown']});
  await delay(5300);
  await assertControlsVisible('volume drag remains visible beyond timeout');
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:center.x,y:center.y,button:'left',buttons:0,clickCount:1});
  await pointer(center.x + 8,center.y);
  await delay(5300);
  await assertHiddenControls('released drag returns to idle hiding');

  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await wait("!document.querySelector('.stage').classList.contains('controls-hidden')");
  await assertControlsVisible('keyboard Tab reveals controls');
  await js('document.exitFullscreen()');
  await wait('!document.fullscreenElement');
  await assertControlsVisible('exiting fullscreen restores normal controls');
  assert.equal(await js("document.querySelector('.stage').classList.contains('controls-hidden')"),false);
  checks.push('fullscreen picture fills viewport; top/bottom edges reveal overlays; picture idle hides after five seconds; edge hover, slider drag and keyboard access remain usable; exit restores controls');
}
async function fullscreenWebEdges() {
  await chooseLayout('只看数据');
  await click('.web-controls button');
  await wait("!!document.querySelector('iframe')");
  await click('.fullscreen-button');
  await wait("document.fullscreenElement === document.querySelector('.stage') && document.querySelector('.fullscreen-button').textContent.includes('退出全屏')");
  const viewport = await js('({width:innerWidth,height:innerHeight})');
  await pointer(viewport.width / 2,12);
  // Pointer events inside an iframe belong to its document. Native hit testing
  // must still deliver toolbar leave and retain both edge strips above the frame.
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:viewport.width / 2,y:viewport.height / 2});
  await delay(5300);
  await assertHiddenControls('moving from controls into embedded data page');
  assert.equal(await js(`[12,innerHeight - 12].every(y => document.elementFromPoint(innerWidth / 2,y)?.classList.contains('fullscreen-edge'))`),true,'iframe must not cover fullscreen edge reveal zones');
  await pointer(viewport.width / 2,viewport.height - 12);
  await wait("!document.querySelector('.stage').classList.contains('controls-hidden')");
  assert.equal(await js("document.querySelector('.control-dock').inert"),false,'bottom edge reveals controls above iframe');
  await js('document.exitFullscreen()');
  await wait('!document.fullscreenElement');
  checks.push('embedded data page keeps full-screen edge hit zones accessible and controls hide after entering its content');
}
async function assertPlaying(label, sides = ['a','b']) {
  const selection = `${JSON.stringify(sides)}.map(side => document.querySelector('.pane[data-side="' + side + '"] video'))`;
  await wait(`${selection}.every(v => !v.paused && v.readyState >= 2)`);
  const times = await js(`${selection}.map(v => v.currentTime)`);
  await delay(180);
  const later = await js(`${selection}.map(v => v.currentTime)`);
  assert.ok(later.every((value, i) => value > times[i]), label + ': both streams continue advancing');
}
async function fixture(sides = ['a','b']) {
  // Real MediaStreams exercise native play/pause events and background playback without a provider.
  await js(`(async () => {
    window.liveTestFixture?.forEach(({timer, stream}) => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()); });
    window.liveTestFixture = [];
    for (const side of ${JSON.stringify(sides)}) {
      const index = side === 'a' ? 0 : 1, media = document.querySelector('.pane[data-side="' + side + '"] video');
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
      const context = canvas.getContext('2d');
      const draw = () => {
        context.fillStyle = index ? '#123747' : '#351e28'; context.fillRect(0, 0, 640, 360);
        context.fillStyle = '#ffffff'; context.font = 'bold 32px sans-serif';
        context.fillText(index ? 'DATA COMMENTARY' : 'MAIN PICTURE', 45, 165);
        context.font = '18px monospace'; context.fillText('Offline playback fixture', 45, 205);
        context.fillRect(45, 250, 30 + (performance.now() / 10) % 480, 4);
      };
      draw();
      const stream = canvas.captureStream(12), timer = setInterval(draw, 70);
      window.liveTestFixture.push({timer, stream}); media.srcObject = stream; await media.play();
    }
  })()`);
  await assertPlaying('fixture startup',sides);
}
async function cancelDeferredSync(phase, keepMainPlaying = false) {
  await reload({ version:3, ...defaults, volumes:{a:37,b:64}, audibleVolumes:{a:37,b:64}, layout:'split', ratio:62 });
  await js(`(() => {
    const original = window.fetch;
    window.liveTestRestoreFetch = () => { window.fetch = original; };
    window.liveTestDeferred = [];
    window.liveTestSyncRequests = [];
    const phase = ${JSON.stringify(phase)};
    window.fetch = (input, ...args) => {
      const url = String(input);
      if (url.startsWith('/f1/resolve')) {
        window.liveTestSyncRequests.push(url);
        const response = () => new Response(JSON.stringify({ url: location.origin + '/__live-controls-cancelled.' + (phase === 'resolve' ? 'webm' : 'm3u8') }), { headers:{'Content-Type':'application/json'} });
        if (phase !== 'resolve') return Promise.resolve(response());
        // Intentionally ignore AbortSignal: an upstream result can still arrive after cancellation.
        return new Promise(resolve => window.liveTestDeferred.push(() => resolve(response())));
      }
      if (url.startsWith('/f1/hls?') && phase === 'playlist') {
        window.liveTestSyncRequests.push(url);
        return new Promise(resolve => window.liveTestDeferred.push(() => resolve(new Response('#EXTM3U\\n#EXT-X-TARGETDURATION:6\\n#EXT-X-MEDIA-SEQUENCE:1\\n', {headers:{'Content-Type':'application/vnd.apple.mpegurl'}}))));
      }
      return original(input, ...args);
    };
  })()`);
  try {
    await click('.sync-play-button');
    await wait("window.liveTestDeferred.length === 2");
    assert.equal(await js("document.querySelector('.sync-play-button').textContent.includes('取消同步')"),true);
    const requestCount = await js('window.liveTestSyncRequests.length');
    if (keepMainPlaying) {
      // Complete one side's attach, then give it real generated media; leave commentary connecting.
      await js('window.liveTestDeferred.shift()()');
      await wait("!!document.querySelector('.pane[data-side=a] video').getAttribute('src')");
      await delay(100);
      await fixture(['a']);
    }
    await click('.sync-play-button');
    await wait("document.querySelector('.sync-play-button').textContent.includes('开始同步')");
    await js('window.liveTestDeferred.splice(0).forEach(complete => complete())');
    await delay(220);
    if (keepMainPlaying) {
      await assertPlaying('cancel keeps the already-playing main stream',['a']);
      assert.equal(await js("(() => { const v = document.querySelector('.pane[data-side=b] video'); return !v.getAttribute('src') && !v.srcObject; })()"),true,'cancelled commentary must not attach after its deferred response');
    } else {
      assert.equal(await js("[...document.querySelectorAll('video')].every(v => !v.getAttribute('src') && !v.srcObject)"),true, phase + ': cancelled responses must not attach media');
    }
    assert.equal(await js('window.liveTestSyncRequests.length'),requestCount, phase + ': cancellation must not start later network work');
    await assertVolume('a',37); await assertVolume('b',64);
  } finally {
    await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch; delete window.liveTestDeferred; delete window.liveTestSyncRequests');
  }
}
async function channelSelection() {
  const playlist = target.origin + '/__live-controls-channels.m3u';
  const channels = [target.origin + '/__live-controls-cancelled.one.webm', target.origin + '/__live-controls-cancelled.two.webm'];
  await reload({ version:4, ...defaults, a:playlist, quality:{a:'hls:99',b:'auto'}, volumes:{a:0,b:64}, audibleVolumes:{a:37,b:64}, layout:'split', ratio:62 });
  await js(`(() => {
    const original = window.fetch;
    window.liveTestRestoreFetch = () => { window.fetch = original; };
    const channels = ${JSON.stringify(channels)};
    const list = '#EXTM3U\\n#EXTINF:-1 group-title="F1",赛道主画面\\n/f1/hls?url=' + encodeURIComponent(channels[0]) + '\\n#EXTINF:-1 group-title="F1",数据解说\\n/f1/hls?url=' + encodeURIComponent(channels[1]) + '\\n';
    window.fetch = (input, ...args) => String(input).includes('__live-controls-channels.m3u')
      ? Promise.resolve(new Response(list,{headers:{'Content-Type':'application/vnd.apple.mpegurl'}}))
      : original(input,...args);
  })()`);
  try {
    await click(card('a') + ' .playback-button');
    await wait("document.querySelector('.channel-select')?.options.length === 3");
    const actual = await js("[...document.querySelector('.channel-select').options].slice(1).map(option => ({name:option.textContent,value:option.value}))");
    assert.deepEqual(actual,[{name:'F1 · 赛道主画面',value:channels[0]},{name:'F1 · 数据解说',value:channels[1]}]);
    assert.equal(await js("document.querySelector('.pane[data-side=a] video').getAttribute('src')"),null,'channel list waits for a selection');
    assert.equal(await js("document.querySelector('.control-card[data-side=a] .playback-button').disabled"),true);
    await shot('channel-picker');
    for (const channel of channels) {
      await js(`(() => { const select = document.querySelector('.channel-select'); select.value = ${JSON.stringify(channel)}; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await wait(`(() => { const src = document.querySelector('.pane[data-side=a] video').getAttribute('src'); return src && new URL(src,location.href).searchParams.get('url') === ${JSON.stringify(channel)}; })()`);
      await assertVolume('a',0);
      assert.equal(await js("document.querySelector('.quality-select').value"),'auto','changing IPTV channel resets quality from the preceding stream');
    }
    await js("(() => { const select = document.querySelectorAll('.source-select')[0]; select.value='0'; select.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await wait("!document.querySelector('.channel-select')");
    checks.push('proxied M3U lists show named channels, wait for selection, play the selected upstream URL once, preserve zero volume and clear on source change');
  } finally { await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch'); }

  await reload({ version:3, ...defaults, a:target.origin + '/__live-controls-hls-master.m3u8', volumes:{a:37,b:64}, audibleVolumes:{a:37,b:64}, layout:'split', ratio:62 });
  await js(`(() => {
    const original = window.fetch, open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    window.liveTestRestoreFetch = () => { window.fetch = original; XMLHttpRequest.prototype.open = open; XMLHttpRequest.prototype.send = send; };
    window.liveTestHlsChecks = 0; window.liveTestHlsRequests = [];
    const list = '#EXTM3U\\n#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360\\n/f1/hls?url=' + encodeURIComponent(location.origin + '/__live-controls-hls-low.m3u8') + '\\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\\n/f1/hls?url=' + encodeURIComponent(location.origin + '/__live-controls-hls-high.m3u8') + '\\n';
    window.fetch = (input, ...args) => {
      if (!String(input).includes('__live-controls-hls')) return original(input,...args);
      window.liveTestHlsChecks++; return Promise.resolve(new Response(list,{headers:{'Content-Type':'application/vnd.apple.mpegurl'}}));
    };
    // Feed the real Hls.js manifest parser, then hold variant media transport.
    XMLHttpRequest.prototype.open = function(method,url,...args) { this.liveTestHls = String(url).includes('__live-controls-hls') ? String(url) : ''; return open.call(this,method,url,...args); };
    XMLHttpRequest.prototype.send = function(...args) {
      if (!this.liveTestHls) return send.apply(this,args);
      window.liveTestHlsRequests.push(this.liveTestHls);
      if (this.liveTestHls.includes('__live-controls-hls-master')) setTimeout(() => {
        Object.defineProperties(this,{readyState:{value:4,configurable:true},status:{value:200,configurable:true},responseText:{value:list,configurable:true},response:{value:list,configurable:true},responseURL:{value:this.liveTestHls,configurable:true}});
        this.onreadystatechange?.(new Event('readystatechange'));
      },0);
    };
  })()`);
  try {
    await click(card('a') + ' .playback-button');
    await wait("window.liveTestHlsChecks > 0 && document.querySelector('.pane[data-side=a] video').getAttribute('src')?.startsWith('blob:')");
    assert.equal(await js("document.querySelector('.channel-select') === null"),true,'HLS variants are not IPTV channels');
    assert.equal(await js("document.querySelector('.control-card[data-side=a] .playback-button').disabled"),false);
    await wait("document.querySelector('.quality-select option[value=\"hls:1\"]')?.textContent === '720p'");
    await change('.quality-select','hls:1');
    await wait("window.liveTestHlsRequests.some(url=>url.includes('__live-controls-hls-high'))");
    await click(card('a') + ' .playback-button');
    checks.push('HLS master playlist uses real Hls.js manifest parsing; variants appear as quality options rather than channels and selected 720p requests the high variant');
  } finally { await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch; delete window.liveTestHlsChecks; delete window.liveTestHlsRequests'); }
}
async function assertGeometry(label) {
  const result = await js(`(() => {
    const selectors = ['.stage','.screens','.control-card[data-side="a"]','.control-card[data-side="b"]'];
    const boxes = selectors.map(selector => {
      const el = document.querySelector(selector), r = el.getBoundingClientRect();
      return { selector, x:r.x, y:r.y, width:r.width, height:r.height, scrollWidth:el.scrollWidth, clientWidth:el.clientWidth };
    });
    return { viewport:{ width:innerWidth,height:innerHeight }, boxes, ratio:document.querySelector('.divider')?.getAttribute('aria-valuenow') };
  })()`);
  measurements.push({ label, ...result });
  for (const box of result.boxes) {
    assert.ok(box.width > 0 && box.height > 0, label + ': empty ' + box.selector);
    assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= result.viewport.width + 1 && box.y + box.height <= result.viewport.height + 1, label + ': outside viewport ' + box.selector);
    assert.ok(box.scrollWidth <= box.clientWidth + 1, label + ': horizontal overflow ' + box.selector);
  }
  const controlsFit = await js(`[...document.querySelectorAll('.control-card .volume-range,.control-card .volume-value,.control-card .playback-button')].every(el => {
    const r = el.getBoundingClientRect(), card = el.closest('.control-card').getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.x >= card.x - 1 && r.right <= card.right + 1 && r.y >= card.y - 1 && r.bottom <= card.bottom + 1;
  })`);
  assert.equal(controlsFit, true, label + ': playback and audio controls fit within cards');
}

async function roomLibrary() {
  await js("localStorage.setItem('overpitted.live.library',JSON.stringify({version:1,autoDetect:false,rooms:[]}))");
  await reload({version:4,...defaults,libraryOpen:true,layout:'split',volumes:{a:37,b:64}});
  await js(`(() => {
    const original = window.fetch;
    window.liveTestRestoreFetch = () => { window.fetch = original; };
    window.liveTestRoomState = 'offline'; window.liveTestRoomRequests = [];
    window.fetch = (input,...args) => {
      const url = new URL(String(input),location.href);
      if (url.pathname === '/f1/room') {
        window.liveTestRoomRequests.push(url.searchParams.get('url'));
        if (window.liveTestRoomState === 'error') return Promise.reject(Error('offline fixture network error'));
        return Promise.resolve(new Response(JSON.stringify({platform:'bilibili',roomId:'22632424',title:'F1 测试直播',anchor:'测试解说',live:window.liveTestRoomState,qualities:[{id:'auto',label:'自动',available:true}],checkedAt:Date.now()}),{headers:{'Content-Type':'application/json'}}));
      }
      if (url.pathname === '/f1/resolve') return Promise.resolve(new Response(JSON.stringify({url:location.origin+'/__live-controls-cancelled.favorite.webm'}),{headers:{'Content-Type':'application/json'}}));
      return original(input,...args);
    };
  })()`);
  try {
    await click('[aria-label="添加收藏直播间"]');
    await change('[aria-label="收藏直播间链接"]','http://m.live.bilibili.com/22632424?from=share');
    await change('[aria-label="收藏直播间名称"]','中文赛事解说');
    await click('.add-room-form button[type=submit]');
    await wait("document.querySelectorAll('.room-card').length === 1");
    await click('[aria-label="添加收藏直播间"]');
    await change('[aria-label="收藏直播间链接"]','22632424');
    await click('.add-room-form button[type=submit]');
    assert.equal(await js("document.querySelectorAll('.room-card').length"),1,'room URL variants must deduplicate');
    await click('.library-detection input');
    await wait("document.querySelector('.room-state').textContent.includes('未开播')");
    await js("window.liveTestRoomState='live'");
    await click('[aria-label="检测收藏直播间"]');
    await wait("document.querySelector('.room-state').textContent.includes('直播中') && document.querySelector('.room-title .new-live')");
    await shot('favorite-library');
    await click('.room-actions button:last-child');
    await wait("document.querySelectorAll('.source-select')[1].title === 'https://live.bilibili.com/22632424'");
    assert.equal(await js("document.querySelector('.room-actions button:last-child').getAttribute('aria-pressed')"),'true');
    assert.equal(await js("document.querySelector('.room-title .new-live') === null"),true);
    await click(card('b')+' .favorite-button');
    assert.equal(await js("document.querySelectorAll('.room-card').length"),1,'star current room shares canonical deduplication');
    await js("window.liveTestRoomState='error'");
    await click('[aria-label="检测收藏直播间"]');
    await wait("document.querySelector('.room-state').textContent.includes('状态未知')");
    await click('.library-detection input');
    await reload();
    assert.equal(await js("document.querySelectorAll('.room-card').length"),1);
    assert.equal(await js("document.querySelector('.room-title b').textContent"),'中文赛事解说');
    assert.equal(await js("document.querySelector('.library-detection input').checked"),false,'auto detection preference survives reload');
    await click('.remove-room');
    assert.equal(await js("JSON.parse(localStorage.getItem('overpitted.live.library')).rooms.length"),0);
    checks.push('favorite form and current-room star deduplicate canonical URLs; statuses distinguish offline/live/network unknown; newly-live badge, assignment, storage, detection preference and removal work');
  } finally { await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch'); }
}

async function qualitySelection() {
  await reload({version:4,...defaults,libraryOpen:false,layout:'split',volumes:{a:37,b:64}});
  await js(`(() => {
    const original = window.fetch; window.liveTestRestoreFetch = () => {window.fetch=original;}; window.liveTestQualityRequests=[];
    window.fetch=(input,...args)=>{
      const url=new URL(String(input),location.href);
      if(url.pathname==='/f1/resolve') {
        window.liveTestQualityRequests.push(url.searchParams.get('quality'));
        return Promise.resolve(new Response(JSON.stringify({url:location.origin+'/__live-controls-cancelled.quality.webm',qualities:[{id:'auto',label:'自动',available:true},{id:'10000',label:'原画',available:true},{id:'400',label:'蓝光',available:true},{id:'20000',label:'4K',available:false}]}),{headers:{'Content-Type':'application/json'}}));
      }
      return original(input,...args);
    };
  })()`);
  try {
    await click(card('a')+' .playback-button');
    await wait("document.querySelector('.quality-select').options.length===4");
    await fixture();
    assert.equal(await js("document.querySelector('.quality-select option[value=\"20000\"]').disabled"),true,'unavailable provider quality is disabled');
    await change(card('a')+' .quality-select','400');
    await wait("window.liveTestQualityRequests.includes('400')");
    await fixture(['a']);
    await click(card('a')+' .playback-button');
    await wait("document.querySelector('.pane[data-side=a] video').paused");
    await change(card('a')+' .quality-select','10000');
    await wait("window.liveTestQualityRequests.includes('10000')");
    assert.equal(await js("document.querySelector('.pane[data-side=a] video').paused"),true,'quality change retains paused state');
    await assertVolume('a',37); await assertVolume('b',64);
    await reload();
    assert.equal(await js("document.querySelector('.quality-select').value"),'10000','selected provider quality survives restart before options reload');
    const shared=new URL(target); shared.searchParams.set('a','https://live.bilibili.com/888888');
    await win.loadURL(shared.href); await ready();
    assert.equal(await js("document.querySelector('.source-select').title"),'https://live.bilibili.com/888888');
    assert.equal(await js("document.querySelector('.quality-select').value"),'auto','shared source override must not inherit another room quality');
    checks.push('provider quality options are selectable; unavailable quality is disabled; requested quality reaches resolver; paused playback and volumes stay preserved; selected quality persists but shared new source resets it');
  } finally { await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch'); }
}

async function danmakuPlayback() {
  // Timing assertions require spare tracks; compact/reduced-motion admission
  // deliberately drops screen comments when every complete row is occupied.
  win.setContentSize(1280,860);
  await reload({version:4,...defaults,libraryOpen:false,layout:'split',volumes:{a:37,b:64},danmaku:{enabled:false,source:'b',offset:0,area:100}});
  await fixture();
  await chatFixture();
  try {
    await click('.danmaku-button');
    await click('.danmaku-switch input');
    await wait("window.liveTestChat.length===1 && document.querySelector('.danmaku-state').textContent.includes('已连接')");
    await js("window.liveTestSendChat('正在比赛')");
    await wait("document.querySelector('.danmaku-layer').textContent.includes('正在比赛')");
    await click(card('b')+' .playback-button');
    await wait("document.querySelector('.danmaku-layer').classList.contains('paused')");
    const pausedX=await js("document.querySelector('.danmaku-message').getBoundingClientRect().x");
    await js("window.liveTestSendChat('暂停后应等待')");
    await delay(1100);
    assert.equal(await js("document.querySelector('.danmaku-layer').textContent.includes('暂停后应等待')"),false,'incoming comments wait while followed video is paused');
    assert.ok(Math.abs(await js("document.querySelector('.danmaku-message').getBoundingClientRect().x")-pausedX)<1,'native pause freezes actual comment position');
    await click(card('b')+' .playback-button');
    await wait("document.querySelector('.danmaku-layer').textContent.includes('暂停后应等待')");
    await change('.danmaku-settings input[type=number]',3);
    await js("window.liveTestSendChat('三秒校准')");
    await delay(1000);
    assert.equal(await js("document.querySelector('.danmaku-layer').textContent.includes('三秒校准')"),false);
    await wait("document.querySelector('.danmaku-layer').textContent.includes('三秒校准')");
    await change('.danmaku-settings select','a');
    await wait("window.liveTestChat.length===2 && window.liveTestChat[0].aborted");
    assert.equal(await js('window.liveTestChat[1].url'),defaults.a);
    assert.equal(await js("document.querySelectorAll('.danmaku-message').length"),0,'source changes clear old comments');
    assert.equal(await js("document.querySelector('.comment-log') === null"),true,'source changes clear recent comment history');
    await change('.danmaku-settings input[type=number]',0);
    await js("window.liveTestSendChat('<img src=x onerror=alert(1)>')");
    await wait("document.querySelector('.danmaku-layer').textContent.includes('<img')");
    assert.equal(await js("document.querySelector('.danmaku-layer img') === null"),true,'comments remain escaped text');
    await shot('danmaku-playback');
    await click('.danmaku-switch input');
    await wait("window.liveTestChat[1].aborted && !document.querySelector('.danmaku-layer')");
    assert.equal(await js("document.querySelector('.comment-log') === null"),true,'disabling clears recent comment history');
    checks.push('SSE comments follow selected media; native pause freezes position and new delivery; resume and delay calibration work; source switch and disable abort old connection and clear comments; text stays escaped');
  } finally { await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch'); }
}
async function chatFixture() {
  await js(`(() => {
    const original=window.fetch; window.liveTestRestoreFetch=()=>{window.fetch=original;}; window.liveTestChat=[];
    window.fetch=(input,...args)=>{
      const url=new URL(String(input),location.href);
      if(url.pathname!=='/f1/danmaku') return original(input,...args);
      const stream={url:url.searchParams.get('url'),aborted:false,send:null};
      const body=new ReadableStream({start(controller){
        stream.send=message=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(message)+'\\n\\n'));
        args[0]?.signal?.addEventListener('abort',()=>{stream.aborted=true;controller.error(new DOMException('Aborted','AbortError'));},{once:true});
      }});
      window.liveTestChat.push(stream);
      stream.send({type:'status',state:'connected'});
      return Promise.resolve(new Response(body,{headers:{'Content-Type':'text/event-stream'}}));
    };
    window.liveTestSendChat=(text,id=text)=>window.liveTestChat.at(-1).send({type:'message',id,text,user:'测试观众',color:'#ffffff',timestamp:Date.now()+20});
  })()`);
}
const danmakuLabels={area:'弹幕显示区域',fontSize:'弹幕字体大小',speed:'弹幕速度',opacity:'弹幕不透明度'};
const displayDefaults={area:50,fontSize:24,speed:1,opacity:100};
const danmakuInput=field=>`input[aria-label="${danmakuLabels[field]}"]`;
async function displayValues() {
  return js(`Object.fromEntries(Object.entries(${JSON.stringify(danmakuLabels)}).map(([field,label])=>{const input=document.querySelector('input[aria-label="'+label+'"]');if(!input||input.type!=='range')throw Error('Missing display range '+label);return[field,Number(input.value)];}))`);
}
async function setDisplay(values) { for(const[field,value]of Object.entries(values))await change(danmakuInput(field),value); }
async function danmakuPreferences() {
  const base={version:4,...defaults,libraryOpen:false,layout:'solo-a',volumes:{a:37,b:64},danmaku:{enabled:false,source:'a',offset:2}};
  await reload(base);await click('.danmaku-button');
  assert.deepEqual(await displayValues(),displayDefaults,'old version4 settings without display fields get defaults');
  const preferred={area:75,fontSize:32,speed:1.5,opacity:60};
  await setDisplay(preferred);
  const outputs=await js("[...document.querySelectorAll('.danmaku-settings output')].map(el=>el.textContent.trim())");
  for(const value of ['75%','32px','1.5x','60%'])assert.ok(outputs.some(text=>text.replaceAll(' ','').replace('×','x').replace('顶部','')===value),'visible display output '+value);
  const saved=await js("JSON.parse(localStorage.getItem('overpitted.live'))");
  assert.equal(saved.version,4);for(const[field,value]of Object.entries(preferred))assert.equal(saved.danmaku[field],value);
  await reload();await click('.danmaku-button');assert.deepEqual(await displayValues(),preferred,'all four display values survive reload');
  await click('[aria-label="恢复弹幕显示默认设置"]');assert.deepEqual(await displayValues(),displayDefaults);
  assert.equal(await js("document.querySelector('.danmaku-settings select').value"),'a');
  assert.equal(await js("document.querySelector('.danmaku-settings input[type=number]').value"),'2');
  assert.equal(await js("document.querySelector('.danmaku-switch input').checked"),false,'display reset preserves enable/source/offset');
  for(const[stored,expected,label]of [
    [{area:900,fontSize:-50,speed:9,opacity:-1},{area:100,fontSize:14,speed:2,opacity:10},'range clamp'],
    [{area:65,fontSize:31.7,speed:1.13,opacity:66},{area:75,fontSize:32,speed:1.25,opacity:70},'step quantization'],
    [{area:'75',fontSize:null,speed:'2',opacity:{}},displayDefaults,'invalid types'],
  ]){await reload({...base,danmaku:{...base.danmaku,...stored}});await click('.danmaku-button');assert.deepEqual(await displayValues(),expected,label);}
  for(const[width,height]of [[1280,860],[1024,700]]){
    win.setContentSize(width,height);await delay(120);
    const controls=await js(`Object.values(${JSON.stringify(danmakuLabels)}).map(label=>{const input=document.querySelector('input[aria-label="'+label+'"]'),r=input.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{label,x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,visible:hit===input};})`);
    measurements.push({label:'danmaku settings layout',width,height,controls});
    assert.ok(controls.every(r=>r.visible&&r.width>0&&r.x>=0&&r.y>=0&&r.right<=width&&r.bottom<=height),'display sliders fit '+width+'px');
    await shot('danmaku-settings-'+width);
  }
  win.setContentSize(1280,860);await delay(100);
  checks.push('four labeled display ranges and units update; version4 legacy defaults, persistence, display-only reset, clamping, step rounding and invalid-type fallback work at1280/1024px');
}
async function assertDanmakuRegion(label,area,expectRows=true) {
  const geometry=await js(`(()=>{const layer=document.querySelector('.danmaku-layer'),screen=document.querySelector('.screens'),r=layer.getBoundingClientRect(),s=screen.getBoundingClientRect();return{layer:{x:r.x,y:r.y,width:r.width,height:r.height},screen:{x:s.x,y:s.y,width:s.width,height:s.height},rows:[...layer.querySelectorAll('.danmaku-message')].filter(el=>{const style=getComputedStyle(el);return style.visibility!=='hidden'&&style.display!=='none'}).map(el=>{const q=el.getBoundingClientRect();return{text:el.textContent,top:q.y,bottom:q.bottom,font:getComputedStyle(el).fontSize}})};})()`);
  measurements.push({label,...geometry});
  assert.ok(Math.abs(geometry.layer.height-geometry.screen.height*area/100)<=1,label+': layer area matches percent');
  assert.ok(Math.abs(geometry.layer.y-geometry.screen.y)<=1,label+': region begins at picture top');
  if(expectRows)assert.ok(geometry.rows.length>0,label+': at least one complete row remains visible');
  else assert.equal(geometry.rows.length,0,label+': insufficient height hides whole rows');
  assert.ok(geometry.rows.every(row=>row.top>=geometry.layer.y-1&&row.bottom<=geometry.layer.y+geometry.layer.height+1),label+': no clipped rows outside selected area');
}
async function miniSettingsAccessibility() {
  win.setContentSize(380,240);await delay(150);
  await click('.danmaku-button');
  const selectors=[...Object.keys(danmakuLabels).map(danmakuInput),'.danmaku-switch input','.danmaku-settings select','.danmaku-settings input[type=number]','[aria-label="恢复弹幕显示默认设置"]'];
  for(const selector of selectors){
    await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'nearest'})`);await delay(50);
    const state=await js(`(()=>{const input=document.querySelector(${JSON.stringify(selector)}),r=input.getBoundingClientRect(),toolbar=document.querySelector('.toolbar'),t=toolbar.getBoundingClientRect(),dock=document.querySelector('.control-dock').getBoundingClientRect();return{selector:${JSON.stringify(selector)},x:r.x,y:r.y,right:r.right,bottom:r.bottom,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===input,scrollTop:toolbar.scrollTop,toolbarBottom:t.bottom,dockTop:dock.top,width:innerWidth,height:innerHeight}})()`);
    measurements.push({label:'minimum mini settings accessibility',...state});
    assert.ok(state.hit&&state.x>=0&&state.y>=0&&state.right<=state.width&&state.bottom<=state.height,'minimum mini control reachable: '+selector);
    assert.ok(state.toolbarBottom<=state.dockTop+1,'minimum mini toolbar never overlaps audio dock');
    if(selector===danmakuInput('opacity'))await shot('danmaku-settings-mini-380');
  }
  await js("document.querySelector('.toolbar').scrollTop=0");await click('.danmaku-button');
  await assertDanmakuRegion('minimum mini25% omits incomplete40px rows',25,false);
  win.setContentSize(720,440);await delay(120);
}
async function danmakuBackground() {
  // A hidden BrowserWindow uses focus emulation for trusted pointer input.
  // Override only Page Visibility's public readings for this lifecycle case;
  // media, timeline clock and the local SSE reader keep running normally.
  await js(`(()=>{window.liveTestHidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.liveTestHidden});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.liveTestHidden?'hidden':'visible'});window.liveTestVisibility=hidden=>{window.liveTestHidden=hidden;document.dispatchEvent(new Event('visibilitychange'));};})()`);
  try{
    await click(card('b')+' .playback-button');
    await wait("!document.querySelector('.danmaku-layer').classList.contains('paused')");
    await js("window.liveTestSendChat('切后台前可见')");
    await wait("document.querySelector('.danmaku-layer').textContent.includes('切后台前可见')");
    await js("window.liveTestVisibility(true);window.liveTestSendChat('后台消息已消费')");
    await wait("document.querySelector('.comment-log').textContent.includes('后台消息已消费')");
    assert.equal(await js("document.querySelectorAll('.danmaku-message').length"),0,'background clears stale screen comments and consumes new messages without displaying');
    await js('window.liveTestVisibility(false)');await delay(350);
    assert.equal(await js("document.querySelectorAll('.danmaku-message').length"),0,'foreground does not replay old screen positions or background messages');
    await js("window.liveTestSendChat('回前台新消息')");
    await wait("document.querySelector('.danmaku-layer').textContent.includes('回前台新消息')");
    assert.equal(await js('window.liveTestChat.length'),1,'visibility lifecycle retains SSE connection');
    checks.push('Page Visibility lifecycle clears old screen positions; background messages are consumed without displaying or replaying; foreground resumes fresh messages without SSE reconnect');
  }finally{await js("delete document.hidden;delete document.visibilityState;delete window.liveTestVisibility;delete window.liveTestHidden;document.dispatchEvent(new Event('visibilitychange'))");}
}
async function danmakuDisplayPlayback() {
  await reload({version:4,...defaults,libraryOpen:false,layout:'solo-a',volumes:{a:37,b:64},danmaku:{enabled:false,source:'b',offset:0,...displayDefaults,area:100}});
  await fixture();await chatFixture();
  if(!win.webContents.debugger.isAttached())win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  const position=()=>js("({x:window.liveTestSettingsMessage.getBoundingClientRect().x,time:performance.now(),connected:window.liveTestSettingsMessage.isConnected})");
  try {
    await click('.danmaku-button');
    await click('.danmaku-switch input');
    await wait('window.liveTestChat.length===1');
    await js("['即时设置验证','第二行弹幕','第三行弹幕','第四行弹幕','第五行弹幕'].forEach(text=>window.liveTestSendChat(text))");
    await wait("document.querySelectorAll('.danmaku-message').length>=4");
    await js("window.liveTestSettingsMessage=[...document.querySelectorAll('.danmaku-message')].find(el=>el.textContent==='即时设置验证')");
    await delay(350);
    await click(card('b')+' .playback-button');
    await wait("document.querySelector('.danmaku-layer').classList.contains('paused')");
    const stopped=await position();
    await setDisplay({area:25,fontSize:32,speed:1.5,opacity:40});await delay(150);
    assert.equal(await js("getComputedStyle(window.liveTestSettingsMessage).fontSize"),'32px','current comment size changes immediately');
    assert.equal(await js("getComputedStyle(document.querySelector('.danmaku-layer')).opacity"),'0.4','current layer opacity changes immediately');
    assert.equal((await position()).connected,true,'settings retain existing comment element');
    assert.ok(Math.abs((await position()).x-stopped.x)<1,'paused settings changes do not move current comment horizontally');
    await assertDanmakuRegion('paused current comments reflow at25%',25);
    await delay(700);assert.ok(Math.abs((await position()).x-stopped.x)<1,'paused comment remains frozen after visual changes');
    assert.equal(await js('window.liveTestChat.length'),1,'display changes do not reconnect SSE');
    await setDisplay({area:100,fontSize:24,speed:.5,opacity:100});
    await click(card('b')+' .playback-button');
    await wait("!document.querySelector('.danmaku-layer').classList.contains('paused')");await delay(80);
    const lowStart=await position();await delay(650);const lowEnd=await position();
    await setDisplay({speed:2});const switched=await position();
    assert.ok(switched.x<=lowEnd.x+1&&lowEnd.x-switched.x<35,'speed changes preserve continuous position without jumping');
    await delay(650);const highEnd=await position();
    const low=(lowStart.x-lowEnd.x)/(lowEnd.time-lowStart.time),high=(switched.x-highEnd.x)/(highEnd.time-switched.time),ratio=high/low;
    measurements.push({label:'actual comment speed .5x versus2x',low,high,ratio,lowStart,lowEnd,switched,highEnd});
    assert.ok(low>0&&high>low&&ratio>2.8&&ratio<5.3,'2x comments move approximately four times as far per millisecond as.5x');
    await click(card('b')+' .playback-button');await wait("document.querySelector('.danmaku-layer').classList.contains('paused')");
    await setDisplay({area:25,fontSize:40,speed:.5,opacity:70});
    await click('.danmaku-button');
    await click('.mini-button');await wait("document.querySelector('.page').classList.contains('mini-player')");await delay(180);
    await assertDanmakuRegion('mini player25% with40px rows',25);await shot('danmaku-mini-area');
    await miniSettingsAccessibility();
    await click('.mini-button');await wait("!document.querySelector('.page').classList.contains('mini-player')");
    await click('.fullscreen-button');await wait("!!document.fullscreenElement");await delay(180);
    await assertDanmakuRegion('fullscreen25% with40px rows',25);await shot('danmaku-fullscreen-area');
    assert.equal(await js('window.liveTestChat.length'),1,'resize, fullscreen and mini preserve original SSE connection');
    await js('document.exitFullscreen()');await wait('!document.fullscreenElement');
    await click('.danmaku-button');
    await setDisplay({area:100,fontSize:24,speed:1,opacity:100});
    await danmakuBackground();
    await click('.danmaku-switch input');
    await wait('window.liveTestChat[0].aborted');
    checks.push('existing comments immediately apply area/font/opacity while paused; speed changes actual movement continuously at4x ratio; complete rows stay inside selected region in mini/fullscreen without SSE reconnect');
  } finally {
    await js('window.liveTestRestoreFetch?.(); delete window.liveTestRestoreFetch');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  }
}

async function miniPlayer() {
  await reload({version:4,...defaults,libraryOpen:false,layout:'solo-a',volumes:{a:37,b:64}});
  await fixture();
  const before={bounds:win.getBounds(),minimum:win.getMinimumSize(),onTop:win.isAlwaysOnTop()};
  const streams=await js("[...document.querySelectorAll('video')].map(v=>v.srcObject.id)");
  await click('.mini-button');
  await wait("document.querySelector('.page').classList.contains('mini-player')");
  assert.equal(win.isAlwaysOnTop(),true,'desktop mini player is pinned');
  assert.deepEqual(win.getMinimumSize(),[380,240]);
  assert.ok(win.getBounds().width<=720 && win.getBounds().height<=440);
  await assertPlaying('mini player preserves both streams');
  assert.deepEqual(await js("[...document.querySelectorAll('video')].map(v=>v.srcObject.id)"),streams,'mini player retains actual streams');
  await fullscreenPicture('mini player full picture');
  await shot('mini-player');
  assert.equal(await js("[12,innerWidth/2,innerWidth-12].every(x=>document.elementFromPoint(x,innerHeight/2)?.closest('.stage'))"),true,'mini player picture must remain visible above the app navigation across the full width');
  const viewport=await js('({width:innerWidth,height:innerHeight})');
  await pointer(viewport.width/2,10);
  await pointer(viewport.width/2,viewport.height/2);
  await delay(5300);
  await assertHiddenControls('mini player immersive idle');
  await pointer(viewport.width/2,10);
  await wait("!document.querySelector('.stage').classList.contains('controls-hidden')");
  await click('.mini-button');
  await wait("!document.querySelector('.page').classList.contains('mini-player')");
  assert.deepEqual(win.getBounds(),before.bounds,'normal window bounds restored');
  assert.deepEqual(win.getMinimumSize(),before.minimum);
  assert.equal(win.isAlwaysOnTop(),before.onTop);
  await assertPlaying('leaving mini player preserves both streams');
  await assertControlsVisible('leaving mini player restores controls');
  checks.push('actual Electron IPC mini player resizes and pins the same window; streams remain alive; full picture and idle overlay hiding work; return restores bounds and pin/minimum settings');
}

app.whenReady().then(async () => {
  ipcMain.handle('win:when-visible', () => {});
  ipcMain.handle('win:is-maximized', () => false);
  win = new BrowserWindow({ width:1280, height:860, useContentSize:true, frame:false, show:false,
    webPreferences:{ preload:resolve('electron/preload.cjs'), contextIsolation:true, nodeIntegration:false, backgroundThrottling:false, autoplayPolicy:'no-user-gesture-required' } });
  const { installMiniPlayer } = await import('../electron/mini-player.mjs');
  installMiniPlayer(win,{ipcMain,screen});
  win.webContents.setAudioMuted(true);
  // Fixtures and generated media are local. Keep provider requests offline even if a test fails mid-transition.
  win.webContents.session.webRequest.onBeforeRequest({ urls:['http://*/*','https://*/*'] }, (details, callback) => callback({cancel:new URL(details.url).origin!==target.origin || (details.resourceType === 'media' && details.url.includes('__live-controls-cancelled.'))}));
  win.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) rendererErrors.push(details.message);
  });
  try {
    await win.loadURL(target.href);
    await ready();
    await js("Object.keys(localStorage).filter(key => key.startsWith('overpitted.live')).forEach(key => localStorage.removeItem(key))");
    await reload({ version:2, ...defaults });
    assert.deepEqual(await js("[...document.querySelectorAll('.layouts button')].map(b => b.textContent.trim())"), ['主 + 数据','只看主','只看数据']);
    assert.deepEqual(await js("[...document.querySelectorAll('.source-select')].map(s => s.title)"), [defaults.a, defaults.b]);
    await assertVolume('a',100); await assertVolume('b',100);
    assert.equal(await js("!!document.querySelector('.sync-controls') && document.querySelector('.sync-controls').getBoundingClientRect().height > 0"), false);
    assert.equal(await js("document.body.textContent.includes('只看一路时，另一路声音仍保留；音量和画面比例自动记忆。')"),false,'removed permanent viewing hint');
    checks.push('legacy v2 sources restored; exactly three layouts; synchronization details initially collapsed');

    await cancelDeferredSync('resolve');
    await cancelDeferredSync('playlist');
    await cancelDeferredSync('resolve',true);
    checks.push('sync can be cancelled during resolution/checking or with one stream playing; playback continues and late responses never attach the cancelled stream');

    await setVolume('a',37); await setVolume('b',64);
    await fixture();
    assert.equal(await js("[...document.querySelectorAll('.playback-button')].every(button => button.querySelectorAll('svg path').length > 0)"), true);
    await shot('split');
    checks.push('both volume percentages match real media state; playing pause buttons contain visible SVG paths');

    await chooseLayout('只看主');
    await assertControlsVisible('solo main'); await assertPlaying('solo main');
    assert.equal(await js("document.querySelector('.pane[data-side=b]').getBoundingClientRect().width"),0);
    await setVolume('b',23);
    await click(card('b') + ' .playback-button');
    await wait("document.querySelector('.pane[data-side=b] video').paused");
    assert.equal(await js("document.querySelector('.pane[data-side=a] video').paused"),false);
    await click(card('b') + ' .playback-button');
    await assertPlaying('hidden commentary resumed');
    await shot('solo-main');
    checks.push('solo main keeps commentary playing and adjustable; hidden commentary can pause and resume independently');

    await click('.pane[data-side=a] .zoom');
    await wait("document.querySelector('.divider') !== null");
    await click('.pane[data-side=b] .zoom');
    await assertControlsVisible('zoom data'); await assertPlaying('zoom data');
    await key('.stage','f'); await assertPlaying('F solo main');
    assert.equal(await js("document.querySelector('.pane[data-side=b]').getBoundingClientRect().width"),0);
    await key('.stage','F',true); await assertPlaying('Shift+F solo data');
    assert.equal(await js("document.querySelector('.pane[data-side=a]').getBoundingClientRect().width"),0);
    await key('.stage','Escape');
    await wait("document.querySelector('.divider') !== null");
    checks.push('zoom buttons and F / Shift+F / Escape preserve both streams while changing layouts');

    await click(card('a') + ' .mute-button'); await assertVolume('a',0);
    await click(card('a') + ' .mute-button'); await assertVolume('a',37);
    await setVolume('b',0);
    await chooseLayout('只看主');
    await reload();
    await assertVolume('a',37); await assertVolume('b',0);
    assert.equal(await js("document.querySelector('.pane[data-side=b]').getBoundingClientRect().width"),0);
    await click(card('b') + ' .mute-button'); await assertVolume('b',23);
    const saved = await js("JSON.parse(localStorage.getItem('overpitted.live'))");
    assert.equal(saved.version,4); assert.deepEqual(saved.volumes,{a:37,b:23});
    checks.push('independent volumes, zero mute, last audible level and solo layout survive reload');

    await chooseLayout('主 + 数据');
    await click('.sync-toggle');
    await wait("document.querySelector('.sync-controls')?.getBoundingClientRect().height > 0");
    await shot('synchronization');
    await click('.sync-toggle');
    await wait("!document.querySelector('.sync-controls') || document.querySelector('.sync-controls').getBoundingClientRect().height === 0");
    for (const width of [1280,1024]) {
      win.setContentSize(width,width === 1280 ? 860 : 700);
      await delay(140);
      for (const endpoint of ['Home','End']) {
        await key('.divider',endpoint);
        await assertGeometry(width + 'px ' + endpoint);
      }
      await shot('compact-' + width);
    }
    await reload();
    assert.equal(await js("Number(document.querySelector('.divider').getAttribute('aria-valuenow'))"),82);
    checks.push('sync details expand and collapse; controls fit 1024px/1280px and extreme split ratios; ratio survives reload');

    await immersiveFullscreen();

    await reload({ version:3, ...defaults, volumes:{a:-9,b:154}, audibleVolumes:{a:37,b:58}, layout:'solo-a', ratio:999 });
    await assertVolume('a',0); await assertVolume('b',100);
    await chooseLayout('主 + 数据');
    assert.equal(await js("Number(document.querySelector('.divider').getAttribute('aria-valuenow'))"),82);
    await reload({ version:3, ...defaults, volumes:{a:'25',b:null}, layout:'stack', ratio:'bad' });
    await assertVolume('a',100); await assertVolume('b',100);
    assert.equal(await js("document.querySelector('.layouts button.on')?.textContent.trim()"),'主 + 数据');
    await reload('{broken JSON');
    await assertVolume('a',100); await assertVolume('b',100);
    checks.push('out-of-range stored numbers clamp; invalid volume types/layout and corrupt storage safely fall back');

    await reload({ version:3, ...defaults, b:target.origin + '/branding/overpitted-tire.svg', bKind:'web', volumes:{a:37,b:64}, audibleVolumes:{a:37,b:64}, layout:'solo-a', ratio:62 });
    assert.equal(await js(`!!document.querySelector(${JSON.stringify(card('b'))})`),true);
    assert.equal(await js(`![...document.querySelectorAll(${JSON.stringify(card('b') + ' .volume-range,' + card('b') + ' .mute-button')})].some(el => !el.disabled)`),true);
    await fullscreenWebEdges();
    await js("(() => { const select = document.querySelectorAll('.source-select')[1]; select.value='0'; select.dispatchEvent(new Event('change',{bubbles:true})); })()");
    await wait("!document.querySelector('.control-card[data-side=b] .volume-range')?.disabled");
    await assertVolume('b',64);
    checks.push('web mode exposes no working video-audio controls; switching back restores the remembered stream volume');
    await channelSelection();
    await roomLibrary();
    await qualitySelection();
    await danmakuPlayback();
    await danmakuPreferences();
    await danmakuDisplayPlayback();
    await miniPlayer();
    assert.deepEqual(rendererErrors,[],'unexpected renderer failures');
    await finish(0);
  } catch (error) { await finish(1,String(error.stack || error)); }
}).catch(error => finish(1,String(error.stack || error)));
