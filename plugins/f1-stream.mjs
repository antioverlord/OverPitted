import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { refererFor } from "./f1-resolve.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function rewritePlaylist(text, base, referer) {
  const proxy = (value) => {
    const url = new URL(value, base);
    if (!/^https?:$/.test(url.protocol)) return value;
    return `/f1/hls?url=${encodeURIComponent(url.href)}&ref=${encodeURIComponent(referer)}`;
  };
  return text.split(/\r?\n/).map((line) => {
    if (!line.trim()) return line;
    if (line.trim().startsWith("#")) {
      return line.replace(/URI="([^"]+)"/g, (match, value) => {
        try { return `URI="${proxy(value)}"`; } catch { return match; }
      });
    }
    try { return proxy(line.trim()); } catch { return line; }
  }).join("\n");
}

/** 开发版和桌面版共用：持续转发 FLV，并在播放器断开时取消上游请求。 */
export async function proxyStream(req, res, target, ref) {
  const abort = new AbortController();
  const disconnect = () => abort.abort();
  res.once("close", disconnect);
  // 只限制建立连接的时间；直播响应的 body 可以一直持续。
  const timer = setTimeout(() => abort.abort(new Error("连接直播源超时")), 20000);
  try {
    const url = new URL(target);
    if (!/^https?:$/.test(url.protocol)) throw new Error("直播源必须是 HTTP/HTTPS 地址");
    const referer = ref || refererFor(target);
    const headers = { "User-Agent": UA, Referer: referer };
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(url, { headers, redirect: "follow", signal: abort.signal });
    clearTimeout(timer);
    const ct = upstream.headers.get("content-type") ?? "";
    res.statusCode = upstream.status;
    res.setHeader("Access-Control-Allow-Origin", "*");
    // 错误响应必须保留状态与正文，不能把 403 HTML 改写成 200 播放列表。
    if (upstream.ok && (/mpegurl|m3u/i.test(ct) || /\.m3u8?(\?|$)/i.test(upstream.url || target))) {
      const body = rewritePlaylist(await upstream.text(), upstream.url || target, referer);
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      res.setHeader("Cache-Control", "no-store");
      res.end(body);
      return;
    }
    for (const name of ["content-type", "content-range", "accept-ranges", "cache-control"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    // fetch 会解压响应；不复制可能已经失效的 Content-Length。
    if (!upstream.body) { res.end(); return; }
    res.flushHeaders();
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (e) {
    if (res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: String(e?.message ?? e) }));
  } finally {
    clearTimeout(timer);
    res.off("close", disconnect);
    abort.abort();
  }
}
