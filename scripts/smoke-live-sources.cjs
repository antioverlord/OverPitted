// 检查 release 中的来源菜单、存档迁移、网页嵌入及异步切源。
const { app } = require("electron");
const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const out = resolve(".cache/live-sources-smoke");
mkdirSync(out, { recursive: true });
app.setPath("userData", resolve(out, `profile-${Date.now()}`));
app.commandLine.appendSwitch("force-prefers-reduced-motion", "reduce");
const checks = [];
let finished = false;
const timeout = setTimeout(() => finish(1, "Smoke test timeout"), 120000);
function finish(code, error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  writeFileSync(resolve(out, "result.json"), JSON.stringify({ passed: code === 0, checks, error }, null, 2));
  app.exit(code);
}
app.on("browser-window-created", (_event, win) => {
  win.show = () => win.showInactive();
  win.webContents.setAudioMuted(true);
  const js = code => win.webContents.executeJavaScript(code, true);
  const wait = async condition => {
    for (let n = 0; n < 150; n++) {
      if (await js(condition)) return;
      await new Promise(r => setTimeout(r, 200));
    }
    throw Error("Condition timed out: " + condition);
  };
  const shot = async name => {
    await new Promise(r => setTimeout(r, 300));
    writeFileSync(resolve(out, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const choose = (side, value) => js(`(() => { const el = document.querySelectorAll('.source-select')[${side}]; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const fill = (selector, value) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  let started = false;
  win.webContents.on("did-finish-load", async () => {
    if (started) return;
    started = true;
    try {
      await js(`
        localStorage.setItem('overpitted.live', JSON.stringify({version:2,a:'https://example.com/old.m3u8',b:'https://example.com/old-data',bKind:'web'}));
        localStorage.setItem('overpitted.live.sources.a', JSON.stringify([{name:'之前的链接',url:'https://example.com/old.m3u8',kind:'stream'},{name:'保留的链接',url:'https://example.com/keep.m3u8',kind:'stream'}]));
        localStorage.setItem('overpitted.live.sources.b', JSON.stringify([{name:'之前的链接',url:'https://example.com/old-data',kind:'web'}]));
      `);
      await win.loadURL("ovp://app/?page=live");
      await wait("document.querySelectorAll('.source-select').length === 2");
      await wait("!document.querySelector('.main[inert]')");
      assert.deepEqual(await js("[...document.querySelectorAll('.source-select')].map(s => s.title)"), ["https://www.qie.tv/10193696", "https://live.bilibili.com/23954427"]);
      assert.equal(await js("[...document.querySelectorAll('.source-select')].every(s => s.selectedOptions[0].textContent.includes('胡闹P房（默认）'))"), true);
      assert.equal(await js("[...document.querySelectorAll('.source-select')].some(s => s.textContent.includes('之前的链接'))"), false);
      assert.equal(await js("document.querySelector('.source-select').textContent.includes('保留的链接')"), true);
      checks.push("auto-migrated links removed; selected legacy links reset to defaults; named custom link preserved");
      await choose(0, "delete");
      await wait("!!document.querySelector('dialog[open] .delete-source')");
      await shot("delete-link");
      assert.equal(await js("document.querySelectorAll('dialog[open] .delete-source').length"), 1);
      await js("document.querySelector('dialog[open] .delete-source').click()");
      await wait("document.querySelector('dialog[open]').textContent.includes('没有可删除')");
      assert.equal(await js("document.querySelector('.source-select').title"), "https://www.qie.tv/10193696");
      await js("document.querySelector('dialog[open] .dialog-actions button').click()");
      checks.push("delete list excludes default; deleting inactive custom link keeps current source");
      await shot("defaults");
      await choose(0, "add");
      await wait("!!document.querySelector('dialog[open]')");
      assert.match(await js("document.querySelector('dialog[open]').textContent"), /B站.*央视频.*m3u8/);
      await fill('dialog[open] input[aria-label="来源链接"]', "javascript:alert(1)");
      await js("document.querySelector('dialog[open] form').requestSubmit()");
      await wait("!!document.querySelector('dialog[open] [role=alert]')");
      await fill('dialog[open] input[aria-label="来源链接"]', "https://example.com/old.m3u8");
      await fill('dialog[open] input[maxlength]', "测试主画面");
      await js("document.querySelector('dialog[open] form').requestSubmit()");
      await wait("!document.querySelector('dialog[open]') && document.querySelector('.source-select').title === 'https://example.com/old.m3u8'");
      checks.push("custom stream saved; cleared legacy URL can be manually re-added; non-http URL rejected");
      // 切换来源后，旧解析结果不能把网页重新变回视频。
      await js(`window.originalFetch = window.fetch; window.fetch = (input, ...args) => String(input).startsWith('/f1/resolve') ? new Promise(resolve => { window.completeOldResolve = () => resolve(new Response(JSON.stringify({url:'https://example.com/stale.m3u8'}))); }) : window.originalFetch(input, ...args); document.querySelectorAll('.pane-head')[1].querySelector('button').click()`);
      await wait("typeof window.completeOldResolve === 'function'");
      await choose(1, "add");
      await wait("!!document.querySelector('dialog[open]')");
      await js("[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.includes('F1 COSMOS')).click()");
      assert.equal(await js("document.querySelector('dialog[open] select').value"), "web");
      await shot("add-data-web");
      await js("document.querySelector('dialog[open] form').requestSubmit()");
      await wait("document.querySelectorAll('.source-select')[1].title === 'https://f1cosmos.com/zh/dashboard/live'");
      await js("window.completeOldResolve(); window.fetch = window.originalFetch; void 0");
      await new Promise(r => setTimeout(r, 400));
      assert.equal(await js("document.querySelectorAll('.pane')[1].querySelector('.veil small').textContent"), "点击打开，在这里查看实时数据");
      assert.equal(await js("document.querySelectorAll('.pane')[1].querySelector('.delay-range') === null"), true);
      checks.push("data web preset saved; video controls hidden; old resolution ignored after switch");
      await win.loadURL("ovp://app/?page=live");
      await wait("document.querySelectorAll('.source-select').length === 2");
      assert.deepEqual(await js("[...document.querySelectorAll('.source-select')].map(s => s.title)"), ["https://example.com/old.m3u8", "https://f1cosmos.com/zh/dashboard/live"]);
      assert.equal(await js("document.querySelectorAll('.pane')[1].querySelector('.delay-range') === null"), true);
      checks.push("selections, custom sources and web mode survive reload");
      await js("document.querySelectorAll('.pane-head')[1].querySelector('button').click()");
      await wait("document.querySelector('iframe')?.src === 'https://f1cosmos.com/zh/dashboard/live'");
      let webContent = "";
      for (let n = 0; n < 150; n++) {
        const frame = win.webContents.mainFrame.frames.find(f => f.url.startsWith("https://f1cosmos.com/"));
        if (frame) webContent = await frame.executeJavaScript("document.body?.innerText || ''").catch(() => "");
        if (/实时计时|Track Clear|Race Control/.test(webContent)) break;
        await new Promise(r => setTimeout(r, 200));
      }
      assert.match(webContent, /实时计时|Track Clear|Race Control/);
      checks.push("real F1 COSMOS page loads inside packaged data pane");
      await shot("data-web");
      await js("document.querySelector('.stage').requestFullscreen()");
      await wait("!!document.fullscreenElement");
      assert.equal(await js("[...document.querySelectorAll('.pane-head,.pane-foot')].every(el => getComputedStyle(el).display === 'none')"), true);
      assert.equal(await js("document.querySelector('iframe').getBoundingClientRect().height > 100"), true);
      await js("document.exitFullscreen()");
      await choose(1, "0");
      await wait("document.querySelector('iframe') === null && !!document.querySelectorAll('.pane')[1].querySelector('.delay-range')");
      checks.push("fullscreen supports web content; switching back removes iframe and restores video controls");
      win.setSize(1024, 700);
      await new Promise(r => setTimeout(r, 400));
      assert.equal(await js("[...document.querySelectorAll('.pane-head')].every(el => el.scrollWidth <= el.clientWidth)"), true);
      await shot("compact");
      checks.push("source controls fit 1024px window");
      await choose(0, "delete");
      await js("document.querySelector('dialog[open] .delete-source').click()");
      await wait("document.querySelector('.source-select').title === 'https://www.qie.tv/10193696'");
      await js("document.querySelector('dialog[open] .dialog-actions button').click()");
      await choose(1, "1");
      await choose(1, "delete");
      await js("document.querySelector('dialog[open] .delete-source').click()");
      await wait("document.querySelectorAll('.source-select')[1].title === 'https://live.bilibili.com/23954427' && !!document.querySelectorAll('.pane')[1].querySelector('.delay-range')");
      await js("document.querySelector('dialog[open] .dialog-actions button').click()");
      await win.loadURL("ovp://app/?page=live");
      await wait("document.querySelectorAll('.source-select').length === 2");
      assert.deepEqual(await js("[...document.querySelectorAll('.source-select')].map(s => s.title)"), ["https://www.qie.tv/10193696", "https://live.bilibili.com/23954427"]);
      assert.equal(await js("[...document.querySelectorAll('.source-select')].every(s => s.options.length === 2)"), true);
      assert.equal(await js("['a','b'].every(s => JSON.parse(localStorage.getItem('overpitted.live.sources.'+s)).length === 0)"), true);
      checks.push("deleting active stream/web returns to defaults; deleted links stay removed after reload");
      finish(0);
    } catch (error) {
      await shot("failure").catch(() => {});
      finish(1, String(error.stack || error));
    }
  });
});
require("../release/OverPitted/resources/app/main.cjs");
