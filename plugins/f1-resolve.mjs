/** Resolve public room pages to actual playable media, retaining platform quality IDs. */
import { sniffStream } from "./f1-sniff.mjs";
import { parseHuyaRoom, huyaStreams, resolveDouyu, fetchKickJson } from './live-other-rooms.mjs';
import { identifyLiveRoom, getLiveRoom, fetchLiveJson, fetchLiveText, biliPlayUrl, parseBiliPlayInfo, parseQieStreams, rememberRoomQualities } from "./live-rooms.mjs";

const CACHE = new Map();
const CACHE_TTL = 4 * 60 * 1000;
const autoQualities = () => [{ id: "auto", label: "自动", available: true }];

/** 各家的 CDN 校验 Referer，代理转发时按域名补上。 */
export function refererFor(raw) {
  try {
    const url = new URL(raw);
    const host = url.hostname;
    const domain = name => host === name || host.endsWith(`.${name}`);
    if (domain("qiecdn.com") || domain("qie.tv")) return "https://www.qie.tv/";
    if (domain("bilivideo.com") || domain("bilivideo.cn") || domain("bilibili.com")) return "https://live.bilibili.com/";
    if (["cctv.com", "cntv.cn", "bdydns.com", "cctvpic.com"].some(domain)) return "https://tv.cctv.com/";
    if (domain("douyu.com") || domain("douyucdn.cn")) return "https://www.douyu.com/";
    if (domain("huya.com")) return "https://www.huya.com/";
    return url.origin + "/";
  } catch { return ""; }
}

async function bili(room, quality, signal) {
  let parsed;
  try {
    parsed = parseBiliPlayInfo(await fetchLiveJson(biliPlayUrl(room.roomId, quality), { signal, headers: { Referer: room.url } }));
    const matching = quality === "auto" ? parsed.streams[0] : parsed.streams.find(stream => stream.quality === quality);
    if (matching) return { url: matching.url, qualities: parsed.qualities, currentQuality: matching.quality || "auto" };
    if (parsed.live === "offline") return { error: "这个直播间尚未开播" };
    if (quality !== "auto") return { error: "当前无法取得所选画质，可能需要登录或平台未开放该画质", qualities: parsed.qualities };
  } catch (error) {
    signal?.throwIfAborted();
    if (quality !== "auto") return { error: `所选画质解析失败：${error.message}` };
  }
  const found = await sniffStream(room.url, { signal });
  return { ...found, qualities: parsed?.qualities ?? autoQualities(), currentQuality: "auto" };
}

async function qie(room, quality, signal) {
  const found = await sniffStream(room.url, { signal, captureJson: /\/swf_api\/(?:web_room|own_room)\//i });
  const parsed = parseQieStreams(found.metadata);
  const selected = quality === "auto" ? parsed.streams.find(stream => stream.quality === "source") ?? parsed.streams[0] : parsed.streams.find(stream => stream.quality === quality);
  if (selected) return { url: selected.url, qualities: parsed.qualities, currentQuality: selected.quality };
  if (quality !== "auto") return { error: "未能取得所选企鹅体育画质，请刷新画质列表后重试", qualities: parsed.qualities };
  return { ...(found.url ? { url: found.url } : { error: found.error }), qualities: parsed.qualities, currentQuality: "auto" };
}

async function fromPage(url, signal) {
  try {
    const html = await fetchLiveText(url, { signal, headers: { Accept: "text/html,application/xhtml+xml", Referer: new URL(url).origin + "/" } });
    const abs = html.match(/https?:\/\/[^\s"'`\\]+\.m3u8[^\s"'`\\]*/i);
    if (abs) return { url: abs[0] };
    const rel = html.match(/["'`](\/[^"'`\s]+\.m3u8[^"'`\s]*)["'`]/i);
    if (rel) return { url: new URL(rel[1], url).href };
  } catch { signal?.throwIfAborted(); }
  return sniffStream(url, { signal });
}

export async function resolveStream(raw, { fresh = false, quality = "auto", signal } = {}) {
  signal?.throwIfAborted();
  const input = String(raw ?? "").trim();
  if (!input) return { error: "地址为空" };
  quality = String(quality || "auto");
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(quality)) return { error: "无效的画质选项" };
  const identity = identifyLiveRoom(input);
  let parsedUrl;
  try { parsedUrl = new URL(identity.url); } catch { return { error: "不是直播间房间号或有效的网页地址" }; }
  if (!["http:", "https:"].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) return { error: "请输入 HTTP 或 HTTPS 直播地址" };
  if (identity.platform === "direct") {
    if (quality !== "auto") return { error: "此直播直链由播放器自动选择画质" };
    return { url: identity.url, qualities: autoQualities(), currentQuality: "auto" };
  }

  const key = `${identity.url}|${quality}`;
  if (fresh) CACHE.delete(key);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return structuredClone(hit.result);
  let room;
  let result;
  if (["bilibili", "qie", "huya", "douyu", "kick"].includes(identity.platform)) {
    room = await getLiveRoom(identity.url, { fresh, signal });
    if (room.live === "offline") return { error: room.note || "这个直播间尚未开播", room, qualities: room.qualities };
    if (identity.platform === 'kick') {
      if (quality !== 'auto') return {error:'Kick 由播放器自动选择画质'};
      const data = await fetchKickJson(room.roomId,{signal});
      let media;
      try { media = new URL(data.playback_url); } catch { /* Missing playback URL. */ }
      result = data.livestream && media?.protocol === 'https:' && !media.username && !media.password && /\.m3u8$/i.test(media.pathname) ? {url:media.href,qualities:autoQualities(),currentQuality:'auto'} : {error:'Kick 当前未提供可用直播流'};
    } else if (identity.platform === 'douyu') result = await resolveDouyu(room,quality,{signal}).catch(error => {signal?.throwIfAborted();return {error:error.message};});
    else if (identity.platform === 'huya') {
      const page = parseHuyaRoom(await fetchLiveText(room.url,{signal}));
      const parsed = huyaStreams(page.stream,quality);
      let available;
      for (const stream of parsed.streams.slice(0,4)) {
        try {
          const manifest = await fetchLiveText(stream.url,{signal,headers:{Referer:room.url}});
          if (manifest.trimStart().startsWith('#EXTM3U')) { available=stream; break; }
        } catch { signal?.throwIfAborted(); }
      }
      result = available ? {url:available.url,qualities:parsed.qualities,currentQuality:available.quality} : {error:'虎牙当前未提供可播放的直播流，请稍后重试或选择其他画质',qualities:parsed.qualities};
    } else result = identity.platform === "bilibili" ? await bili(room, quality, signal) : await qie(room, quality, signal);
  } else {
    if (quality !== "auto") return { error: "这个网页尚不支持手动选择画质" };
    const mustSniff = ["yangshipin.cn", "yangshipin.com", "cctv.com", "cntv.cn", "olympicchannelchina.cn", "olympicchannelchina.com"].some(domain => parsedUrl.hostname === domain || parsedUrl.hostname.endsWith(`.${domain}`));
    result = mustSniff ? await sniffStream(identity.url, { signal }) : await fromPage(identity.url, signal);
  }
  signal?.throwIfAborted();
  if (result?.qualities?.length > 1) {
    rememberRoomQualities(identity.url, result.qualities);
    if (room) room = { ...room, qualities: result.qualities };
  }
  const withRoom = { ...result, ...(room ? { room } : {}) };
  if (result?.url) {
    const withRef = { ...withRoom, referer: identity.url };
    if (CACHE.size >= 100) CACHE.delete(CACHE.keys().next().value);
    CACHE.set(key, { at: Date.now(), result: structuredClone(withRef) });
    return withRef;
  }
  return withRoom;
}
