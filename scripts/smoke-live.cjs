// 用隔离的用户目录运行 release 中的实际主进程与前端，检查 ovp:// 播放链路。
// PowerShell: $env:ELECTRON_RUN_AS_NODE=$null; node_modules/electron/dist/electron.exe scripts/smoke-live.cjs https://www.qie.tv/<房间号>
const { app } = require("electron");
const { appendFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const room = process.argv[2];
if (!room || !/^https?:\/\//.test(room)) throw new Error("请传入正在直播的房间 URL");
const output = resolve(".cache/live-smoke");
mkdirSync(output, { recursive: true });
function log(...values) { appendFileSync(resolve(output, "run.log"), values.map((v) => typeof v === "string" ? v : JSON.stringify(v)).join(" ") + "\n"); }
app.setPath("userData", resolve(output, "profile"));
let proxyRequests = 0;
const watchdog = setTimeout(() => finish(1, { error: "直播验证超时" }), 65000);
function finish(code, result) {
  clearTimeout(watchdog);
  const report = { room, proxyRequests, ...result };
  writeFileSync(resolve(output, "result.json"), JSON.stringify(report, null, 2));
  log(report);
  app.exit(code);
}
app.on("browser-window-created", (_event, win) => {
  win.show = () => win.showInactive();
  win.webContents.setAudioMuted(true); // 测试静音输出，但仍检查播放器默认开启声音。
  win.webContents.on("console-message", (event) => {
    if (["warning", "error"].includes(event.level)) log("renderer:", event.message);
  });
  const originalFetch = global.fetch;
  global.fetch = function (input, init) {
    if (String(input).includes("/f1/hls?")) proxyRequests++;
    return originalFetch(input, init);
  };
  let started = false;
  win.webContents.on("did-finish-load", async () => {
    if (started) return;
    started = true;
    try {
      await win.loadURL(`ovp://app/?page=live&a=${encodeURIComponent(room)}&play=1`);
      let firstTime;
      for (let n = 0; n < 55; n++) {
        await new Promise((r) => setTimeout(r, 1000));
        const state = await win.webContents.executeJavaScript(`(() => {
          const v = document.querySelector('video');
          return { protocol: location.protocol, time: v?.currentTime, width: v?.videoWidth,
            height: v?.videoHeight, ready: v?.readyState, paused: v?.paused,
            frames: v?.getVideoPlaybackQuality().totalVideoFrames, muted: v?.muted, volume: v?.volume, controls: v?.controls,
            note: document.querySelector('.pane')?.querySelector('.veil')?.textContent?.trim() || '' };
        })()`);
        if (state.width > 0 && state.frames > 0 && !state.paused) {
          firstTime ??= state.time;
          if (state.time - firstTime >= 5 && proxyRequests > 0) {
            if (state.muted || state.volume !== 1 || state.controls) throw Error("播放器音量或原生控制条状态错误");
            writeFileSync(resolve(output, "playback.png"), (await win.webContents.capturePage()).toPNG());
            await win.webContents.executeJavaScript("document.querySelector('.stage').requestFullscreen()", true);
            await new Promise((r) => setTimeout(r, 700));
            writeFileSync(resolve(output, "fullscreen.png"), (await win.webContents.capturePage()).toPNG());
            await win.webContents.executeJavaScript("document.exitFullscreen()");
            finish(0, { passed: true, ...state });
            return;
          }
        }
        if (n % 10 === 0) log("state:", state);
      }
      finish(1, { error: "没有检测到持续解码播放" });
    } catch (e) { finish(1, { error: String(e.stack || e) }); }
  });
});
require("../release/OverPitted/resources/app/main.cjs");
