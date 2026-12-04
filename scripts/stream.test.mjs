import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { proxyStream } from "../plugins/f1-stream.mjs";

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

async function proxy(t) {
  return listen(t, (req, res) => {
    const q = new URL(req.url, "http://localhost").searchParams;
    void proxyStream(req, res, q.get("url"), q.get("ref"));
  });
}

test("HLS variants, segments and keys keep the room Referer", async (t) => {
  const ref = "https://www.qie.tv/12345?from=test&mode=live";
  const upstream = await listen(t, (req, res) => {
    assert.equal(req.headers.referer, ref);
    if (req.url === "/master.m3u8") {
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvariant/list.m3u8\n');
    } else if (req.url === "/variant/list.m3u8") {
      res.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../key"\n#EXTINF:2,\nsegment.ts\n');
    } else res.end("media");
  });
  const local = await proxy(t);
  const master = await (await fetch(`${local}/f1/hls?url=${encodeURIComponent(upstream + "/master.m3u8")}&ref=${encodeURIComponent(ref)}`)).text();
  const variant = master.split("\n").find((l) => l.startsWith("/f1/"));
  const playlist = await (await fetch(local + variant)).text();
  const key = /URI="([^"]+)"/.exec(playlist)[1];
  const segment = playlist.split("\n").find((l) => l.startsWith("/f1/"));
  for (const path of [key, segment]) assert.equal(await (await fetch(local + path)).text(), "media");
});

test("403 playlist responses preserve status and error body", async (t) => {
  const upstream = await listen(t, (_req, res) => { res.writeHead(403, { "Content-Type": "text/html" }); res.end("<html>denied</html>"); });
  const local = await proxy(t);
  const response = await fetch(`${local}/f1/hls?url=${encodeURIComponent(upstream + "/live.m3u8")}`);
  assert.equal(response.status, 403);
  assert.equal(await response.text(), "<html>denied</html>");
});

test("FLV streams incrementally and disconnect cancels upstream", { timeout: 5000 }, async (t) => {
  let closed;
  const disconnected = new Promise((resolve) => { closed = resolve; });
  const upstream = await listen(t, (_req, res) => {
    res.setHeader("Content-Type", "video/x-flv");
    res.write("FLV");
    const timer = setInterval(() => res.write("more"), 50);
    res.once("close", () => { clearInterval(timer); closed(); });
  });
  const local = await proxy(t);
  const response = await fetch(`${local}/f1/hls?url=${encodeURIComponent(upstream + "/live.flv")}`);
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /^FLV/);
  assert.ok((await reader.read()).value.length > 0);
  await reader.cancel();
  await disconnected;
});

test("upstream socket failure ends the response without crashing", { timeout: 5000 }, async (t) => {
  const upstream = await listen(t, (_req, res) => {
    res.setHeader("Content-Type", "video/x-flv");
    res.write("FLV");
    setTimeout(() => res.destroy(), 60);
  });
  const local = await proxy(t);
  const response = await fetch(`${local}/f1/hls?url=${encodeURIComponent(upstream + "/live.flv")}`);
  await assert.rejects(response.arrayBuffer());
});
