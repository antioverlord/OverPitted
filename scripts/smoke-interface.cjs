// Run after pack:win. Exercises the packaged interface without touching a player's profile.
const { app } = require('electron');
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const collectionOnly = process.argv.includes('--collection-only');
const catalog = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8'));
const out = resolve(collectionOnly ? '.cache/collection-smoke' : '.cache/interface-smoke');
mkdirSync(out, { recursive: true });
app.setPath('userData', resolve(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [];
const rendererErrors = [];
const watchdog = setTimeout(() => finish(1, 'Interface check timed out'), 180000);
function finish(code, error) {
  clearTimeout(watchdog);
  writeFileSync(resolve(out, 'result.json'), JSON.stringify({ passed: code === 0, checks, rendererErrors, error }, null, 2));
  app.exit(code);
}

app.on('browser-window-created', (_event, win) => {
  win.show = () => win.showInactive();
  win.webContents.setAudioMuted(true);
  win.webContents.on('render-process-gone', (_event, details) => rendererErrors.push(details));
  win.webContents.on('console-message', (_event, details) => {
    if (/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message)) rendererErrors.push(details.message);
  });
  const js = code => win.webContents.executeJavaScript(code);
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const wait = async condition => {
    for (let n = 0; n < 100; n++) {
      if (await js(condition)) return;
      await delay(100);
    }
    throw new Error('UI condition timed out: ' + condition);
  };
  const shot = async name => {
    await delay(120);
    // JPEG keeps each review artifact comfortably below the image input limit.
    writeFileSync(resolve(out, name + '.jpg'), (await win.webContents.capturePage()).toJPEG(78));
  };
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const pages = [
    ['schedule', '日程', "document.querySelectorAll('.race').length > 0"],
    ['data', '数据', "document.querySelector('h1')?.textContent === '数据'"],
    ['profile', '介绍', "!!document.querySelector('.card.driver')"],
    ['live', '直播', "document.querySelectorAll('video').length === 2"],
    ['predict', '预测', "document.querySelector('h1')?.textContent === '胡闹预测'"],
    ['gacha', '抽卡', "!!document.querySelector('.gacha-page') && !!document.querySelector('.fan-card img')"],
    ['rank', '排名', "document.querySelector('h1')?.textContent === '胡闹预测排行榜'"],
    ['settings', '设置', "document.querySelectorAll('.theme').length === 12"],
  ];
  const inspect = async label => {
    await delay(180);
    assert.equal(await js("!!document.querySelector('.topbar .wallet svg')&&!document.querySelector('.topbar .wallet img')"),true,label+': header wallet uses the vector coin');
    await wait(`(() => [...document.images].filter(i => {
      const b = i.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight;
    }).every(i => i.complete && i.naturalWidth > 0))()`);
    const fit = await js(`(() => {
      const body = document.querySelector('main.body');
      const page = body?.firstElementChild;
      if (!body || !page) return null;
      const frame = body.getBoundingClientRect(), box = page.getBoundingClientRect();
      const heading = page.querySelector('h1')?.textContent;
      return {
        heading,
        fits: body.scrollWidth <= body.clientWidth + 1 && box.left >= frame.left - 1 && box.right <= frame.right + 1 && box.bottom <= frame.bottom + 1,
        body: { width: body.clientWidth, scrollWidth: body.scrollWidth },
        page: { left: box.left, right: box.right, bottom: box.bottom },
        frame: { left: frame.left, right: frame.right, bottom: frame.bottom }
      };
    })()`);
    assert.equal(fit?.fits, true, label + ': page must fit: ' + JSON.stringify(fit));
    const brokenLocalImages = await js(`(() => [...document.images].filter(i => {
      const b = i.getBoundingClientRect();
      return i.complete && !i.naturalWidth && i.currentSrc.startsWith('ovp://app/') && b.width > 0 && b.height > 0 && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight;
    }).map(i => ({ src: i.currentSrc, alt: i.alt })))()`);
    assert.deepEqual(brokenLocalImages, [], label + ': visible packaged images must load');
    assert.deepEqual(rendererErrors, [], label + ': no uncaught renderer error');
    await shot(label);
    checks.push({ view: label, heading: fit.heading, fits: true, brokenLocalImages: 0 });
  };
  let started = false;
  win.webContents.on('did-finish-load', async () => {
    if (started) return;
    started = true;
    try {
      await wait("!!document.querySelector('nav') && !document.querySelector('.main').inert");
      await js(`window.addEventListener('error', e => console.error('Uncaught UI error: ' + e.message));
        window.addEventListener('unhandledrejection', e => console.error('Unhandled Promise Rejection: ' + e.reason));`);
      for (const [theme, themeName] of [['light', 'F1'], ['dark', 'Mercedes']]) {
        await click('nav button[aria-label="设置"]');
        await wait("document.querySelectorAll('.theme').length === 12");
        await js(`[...document.querySelectorAll('.theme')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(themeName)}).click()`);
        await wait(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`);
        for (const [width, height] of [[1280, 860], [1024, 700]]) {
          win.setSize(width, height);
          await delay(160);
          for (const [page, name, ready] of pages.filter(p => !collectionOnly || p[0] === 'gacha')) {
            await click(`nav button[aria-label="${name}"]`);
            if (collectionOnly) {
              await wait("!!document.querySelector('.gacha-page')");
              await click('.page-tabs [role=tab]:first-child');
            }
            await wait(ready);
            await inspect(`${theme}-${width}-${page}`);
            if (page === 'gacha') {
              await click('[data-testid="gacha-collection"]');
              if (collectionOnly) await js("(() => {const e=document.querySelector('.search input');e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));})()");
              await wait(`document.querySelectorAll('.album-card').length === 60 && document.querySelector('.collection-heading').dataset.total === '${catalog.length}'`);
              await inspect(`${theme}-${width}-collection`);
              if (collectionOnly) {
                await js("document.querySelector('.album').scrollTop = document.querySelector('.album').scrollHeight");
                await wait("(() => { const e=document.querySelector('.album'); return Math.abs(e.scrollTop+e.clientHeight-e.scrollHeight)<2; })()");
                await inspect(`${theme}-${width}-collection-bottom`);
                const last = catalog.at(-1);
                await js(`(() => {const e=document.querySelector('.search input');e.value=${JSON.stringify(last.driver)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
                await wait(`!!document.querySelector('.album-card[data-card-id="${last.id}"]') && document.querySelectorAll('.album-card').length < ${catalog.length}`);
                await js("document.querySelector('.album').scrollTop = 0");
                await inspect(`${theme}-${width}-collection-search`);
                if (theme === 'light' && width === 1280) {
                  const search = value => js(`(() => {const e=document.querySelector('.search input');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
                  await search('');
                  await wait(`document.querySelectorAll('.album-card').length === ${catalog.length}`);
                  await js("(() => {const a=document.querySelector('.album'),w=a.querySelector('.album-card.landscape');a.scrollTop+=w.getBoundingClientRect().top-a.getBoundingClientRect().top-a.clientHeight/2;})()");
                  await inspect('light-1280-orientation-boundary');
                  assert.deepEqual(await js("[...document.querySelector('.series-filter').options].map(e=>e.value)"), ['all','2024','2025','2026']);
                  for (const season of ['2024','2025','2026']) {
                    await js(`(() => {const e=document.querySelector('.series-filter');e.value=${JSON.stringify(season)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
                    await wait(`document.querySelectorAll('.album-card').length === ${catalog.filter(c => c.series.startsWith(season)).length}`);
                    await js("document.querySelector('.album').scrollTop = 0");
                    if (!catalog.some(c => c.series.startsWith(season))) assert.match(await js("document.querySelector('.album .empty').textContent"), new RegExp(season + ' 赛季卡片尚未收录'));
                    await inspect(`light-1280-season-${season}`);
                  }
                  await js("(() => {const e=document.querySelector('.series-filter');e.value='all';e.dispatchEvent(new Event('change',{bubbles:true}));})()");
                  for (const [query, driver] of [['周冠宇', 'Zhou Guanyu'], ['塞纳', 'Ayrton Senna']]) {
                    await search(query);
                    await wait(`document.querySelectorAll('.album-card').length === ${catalog.filter(c => [c.driver,c.name,c.team,c.series,c.number].join(' ').includes(driver)).length}`);
                    await inspect(`light-1280-search-${driver.split(' ')[0].toLowerCase()}`);
                  }
                  await search('');
                }
              }
            }
            if (page === 'predict') {
              await js("[...document.querySelectorAll('.modes button')].find(b => b.textContent === '官方预测').click()");
              await wait("document.querySelector('h1')?.textContent === '官方预测' && document.querySelectorAll('.race-card').length > 0");
              await inspect(`${theme}-${width}-official-predict`);
            }
          }
        }
      }
      assert.equal(checks.length, collectionOnly ? 22 : 40);
      finish(0);
    } catch (error) {
      try { await shot('failure'); } catch { /* Keep the original error. */ }
      finish(1, String(error.stack || error));
    }
  });
});
require(resolve(process.env.OVP_TEST_TARGET || 'release/OverPitted', 'resources/app.asar/main.cjs'));
