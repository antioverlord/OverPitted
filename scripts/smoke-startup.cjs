// 检查实际打包程序：即使窗口延迟显示，品牌仍完整停留，之后进入新闻。
const { app } = require("electron");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const reduced = process.argv.includes("--reduced-motion");
const out = resolve(".cache/startup-smoke", reduced ? "reduced" : "normal");
mkdirSync(out, { recursive: true });
app.setPath("userData", resolve(out, "profile"));
if (reduced) app.commandLine.appendSwitch("force-prefers-reduced-motion", "reduce");
const began = performance.now();
const report = { reduced, checks: [] };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => finish(1, "Startup test timed out"), 30000);
function finish(code, error) {
  clearTimeout(watchdog);
  writeFileSync(resolve(out, "result.json"), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  app.exit(code);
}
app.on("browser-window-created", (_event, win) => {
  let liveRequested = false;
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    if (/LivePage-.*\.js/.test(details.url)) liveRequested = true;
    callback({});
  });
  const js = (code) => win.webContents.executeJavaScript(code);
  const state = () => js(`(() => {
    const shutter = document.querySelector('.shutter');
    const title = shutter?.querySelector('.title b');
    const box = title?.getBoundingClientRect();
    return {
      brand: title?.textContent,
      visible: !!shutter && getComputedStyle(shutter).visibility === 'visible',
      opening: shutter?.classList.contains('opening'),
      inert: document.querySelector('.main')?.inert,
      fits: !!box && box.left >= 0 && box.right <= innerWidth,
      page: document.querySelector('h1')?.textContent
    };
  })()`);
  win.show = async () => {
    try {
      report.readyMs = Math.round(performance.now() - began);
      // 模拟系统繁忙，窗口比渲染器晚 1.8 秒显示。
      await delay(1800);
      const hidden = await state();
      assert.equal(hidden.opening, true);
      assert.equal(hidden.brand, "OverPitted");
      report.checks.push("brand remains pending while window is hidden");
      win.showInactive();
      const shownAt = performance.now();
      await delay(750);
      const visible = await state();
      assert.equal(visible.visible, true);
      assert.equal(visible.brand, "OverPitted");
      assert.equal(visible.inert, true);
      assert.equal(visible.fits, true);
      assert.equal(liveRequested, false);
      writeFileSync(resolve(out, "brand.png"), (await win.webContents.capturePage()).toPNG());
      await delay(Math.max(0, 1050 - (performance.now() - shownAt)));
      assert.equal((await state()).opening, true);
      report.checks.push("brand remains visible for over one second after window shows");
      for (let i = 0; i < 50 && (await state()).opening; i++) await delay(100);
      const entered = await state();
      assert.equal(entered.opening, false);
      assert.equal(entered.visible, false);
      assert.equal(entered.inert, false);
      assert.equal(entered.page, "新闻");
      report.enteredAfterShowMs = Math.round(performance.now() - shownAt);
      report.checks.push("news becomes interactive after brand reveal");
      await js("document.querySelector('nav button[aria-label=直播]').click()");
      for (let i = 0; i < 50; i++) {
        if (await js("document.querySelectorAll('video').length === 2 && getComputedStyle(document.querySelector('.shutter')).visibility === 'hidden'")) break;
        await delay(100);
      }
      assert.equal(await js("document.querySelectorAll('video').length"), 2);
      assert.equal(liveRequested, true);
      report.checks.push("live player chunk loads successfully on navigation");
      finish(0);
    } catch (e) {
      finish(1, String(e.stack || e));
    }
  };
});
require("../release/OverPitted/resources/app/main.cjs");
