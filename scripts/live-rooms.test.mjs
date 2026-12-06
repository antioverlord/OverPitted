import test from "node:test";
import assert from "node:assert/strict";
import { identifyLiveRoom, parseBiliPlayInfo, parseQieRoom, parseQiePage, parseQieStreams, getLiveRoom, biliPlayUrl } from "../plugins/live-rooms.mjs";
import { resolveStream, refererFor } from "../plugins/f1-resolve.mjs";
import { sniffStream } from "../plugins/f1-sniff.mjs";

const reply = body => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) });
const biliPlay = (qn = 400, roomId = 9001) => ({ code: 0, data: { room_id: roomId, live_status: 1, playurl_info: { playurl: {
  g_qn_desc: [{ qn: 10000, desc: "原画" }, { qn: 400, desc: "蓝光" }, { qn: 150, desc: "高清" }],
  stream: [{ format: [{ format_name: "flv", codec: [{ codec_name: "avc", current_qn: qn, accept_qn: [400, 150], base_url: `/live-${qn}.flv`, url_info: [{ host: "https://cdn.example.test", extra: "?signed=fixture" }] }] }, { format_name: "ts", codec: [{ codec_name: "avc", current_qn: qn, accept_qn: [400, 150], base_url: `/live-${qn}.m3u8`, url_info: [{ host: "https://cdn.example.test", extra: "?signed=fixture" }] }] }] }],
} } } });

test("room identification canonicalizes known hosts and rejects lookalike URLs", () => {
  assert.deepEqual(identifyLiveRoom(" https://live.bilibili.com/h5/123?from=foo "), { platform: "bilibili", roomId: "123", url: "https://live.bilibili.com/123" });
  assert.equal(identifyLiveRoom("https://live.qq.com/10193696").url, "https://www.qie.tv/10193696");
  assert.equal(identifyLiveRoom("https://m.qie.tv/10193696").platform, "qie");
  assert.equal(identifyLiveRoom("123").platform, "bilibili");
  for (const url of ["https://live.bilibili.com.evil.test/123", "https://evil.test/?url=https://www.qie.tv/123", "https://www.qie.tv@evil.test/123", "https://user:password@www.qie.tv/123", "file:///www.qie.tv/123"]) assert.equal(identifyLiveRoom(url).platform, "other");
  assert.equal(identifyLiveRoom("https://cdn.example.test/live.m3u8?token=test").platform, "direct");
});

test("Bilibili advertises only API-accepted qualities and retains signed stream URLs", () => {
  const parsed = parseBiliPlayInfo(biliPlay());
  assert.equal(parsed.live, "live");
  assert.equal(parsed.qualities.find(q => q.id === "10000").available, false);
  assert.equal(parsed.qualities.find(q => q.id === "400").available, true);
  assert.equal(parsed.streams[0].url, "https://cdn.example.test/live-400.m3u8?signed=fixture");
  assert.equal(new URL(biliPlayUrl("123", "150")).searchParams.get("qn"), "150");
  assert.equal(parseBiliPlayInfo({ code: -352 }).live, "unknown");
  assert.equal(parseBiliPlayInfo({ code: 0, data: { live_status: 2 } }).live, "offline");
});

test("Qie room/API and page parsers distinguish explicit offline from missing status", () => {
  const info = { room_info: { room_id: "10193696", room_name: "F1", nickname: "主播", show_status: "0" } };
  assert.deepEqual(parseQieRoom(info), { roomId: "10193696", title: "F1", anchor: "主播", live: "offline" });
  assert.equal(parseQieRoom({ room_info: { room_id: "7" } }).live, "unknown");
  assert.equal(parseQieRoom({ error: 403 }), null);
  assert.deepEqual(parseQiePage(`<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({ props: { initialState: { roomInfo: { roomInfo: info } } } })}</script>`), parseQieRoom(info));
});

test("Qie quality names use actual bitrate URLs without inventing signed variants", () => {
  const parsed = parseQieStreams({ error: 0, data: { rtmp_url: "https://cdn.example.test/live", rtmp_live: "abc.flv?token=original", rtmp_multi_bitrate: { middle: "abc_550.flv?token=550", middle2: "abc_900.flv?token=900" } } });
  assert.deepEqual(parsed.qualities.map(q => q.id), ["auto", "source", "middle2", "middle"]);
  assert.equal(parsed.qualities[2].label, "900 kbps");
  assert.equal(parsed.streams[2].url, "https://cdn.example.test/live/abc_550.flv?token=550");
  assert.equal(parseQieStreams({ error: -1 }).streams.length, 0);
});

test("room status cache lasts 30 seconds, fresh bypasses, callers cannot mutate cache", async t => {
  let clock = 1_000_000;
  t.mock.method(Date, "now", () => clock);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return reply({ room_info: { room_id: "900001", show_status: "1", room_name: "直播" } }); });
  const first = await getLiveRoom("https://www.qie.tv/900001", { fresh: true });
  first.live = "offline";
  assert.equal((await getLiveRoom("https://www.qie.tv/900001")).live, "live");
  assert.equal(calls, 1);
  clock += 30_001;
  await getLiveRoom("https://www.qie.tv/900001");
  assert.equal(calls, 2);
  await getLiveRoom("https://www.qie.tv/900001", { fresh: true });
  assert.equal(calls, 3);
});

test("network failures and malformed data stay unknown, including after a cached live result", async t => {
  let fail = false;
  t.mock.method(globalThis, "fetch", async () => {
    if (fail) throw new Error("network unavailable");
    return reply({ room_info: { room_id: "900002", show_status: 1 } });
  });
  assert.equal((await getLiveRoom("https://www.qie.tv/900002", { fresh: true })).live, "live");
  fail = true;
  const unknown = await getLiveRoom("https://www.qie.tv/900002", { fresh: true });
  assert.equal(unknown.live, "unknown");
  assert.ok(unknown.note);
  assert.equal((await getLiveRoom("999003", { fresh: true })).live, "unknown");
});

test("cancellation aborts in-flight status requests and never launches a sniff for pre-aborted requests", async t => {
  const controller = new AbortController();
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => new Promise((resolve, reject) => {
    requests++;
    options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
  }));
  const pending = getLiveRoom("https://www.qie.tv/900004", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(resolveStream("https://www.qie.tv/900004", { signal: controller.signal }), { name: "AbortError" });
  await assert.rejects(sniffStream("https://www.qie.tv/900004", { signal: controller.signal }), { name: "AbortError" });
  assert.equal(requests, 1);
});

test("resolver requests the chosen quality, separates quality caches, and rejects platform downgrades", async t => {
  const qualityRequests = [];
  let downgrade = false;
  t.mock.method(globalThis, "fetch", async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith("get_info")) return reply({ code: 0, data: { room_id: 900005, live_status: 1, title: "直播" } });
    if (url.pathname.endsWith("get_anchor_in_room")) return reply({ code: 0, data: { info: { uname: "主播" } } });
    const qn = url.searchParams.get("qn");
    qualityRequests.push(qn);
    return reply(biliPlay(downgrade ? 150 : Number(qn), 900005));
  });
  const hd = await resolveStream("900005", { quality: "150", fresh: true });
  const blue = await resolveStream("900005", { quality: "400" });
  assert.equal(hd.currentQuality, "150");
  assert.equal(blue.currentQuality, "400");
  assert.notEqual(hd.url, blue.url);
  const before = qualityRequests.length;
  assert.equal((await resolveStream("900005", { quality: "150" })).url, hd.url);
  assert.equal(qualityRequests.length, before);
  downgrade = true;
  const unavailable = await resolveStream("900005", { quality: "400", fresh: true });
  assert.ok(unavailable.error);
  assert.equal(unavailable.url, undefined);
  assert.ok(qualityRequests.includes("400"));
});

test("FLV-only Bilibili rooms are playable and offline rooms return immediately", async t => {
  t.mock.method(globalThis, "fetch", async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith("get_info")) return reply({ code: 0, data: { room_id: 900006, live_status: 1 } });
    if (url.pathname.endsWith("get_anchor_in_room")) return reply({ code: 0, data: { info: {} } });
    const body = biliPlay(400, 900006);
    body.data.playurl_info.playurl.stream[0].format.splice(1);
    return reply(body);
  });
  const result = await resolveStream("900006", { quality: "400", fresh: true });
  assert.match(result.url, /\.flv\?/);
  t.mock.method(globalThis, "fetch", async () => reply({ room_info: { room_id: "900007", show_status: "0" } }));
  const offline = await resolveStream("https://www.qie.tv/900007", { fresh: true });
  assert.equal(offline.room.live, "offline");
  assert.match(offline.error, /尚未开播/);
});

test("invalid media schemes are rejected and CDN referers use domain boundaries", async () => {
  assert.ok((await resolveStream("file:///tmp/test.m3u8")).error);
  assert.ok((await resolveStream("https://cdn.test/live.m3u8", { quality: "400" })).error);
  assert.equal(refererFor("https://live-cdn.bilivideo.com/a.flv"), "https://live.bilibili.com/");
  assert.equal(refererFor("https://bilibili.com.evil.test/a.flv"), "https://bilibili.com.evil.test/");
});
