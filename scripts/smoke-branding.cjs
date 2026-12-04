// Targeted packaged branding check. Launch only with scripts/smoke-desktop.mjs.
const { app, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const out = resolve('.cache/branding-smoke');
mkdirSync(out, { recursive: true });
app.setPath('userData', resolve(out, 'profile'));
const report = { checks: [], rendererErrors: [] };
const watchdog = setTimeout(() => finish(1, 'Branding check timed out'), 60000);
function finish(code, error) {
  clearTimeout(watchdog);
  writeFileSync(resolve(out, 'result.json'), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  app.exit(code);
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function icoFrames(bytes) {
  assert.equal(bytes.readUInt16LE(0), 0);
  assert.equal(bytes.readUInt16LE(2), 1);
  return Array.from({ length: bytes.readUInt16LE(4) }, (_, n) => {
    const p = 6 + n * 16, start = bytes.readUInt32LE(p + 12), size = bytes.readUInt32LE(p + 8);
    assert.ok(start + size <= bytes.length);
    return { width: bytes[p] || 256, height: bytes[p + 1] || 256, hash: sha(bytes.subarray(start, start + size)) };
  });
}
function executableIcons(bytes) {
  const pe = bytes.readUInt32LE(0x3c);
  assert.equal(bytes.toString('ascii', pe, pe + 4), 'PE\0\0');
  const optional = pe + 24, plus = bytes.readUInt16LE(optional) === 0x20b;
  const sections = optional + bytes.readUInt16LE(pe + 20);
  const rvaOffset = rva => {
    for (let n = 0; n < bytes.readUInt16LE(pe + 6); n++) {
      const p = sections + n * 40, start = bytes.readUInt32LE(p + 12);
      if (rva >= start && rva < start + Math.max(bytes.readUInt32LE(p + 8), bytes.readUInt32LE(p + 16))) return bytes.readUInt32LE(p + 20) + rva - start;
    }
    throw Error('PE resource RVA outside sections');
  };
  const base = rvaOffset(bytes.readUInt32LE(optional + (plus ? 112 : 96) + 16));
  const entries = relative => {
    const p = base + relative, count = bytes.readUInt16LE(p + 12) + bytes.readUInt16LE(p + 14);
    return Array.from({ length: count }, (_, n) => {
      const q = p + 16 + n * 8, name = bytes.readUInt32LE(q), child = bytes.readUInt32LE(q + 4);
      return { id: name & 0x7fffffff, directory: !!(child & 0x80000000), child: child & 0x7fffffff };
    });
  };
  const resources = new Map();
  for (const type of entries(0).filter(e => [3, 14].includes(e.id))) {
    for (const item of entries(type.child)) {
      const language = entries(item.child)[0], p = base + language.child;
      const start = rvaOffset(bytes.readUInt32LE(p)), size = bytes.readUInt32LE(p + 4);
      resources.set(`${type.id}:${item.id}`, bytes.subarray(start, start + size));
    }
  }
  return [...resources].filter(([key]) => key.startsWith('14:')).map(([key, group]) => ({
    group: key,
    frames: Array.from({ length: group.readUInt16LE(4) }, (_, n) => {
      const p = 6 + n * 14, id = group.readUInt16LE(p + 12), image = resources.get(`3:${id}`);
      assert.ok(image, 'group icon points to an existing icon resource');
      return { width: group[p] || 256, height: group[p + 1] || 256, hash: sha(image) };
    }),
  }));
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
    for (let n = 0; n < 120; n++) { if (await js(condition)) return; await delay(75); }
    throw Error('UI condition timed out: ' + condition);
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  let started = false;
  win.webContents.on('did-finish-load', async () => {
    if (started) return;
    started = true;
    try {
      await wait("!!document.querySelector('.side nav')&&!document.querySelector('.main').inert");
      assert.equal(await js("document.querySelector('h1')?.textContent"), '日程');
      report.checks.push('packaged startup reaches the interactive schedule');
      const svgSource = readFileSync('public/branding/overpitted-tire.svg', 'utf8');
      const pngSize = nativeImage.createFromPath(resolve('public/branding/overpitted-icon.png')).getSize();
      assert.deepEqual(pngSize, { width: 512, height: 512 });
      const frames = icoFrames(readFileSync('public/branding/overpitted-icon.ico'));
      for (const size of [16, 32, 48, 256]) assert.ok(frames.some(f => f.width === size && f.height === size), `Windows icon includes ${size}px`);
      const groups = executableIcons(readFileSync('release/OverPitted/OverPitted.exe'));
      assert.ok(groups.length > 0 && groups.every(g => JSON.stringify(g.frames) === JSON.stringify(frames)), 'every packaged executable icon group embeds the current tire frames');
      report.icon = { pngSize, icoFrames: frames, executableGroups: groups };
      report.checks.push('512px source PNG, multiresolution ICO and packaged PE icon resources agree');
      const favicons = await js("[...document.querySelectorAll('link[rel*=icon]')].map(e=>new URL(e.href).pathname)");
      assert.ok(favicons.includes('/branding/overpitted-tire.svg') && favicons.includes('/branding/overpitted-icon.ico'), 'browser SVG and ICO favicons use the new tire');
      for (const [theme, name] of [['light', 'F1'], ['dark', 'Mercedes']]) {
        await click('nav button[aria-label="设置"]');
        await wait("document.querySelectorAll('.theme').length===12");
        await js(`[...document.querySelectorAll('.theme')].find(b=>b.querySelector('.t-main b')?.textContent.trim()===${JSON.stringify(name)}).click()`);
        await wait(`document.documentElement.dataset.theme===${JSON.stringify(theme)}`);
        await click('nav button[aria-label="日程"]');
        await wait("document.querySelector('h1')?.textContent==='日程'&&getComputedStyle(document.querySelector('.shutter')).visibility==='hidden'");
        for (const [width, height] of [[1280, 860], [1024, 700]]) {
          win.setSize(width, height);
          await delay(180);
          await wait("!!document.querySelector('.logo img')?.naturalWidth");
          const logo = await js(`(() => {const side=document.querySelector('.side'),logo=side.querySelector('.logo'),img=logo.querySelector('img'),word=logo.querySelector('.logo-word'),r=logo.getBoundingClientRect(),s=side.getBoundingClientRect(),i=img.getBoundingClientRect(),w=word.getBoundingClientRect(),nav=[...side.querySelectorAll('nav button')].map(e=>e.getBoundingClientRect());return {src:img.currentSrc,alt:img.alt,word:word.textContent,oldChecker:!!logo.querySelector('svg'),natural:[img.naturalWidth,img.naturalHeight],logo:{x:r.x,y:r.y,width:r.width,height:r.height},fits:i.left>=s.left&&i.right<=s.right&&i.top>=r.top&&i.bottom<=r.bottom&&w.left>=s.left&&w.right<=s.right&&nav.every(n=>n.top>=r.bottom-1&&n.bottom<=s.bottom)&&side.scrollWidth<=side.clientWidth+1&&side.scrollHeight<=side.clientHeight+1}})()`);
          assert.equal(new URL(logo.src).pathname, '/branding/overpitted-tire.svg');
          assert.match(logo.alt, /OverPitted/i);
          assert.equal(logo.word.trim().toUpperCase(), 'OVERPITTED');
          assert.equal(logo.oldChecker, false);
          assert.equal(logo.fits, true, 'logo, wordmark and all navigation controls fit: ' + JSON.stringify(logo));
          assert.equal(await js(`fetch(${JSON.stringify(logo.src)}).then(r=>r.text())`), svgSource, 'packaged logo contains the current source SVG');
          assert.deepEqual(report.rendererErrors, []);
          const label = `${theme}-${width}`;
          writeFileSync(resolve(out, label + '.jpg'), (await win.webContents.capturePage()).toJPEG(78));
          const crop = { x: Math.floor(logo.logo.x), y: Math.floor(logo.logo.y), width: Math.ceil(logo.logo.width), height: Math.ceil(logo.logo.height) };
          const captured = await win.webContents.capturePage(crop), bitmap = captured.toBitmap();
          let pink = 0;
          for (let p = 0; p < bitmap.length; p += 4) if (bitmap[p + 2] > 180 && bitmap[p] > 90 && bitmap[p + 1] < 170 && bitmap[p + 2] > bitmap[p + 1] * 1.3) pink++;
          assert.ok(pink > 20, 'the rendered logo visibly contains the pink tire');
          writeFileSync(resolve(out, label + '-logo.png'), captured.toPNG());
          report.checks.push({ view: label, logo, pinkPixels: pink });
        }
      }
      finish(0);
    } catch (error) {
      try { writeFileSync(resolve(out, 'failure.jpg'), (await win.webContents.capturePage()).toJPEG(78)); } catch {}
      finish(1, String(error.stack || error));
    }
  });
});
require('../release/OverPitted/resources/app/main.cjs');
