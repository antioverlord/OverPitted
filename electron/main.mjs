/**
 * Electron 主进程：起一个本地 HTTP 服务托管 dist，并挂上 /f1/* 接口（和 dev 时同一套），
 * 窗口直接加载 http://127.0.0.1:<port>/ —— 这样页面里的相对路径、直播代理都不用在打包后改。
 */
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";

import { fileURLToPath } from "node:url";
import { checkF1, fetchCircuit, fetchF1, fetchSeason, probeSite } from "../plugins/f1-fetch.mjs";
import { proxyStream } from "../plugins/f1-stream.mjs";
import { fetchPrediction } from "../plugins/f1-predict.mjs";
import { handleNewsRequest } from "../plugins/f1-news.mjs";
import { handleLiveRequest } from "../plugins/live-api.mjs";
import { createFileLogger, installDesktopLogging } from "./logging.mjs";
import { installLiveTiming } from "./live-timing.mjs";
import { installMiniPlayer } from "./mini-player.mjs";
import { installRoomViews } from './live-rooms.mjs';
import { installPlatformChat } from './platform-chat.mjs';

// 打包产物是 CJS，electron 用原生 require 取（ESM 的具名导入在 Electron 里拿不到）。
const electron = require("electron");
const { app, BrowserWindow, shell, ipcMain, protocol } = electron;
app.setAppUserModelId("top.overpitted.desktop");

// 主进程及依赖的 console 都写入文件，避免启动终端退出后写入关闭管道而弹 EPIPE。
const writeLog = createFileLogger({ getLogPath: () => join(app.getPath("logs"), "overpitted.log") });
installDesktopLogging({ log: writeLog });

// 用固定 origin 的自定义协议加载页面：随便换端口会让 localStorage（用户名、主题、预测、币）
// 每次都落到新 origin 上，等于没保存。ovp://app 永远同一个源。
protocol.registerSchemesAsPrivileged([
  { scheme: "ovp", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let httpPort = 0;

const here = (() => {
  try {
    return fileURLToPath(new URL(".", import.meta.url));
  } catch {
    return `${__dirname}/`;
  }
})();

// 打包后 dist 就在 app 目录里；源码直跑时在项目根。
const DIST = existsSync(join(here, "dist", "index.html")) ? join(here, "dist") : join(here, "..", "dist");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wav": "audio/wav",
};

let cache = { at: 0, data: null };
let running = null;
let runningForce = false;

async function grab(force = false) {
  if (!force) return fetchF1({localOnly:true});
  if (running) {
    if (!force || runningForce) return running;
    await running.catch(() => {});
  }
  runningForce = force;
  running = fetchF1({ force, log: (m) => writeLog(`[f1] ${m}`) })
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

const sendJson = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", MIME[".json"]);
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};

function serveStatic(res, pathname) {
  const rel = normalize(pathname === "/" ? "/index.html" : pathname).replace(/^([/\\])+/, "");
  const file = join(DIST, rel);
  if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) return false;
  const ext = file.slice(file.lastIndexOf(".")).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME[ext] ?? "application/octet-stream");
  res.setHeader("Cache-Control", ext === ".html" || pathname === "/client-config.json" ? "no-store" : "public, max-age=31536000, immutable");
  createReadStream(file).pipe(res);
  return true;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  try {
    if (await handleNewsRequest(req, res)) return;
    if (await handleLiveRequest(req, res)) return;
    if (path === "/f1/predict") {
      sendJson(res, 200, await fetchPrediction(url.searchParams.get("gameday")));
      return;
    }
    if (path === "/f1/status") {
      const probe = await probeSite();
      sendJson(res, 200, { ...probe, snapshotAt: cache.data?.syncedAt ?? null, source: "desktop" });
      return;
    }
    if (path === "/f1/data") {
      sendJson(res, 200, await grab(false));
      return;
    }
    if (path === "/f1/sync" && req.method === "POST") {
      sendJson(res, 200, await grab(true));
      return;
    }
    if (path === '/f1/check' && req.method === 'POST') {
      const checked = await checkF1({log:message=>writeLog(`[f1] ${message}`)});
      cache = {at:Date.now(),data:checked.data};
      sendJson(res,200,checked);
      return;
    }
    if (path === "/f1/hls") {
      const target = url.searchParams.get("url");
      if (!target) sendJson(res, 400, { error: "missing url" });
      else await proxyStream(req, res, target, url.searchParams.get("ref"));
      return;
    }
    if (path === "/f1/season") {
      sendJson(res, 200, await fetchSeason(Number(url.searchParams.get("year") ?? 2026), {force:url.searchParams.get('force') === '1'}));
      return;
    }
    if (path === "/f1/circuit") {
      sendJson(res, 200, await fetchCircuit(Number(url.searchParams.get("year") ?? 2026), url.searchParams.get("slug") ?? ""));
      return;
    }
    if (path === "/f1/demo") {
      let room = "";
      try {
        const res2 = await fetch(
          "https://api.live.bilibili.com/room/v1/Area/getRoomList?parent_area_id=1&page=1&page_size=1",
          { headers: { "User-Agent": UA, Referer: "https://live.bilibili.com/" } },
        );
        const body = await res2.json();
        room = String(body?.data?.[0]?.roomid ?? "");
      } catch {
        /* ignore */
      }
      sendJson(res, 200, { a: room || "6", b: "https://tv.cctv.com/live/cctv5/" });
      return;
    }
    if (!serveStatic(res, path)) {
      res.statusCode = 404;
      res.end("not found");
    }
  } catch (e) {
    sendJson(res, 502, { error: String(e?.message ?? e) });
  }
});

/** 只允许一个实例：第二次启动时把已有窗口提到前台。 */
let mainWin = null;
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWin) return;
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
  });
}

async function start() {
  // 抓取缓存放到用户目录，exe 目录通常不可写。
  process.env.OVP_CACHE_DIR = join(app.getPath("userData"), "cache");
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  httpPort = port;

  // ovp://app/** → 内部 http server，页面里的相对路径与 /f1/* 都不受影响。
  protocol.handle("ovp", async (request) => {
    const u = new URL(request.url);
    const target = `http://127.0.0.1:${httpPort}${u.pathname}${u.search}`;
    try {
      const init = { method: request.method, headers: request.headers, signal: request.signal };
      if (request.method !== "GET" && request.method !== "HEAD") {
        init.body = request.body;
        init.duplex = "half";
      }
      const upstream = await fetch(target, init);
      return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e?.message ?? e) }), {
        status: 502,
        headers: { "content-type": "application/json" },
      });
    }
  });

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    backgroundColor: "#0B0A0B",
    title: "OverPitted",
    icon: join(DIST, "branding", "overpitted-icon.png"),
    show: false,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  installLiveTiming(win, electron, writeLog);
  installMiniPlayer(win, electron);
  installRoomViews(win, electron);
  installPlatformChat(win, electron);
  win.once("ready-to-show", () => win.show());
  // 启动动画从真实显示窗口后开始，不能在隐藏加载阶段耗完停留时间。
  ipcMain.handle("win:when-visible", () => {
    if (win.isVisible()) return;
    return new Promise((resolve) => win.once("show", () => resolve()));
  });
  mainWin = win;
  win.on("closed", () => {
    mainWin = null;
  });
  // 外链用系统浏览器打开，别把面板顶掉。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // 窗口键：最小化 / 全屏（最大化）/ 关闭，由渲染进程的顶栏按钮发过来。
  ipcMain.on("win:minimize", () => win.minimize());
  ipcMain.on("win:toggle-max", () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.handle("win:is-maximized", () => win.isMaximized());
  const notifyMaximized = () => win.webContents.send("win:maximized", win.isMaximized());
  win.on("maximize", notifyMaximized);
  win.on("unmaximize", notifyMaximized);
  ipcMain.on("win:close", () => win.close());

  await win.loadURL("ovp://app/");
}

app.whenReady().then(start).catch((e) => {
  writeLog(e?.stack ?? e);
  app.quit();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => server.close());
