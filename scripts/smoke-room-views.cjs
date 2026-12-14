// Exercise the shipped desktop bridge with isolated platform fixtures, never posting to real rooms.
const { app, session } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const assert = require('node:assert/strict');
const target = resolve(process.argv[2]);
const out = resolve('.cache/room-views');
mkdirSync(out, { recursive: true });
app.setPath('userData', join(out, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const checks = [];
const delay = ms => new Promise(done => setTimeout(done, ms));
const rooms = {
  twitch: 'www.twitch.tv/formula1', kick: 'kick.com/formula1', youtube: 'www.youtube.com/watch?v=aBCdefG_123',
  tencent: 'sports.qq.com/kbsweb/game.htm?mid=100000:12345', huya: 'www.huya.com/123', douyu: 'www.douyu.com/456',
  douyin: 'live.douyin.com/789', kuaishou: 'live.kuaishou.com/u/abc', bilibili: 'live.bilibili.com/123', qie: 'www.qie.tv/123',
};
function finish(error) {
  writeFileSync(join(out, 'result.json'), JSON.stringify({ passed: !error, checks, error: error?.stack }, null, 2));
  app.exit(error ? 1 : 0);
}
setTimeout(() => finish(Error('timeout')), 100000);
app.whenReady().then(() => {
  for (const id of Object.keys(rooms)) {
    session.fromPartition('persist:overpitted-room-' + id).protocol.handle('https', () => new Response(
      '<meta charset="utf-8"><input><button onclick="document.querySelector(`output`).textContent=document.querySelector(`input`).value">Send</button><output></output>',
      { headers: { 'content-type': 'text/html; charset=utf-8' } }));
  }
});
app.once('browser-window-created', (_event, win) => {
  win.show = () => win.showInactive();
  const js = code => win.webContents.executeJavaScript(code, true);
  async function wait(condition, name) {
    for (let n = 0; n < 150; n++) { if (await condition()) return; await delay(70); }
    throw Error('Timed out: ' + name);
  }
  const ready = selector => wait(() => js(`!!document.querySelector('${selector}') && !document.querySelector('.main[inert]')`), selector);
  const click = selector => js(`document.querySelector('${selector}').click()`);
  const views = () => win.contentView.children.filter(view => view.webContents);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.loadURL('ovp://app/?page=settings');
      await ready('.connection .ui-tag');
      await wait(() => js(`document.querySelector('.connection .ui-tag').textContent.includes('已连接 OverPitted 官方服务器')`), 'public service');
      checks.push('official server connected in settings');
      for (const [id, address] of Object.entries(rooms)) {
        const url = 'https://' + address;
        await win.loadURL('ovp://app/?page=live&a=' + encodeURIComponent(url));
        await ready('.room-actions button[aria-pressed]');
        await click('.room-actions button[aria-pressed]');
        const paired = ['twitch', 'kick', 'youtube'].includes(id);
        await wait(() => views().length === (paired ? 2 : 1) && views().every(v => v.getVisible() && v.getBounds().width > 100 && !v.webContents.isLoading()), id);
        const view = views().at(-1);
        assert.equal(view.webContents.session, session.fromPartition('persist:overpitted-room-' + id));
        assert.equal(view.webContents.isAudioMuted(), paired || ['bilibili','qie'].includes(id));
        if (paired) {
          const video = views()[0].getBounds();
          assert.ok(video.x + video.width <= view.getBounds().x + 1);
          assert.match(view.webContents.getURL(), /popout|live_chat/);
        } else assert.equal(view.webContents.getURL(), url);
        const result = await view.webContents.executeJavaScript(`(() => {
          document.querySelector('input').value = 'F1 \\u{1F3C1}';
          document.querySelector('button').click();
          return document.querySelector('output').textContent;
        })()`);
        assert.equal(result, 'F1 \u{1F3C1}');
        await click(await js(`!!document.querySelector('.chat-pane')`) ? '.chat-pane .zoom' : '.room-back');
        await wait(() => views().length === (paired ? 1 : 0), 'close ' + id);
        checks.push(id + ' fixture: visible, input and close');
      }
      await win.loadURL('ovp://app/?page=profile');
      await ready('.card.driver');
      const colors = await js(`[...document.querySelectorAll('.card.driver')].map(el => getComputedStyle(el).backgroundImage)`);
      assert.ok(!colors.includes('none') && new Set(colors).size >= 10);
      checks.push('driver team backgrounds: ' + new Set(colors).size);
      finish();
    } catch (error) { finish(error); }
  });
});
require(join(target, 'resources/app.asar/main.cjs'));
