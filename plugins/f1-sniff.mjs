/**
 * 用本机 Edge/Chrome 的无头模式打开直播页，监听它自己发出的网络请求，截获真正的播放地址。
 * 企鹅体育（qie.tv）的地址由页面 WASM 算签名后请求、央视频要等播放器跑起来才请求，
 * 这两种都抓不到静态 HTML，只能这样截。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BROWSERS = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const env = process.env.OVERPITTED_BROWSER;
  if (env && existsSync(env)) return env;
  return BROWSERS.find((p) => existsSync(p)) ?? "";
}

async function waitJson(url, timeoutMs, signal) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    signal?.throwIfAborted();
    try {
      const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1500)]) : AbortSignal.timeout(1500) });
      if (res.ok) return res.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(250);
  }
  return null;
}

/**
 * 打开页面并截获匹配的流地址。
 * @returns {{url?: string, error?: string}}
 */
export async function sniffStream(pageUrl, { timeoutMs = 25000, want = /\.(m3u8|flv)(\?|$)/i, signal, captureJson } = {}) {
  signal?.throwIfAborted();
  const browser = findBrowser();
  if (!browser) return { error: "没有找到 Edge/Chrome，无法解析这个页面" };

  const port = 9300 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), "ovp-sniff-"));
  const child = spawn(
    browser,
    [
      "--headless=new",
      "--disable-gpu",
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      // 默认 UA 带 HeadlessChrome，企鹅这类站点会直接 403，这里覆盖成普通 Chrome。
      `--user-agent=${UA}`,
      "--lang=zh-CN",
      "--disable-blink-features=AutomationControlled",
      "--window-size=1600,900",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  let launchError;
  child.on("error", error => { launchError = error; });

  let ws;
  try {
    const version = await waitJson(`http://127.0.0.1:${port}/json/version`, 12000, signal);
    if (launchError) throw launchError;
    if (!version) return { error: "无头浏览器没能启动（端口未就绪）" };

    const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent("about:blank")}`, {
      method: "PUT",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    signal?.throwIfAborted();
    if (!target?.webSocketDebuggerUrl) return { error: "无头浏览器没有返回调试目标" };

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); reject(new Error("调试连接超时")); }, 8000);
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(new Error("调试连接失败"));
      });
    });

    const found = [];
    const jsonRequests = new Set();
    const bodyRequests = new Set();
    let nextId = 10;
    let metadata;
    let firstFoundAt = 0;
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (bodyRequests.delete(msg.id)) {
        try {
          const body = msg.result?.base64Encoded ? Buffer.from(msg.result.body, "base64").toString("utf8") : msg.result?.body;
          if (body && body.length < 1024 * 1024) metadata = JSON.parse(body);
        } catch { /* Non-JSON or an unavailable response body. */ }
        return;
      }
      if (msg.method === "Network.responseReceived" && captureJson?.test(msg.params?.response?.url ?? "")) jsonRequests.add(msg.params.requestId);
      if (msg.method === "Network.loadingFinished" && jsonRequests.delete(msg.params?.requestId)) {
        const id = nextId++;
        bodyRequests.add(id);
        ws.send(JSON.stringify({ id, method: "Network.getResponseBody", params: { requestId: msg.params.requestId } }));
      }
      if (msg.method === "Network.requestWillBeSent") {
        const url = msg.params?.request?.url ?? "";
        if (want.test(url)) { found.push(url); firstFoundAt ||= Date.now(); }
      }
    });

    ws.send(JSON.stringify({ id: 1, method: "Network.enable", params: { maxTotalBufferSize: 1048576 } }));
    ws.send(JSON.stringify({ id: 2, method: "Page.enable" }));
    ws.send(JSON.stringify({ id: 3, method: "Page.navigate", params: { url: pageUrl } }));

    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      signal?.throwIfAborted();
      if (found.length && (!captureJson || metadata || Date.now() - firstFoundAt >= 1200)) {
        // 优先给 HLS（浏览器能直接播），没有才给 flv。
        const m3u8 = found.find((u) => /\.m3u8(\?|$)/i.test(u));
        return { url: m3u8 ?? found[0], ...(metadata ? { metadata } : {}) };
      }
      await sleep(300);
    }
    return { error: "页面里没有截获到播放地址（可能未开播，或需要登录）", ...(metadata ? { metadata } : {}) };
  } catch (e) {
    signal?.throwIfAborted();
    return { error: `截流失败：${String(e?.message ?? e)}` };
  } finally {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
