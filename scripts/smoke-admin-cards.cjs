// Run against the server build with an isolated database and a disposable profile.
const { app, BrowserWindow } = require('electron');
const { mkdtempSync, mkdirSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

mkdirSync('.cache', { recursive: true });
const root = mkdtempSync(resolve('.cache/admin-cards-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');

async function check() {
  const { createGameServer } = await import('../server/app.mjs');
  const server = createGameServer({ dataDir: root, distDir: resolve('dist-server'),
    cardAssetsDir: resolve('public/cards'), adminKey: 'test-admin' });
  const win = new BrowserWindow({ show: false, width: 1024, height: 700, webPreferences: { backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code);
  async function wait(condition) {
    for (let i = 0; i < 120; i++) {
      if (await js(condition)) return;
      await delay(100);
    }
    throw Error(condition);
  }
  try {
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    await win.loadURL(`http://127.0.0.1:${server.address().port}/?page=admin`);
    await wait(`!!document.querySelector('.access button:enabled')`);
    await js(`(() => {const field = document.querySelector('.access input'); field.value='test-admin';
      field.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.access button').click()})()`);
    await wait(`!!document.querySelector('.admin-tabs')`);
    await js(`[...document.querySelectorAll('.admin-tabs button')].find(el=>el.textContent.trim()==='卡池管理').click()`);
    await wait(`document.querySelectorAll('.card-item').length===24`);
    const catalog = JSON.parse(readFileSync('src/data/topps-cards.json', 'utf8'));
    const longest = catalog.reduce((a,b) => a.name.length >= b.name.length ? a : b);
    await js(`(() => {const field = document.querySelector('.toolbar input'); field.value=${JSON.stringify(longest.id.toUpperCase())};
      field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(`!!document.querySelector('.card-item b') && document.querySelector('.card-item b').textContent===${JSON.stringify(longest.name)}`);
    await js('document.fonts.ready.then(()=>true)');
    for (const zoom of [1, 1.25, 1.5]) {
      win.webContents.setZoomFactor(zoom);
      await delay(200);
      const overflow = await js(`Array.from(document.querySelectorAll('.card-item,.card-item b,.card-item small,.admin-tabs button,.toolbar button,.pagination')).filter(el=>el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1).map(el=>el.textContent)`);
      assert.deepEqual(overflow, []);
    }
    console.log('Passed admin card search and text layout at 100%, 125%, 150%');
  } finally {
    win.destroy();
    server.closeAllConnections();
    server.close();
  }
}
app.whenReady().then(check).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
