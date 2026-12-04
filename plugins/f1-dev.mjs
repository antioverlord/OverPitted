/**
 * dev / preview 用的本地接口：
 *   GET  /f1/status → 探测 formula1.com 是否可达（服务端请求，绕开 CORS）
 *   GET  /f1/data   → 实时抓取的数据（10 分钟内复用）
 *   POST /f1/sync   → 强制重新抓取
 * 生产构建没有 Node 侧服务，前端读 src/data/f1.json 快照，状态靠直连探测。
 */
import { fetchCircuit, fetchF1, fetchSeason, probeSite } from "./f1-fetch.mjs";
import { resolveStream } from "./f1-resolve.mjs";
import { proxyStream } from "./f1-stream.mjs";
import { fetchPrediction } from "./f1-predict.mjs";
import { handleNewsRequest } from "./f1-news.mjs";

const TTL = 10 * 60 * 1000;
let cache = { at: 0, data: null };
let running = null;

async function grab(force = false) {
  if (!force && cache.data && Date.now() - cache.at < TTL) return cache.data;
  if (running) return running;
  running = fetchF1({ log: (m) => console.log(`[f1] ${m}`) })
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(text);
};

export function f1Dev() {
  const handler = async (req, res, next) => {
    const url = (req.url ?? "").split("?")[0];
    if (!url.startsWith("/f1/")) return next();
    try {
      if (await handleNewsRequest(req, res)) return;
      if (url === "/f1/predict") {
        const q = new URL(req.url, "http://localhost").searchParams;
        json(res, 200, await fetchPrediction(q.get("gameday")));
        return;
      }
      if (url === "/f1/status") {
        const probe = await probeSite();
        json(res, 200, { ...probe, snapshotAt: cache.data?.syncedAt ?? null, source: "server" });
        return;
      }
      if (url === "/f1/data") {
        json(res, 200, await grab(false));
        return;
      }
      if (url === "/f1/sync" && req.method === "POST") {
        json(res, 200, await grab(true));
        return;
      }
      if (url === "/f1/hls") {
        const q = new URL(req.url, "http://localhost").searchParams;
        if (!q.get("url")) json(res, 400, { error: "missing url" });
        else await proxyStream(req, res, q.get("url"), q.get("ref"));
        return;
      }
      if (url === "/f1/resolve") {
        const q = new URL(req.url, "http://localhost").searchParams;
        const out = await resolveStream(q.get("url"), { fresh: q.get("fresh") === "1" });
        json(res, out.url ? 200 : 422, out);
        return;
      }
      if (url === "/f1/season") {
        const q = new URL(req.url, "http://localhost").searchParams;
        json(res, 200, await fetchSeason(Number(q.get("year") ?? 2026), { log: (m) => console.log(`[f1] ${m}`) }));
        return;
      }
      if (url === "/f1/circuit") {
        const q = new URL(req.url, "http://localhost").searchParams;
        json(res, 200, await fetchCircuit(Number(q.get("year") ?? 2026), q.get("slug") ?? ""));
        return;
      }
      if (url === "/f1/demo") {
        // 示例源：挑一个正在直播的 B 站房间 + 央视 CCTV5 直播页
        let room = "";
        try {
          const res2 = await fetch(
            "https://api.live.bilibili.com/room/v1/Area/getRoomList?parent_area_id=1&page=1&page_size=1",
            { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://live.bilibili.com/" } },
          );
          const body = await res2.json();
          room = String(body?.data?.[0]?.roomid ?? "");
        } catch {
          /* ignore */
        }
        json(res, 200, { a: room || "6", b: "https://tv.cctv.com/live/cctv5/" });
        return;
      }
      json(res, 404, { error: "not found" });
    } catch (e) {
      json(res, 502, { error: String(e?.message ?? e) });
    }
  };
  return {
    name: "f1-dev",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
