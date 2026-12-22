/** Lightweight public room information. Status checks never open a browser. */
import { platformRoom } from '../src/lib/live-platforms.js';
import { parseHuyaRoom, parseDouyuRoom, parseKickRoom, fetchKickJson } from './live-other-rooms.mjs';
export const LIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const STATUS_TTL = 30_000;
const statusCache = new Map();
const qualityCache = new Map();
const autoQuality = () => ({ id: "auto", label: "自动", available: true });
const biliLabels = { 80: "流畅", 150: "高清", 250: "超清", 400: "蓝光", 10000: "原画", 20000: "4K", 30000: "杜比" };
const text = value => String(value ?? "").trim().slice(0, 300);
const mediaPath = /\.(?:m3u8?|mp4|flv|mpd|webm)$/i;
const validId = value => /^\d{1,20}$/.test(String(value ?? ""));
const httpUrl = value => {
  try { const u = new URL(value); return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password ? u.href : ""; }
  catch { return ""; }
};

/** Match real platform hosts, never a hostname/query string containing their name. */
export function identifyLiveRoom(raw) {
  const input = String(raw ?? "").trim();
  if (validId(input)) return { platform: "bilibili", roomId: input, url: `https://live.bilibili.com/${input}` };
  const safe = httpUrl(input);
  if (!safe) return { platform: "other", roomId: "", url: input };
  const u = new URL(safe);
  const match = /^\/(?:h5\/)?(\d{1,20})\/?$/.exec(u.pathname);
  if (["live.bilibili.com", "m.live.bilibili.com"].includes(u.hostname) && match) {
    return { platform: "bilibili", roomId: match[1], url: `https://live.bilibili.com/${match[1]}` };
  }
  if (["qie.tv", "www.qie.tv", "m.qie.tv", "live.qq.com", "m.live.qq.com"].includes(u.hostname) && match) {
    return { platform: "qie", roomId: match[1], url: `https://www.qie.tv/${match[1]}` };
  }
  const platform = platformRoom(u.href);
  if (platform?.embeddedChat && ['huya','douyu','kick'].includes(platform.id) && /^\/[\w-]{1,80}\/?$/.test(u.pathname)) {
    return { platform:platform.id,roomId:u.pathname.split('/')[1],url:platform.url };
  }
  return { platform: mediaPath.test(u.pathname) ? "direct" : "other", roomId: "", url: u.href };
}

async function fetchLive(url, { signal, headers, type = "json" } = {}) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(url, {
    headers: { "User-Agent": LIVE_UA, ...headers },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return type === "text" ? response.text() : response.json();
}
export const fetchLiveJson = (url, options) => fetchLive(url, options);
export const fetchLiveText = (url, options) => fetchLive(url, { ...options, type: "text" });

export function biliPlayUrl(roomId, quality = "auto") {
  const qn = quality === "auto" ? "10000" : String(quality);
  if (!/^\d{1,6}$/.test(qn)) throw new Error("无效的 B 站画质");
  const u = new URL("https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo");
  u.search = new URLSearchParams({ room_id: roomId, protocol: "0,1", format: "0,1,2", codec: "0", qn, platform: "web", ptype: "8", dolby: "5", panorama: "1" });
  return u.href;
}

function liveStatus(value) {
  if (value === 1 || value === "1") return "live";
  if ([0, "0", 2, "2"].includes(value)) return "offline";
  return "unknown";
}

export function parseBiliPlayInfo(body) {
  const data = body?.code === 0 ? body.data : null;
  const play = data?.playurl_info?.playurl;
  const accepted = new Set();
  const streams = [];
  for (const stream of play?.stream ?? []) {
    for (const format of stream.format ?? []) {
      for (const codec of format.codec ?? []) {
        if (codec.codec_name && codec.codec_name !== "avc") continue;
        for (const qn of codec.accept_qn ?? []) accepted.add(String(qn));
        if (codec.current_qn != null) accepted.add(String(codec.current_qn));
        for (const location of codec.url_info ?? []) {
          const url = httpUrl(`${location.host ?? ""}${codec.base_url ?? ""}${location.extra ?? ""}`);
          if (url && /\.(?:m3u8|flv)(?:\?|$)/i.test(url)) streams.push({ url, quality: String(codec.current_qn ?? ""), format: format.format_name ?? "" });
        }
      }
    }
  }
  const descriptions = new Map((play?.g_qn_desc ?? []).map(q => [String(q.qn), text(q.desc)]));
  const ids = [...new Set([...descriptions.keys(), ...accepted])];
  const qualities = [autoQuality(), ...ids.map(id => ({ id, label: descriptions.get(id) || biliLabels[id] || `画质 ${id}`, available: accepted.has(id) }))];
  streams.sort((a, b) => Number(/\.m3u8(?:\?|$)/i.test(b.url)) - Number(/\.m3u8(?:\?|$)/i.test(a.url)));
  return { live: liveStatus(data?.live_status), qualities, streams, roomId: validId(data?.room_id) ? String(data.room_id) : "" };
}

export function parseQieRoom(body) {
  const data = body?.room_info ?? body?.data?.room_info;
  if (!data || !validId(data.room_id)) return null;
  return { roomId: String(data.room_id), title: text(data.room_name), anchor: text(data.nickname), live: liveStatus(data.show_status) };
}

export function parseQiePage(html) {
  const json = /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  if (!json) return null;
  const state = JSON.parse(json)?.props?.initialState;
  return parseQieRoom(state?.roomInfo?.roomInfo);
}

/** The official player supplies full signed filenames for each available bitrate. */
export function parseQieStreams(body) {
  const data = Number(body?.error ?? body?.code ?? 0) === 0 ? body?.data : null;
  const host = httpUrl(data?.rtmp_url);
  if (!host || !data?.rtmp_live) return { qualities: [autoQuality()], streams: [] };
  const entries = [["source", data.rtmp_live], ...Object.entries(data.rtmp_multi_bitrate ?? {})];
  const streams = entries.flatMap(([id, value]) => {
    const url = typeof value === "string" ? httpUrl(`${host.replace(/\/$/, "")}/${value.replace(/^\//, "")}`) : "";
    return url && /\.(?:flv|m3u8)(?:\?|$)/i.test(url) ? [{ quality: String(id), url }] : [];
  });
  const bitrate = item => Number(/_(\d+)(?:\.|\?)/.exec(item.url)?.[1] ?? (item.quality === "source" ? Number.MAX_SAFE_INTEGER : item.quality)) || 0;
  streams.sort((a, b) => bitrate(b) - bitrate(a));
  const unique = streams.filter((item, i) => streams.findIndex(other => other.url === item.url) === i);
  const qualities = [autoQuality(), ...unique.map((item, i) => ({ id: item.quality, label: item.quality === "source" ? "原画" : bitrate(item) ? `${bitrate(item)} kbps` : `画质 ${i + 1}`, available: true }))];
  return { qualities, streams: unique };
}

export function rememberRoomQualities(raw, qualities) {
  const room = identifyLiveRoom(raw);
  if (!room.roomId || !qualities?.length) return;
  if (qualityCache.size >= 200) qualityCache.delete(qualityCache.keys().next().value);
  qualityCache.set(room.url, { at: Date.now(), qualities: structuredClone(qualities) });
  statusCache.delete(room.url);
}

export async function getLiveRoom(raw, { fresh = false, signal } = {}) {
  signal?.throwIfAborted();
  const room = identifyLiveRoom(raw);
  const cached = statusCache.get(room.url);
  if (!fresh && cached && Date.now() - cached.checkedAt < STATUS_TTL) return structuredClone(cached);
  let result = { ...room, title: "", anchor: "", live: "unknown", qualities: [autoQuality()], checkedAt: Date.now() };
  try {
    if (room.platform === "bilibili") {
      const headers = { Referer: room.url };
      const [info, anchor, play] = await Promise.allSettled([
        fetchLiveJson(`https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${room.roomId}`, { signal, headers }),
        fetchLiveJson(`https://api.live.bilibili.com/live_user/v1/UserInfo/get_anchor_in_room?roomid=${room.roomId}`, { signal, headers }),
        fetchLiveJson(biliPlayUrl(room.roomId), { signal, headers }),
      ]);
      signal?.throwIfAborted();
      const data = info.status === "fulfilled" && info.value?.code === 0 ? info.value.data : null;
      const parsed = parseBiliPlayInfo(play.status === "fulfilled" ? play.value : null);
      result.title = text(data?.title);
      result.anchor = anchor.status === "fulfilled" && anchor.value?.code === 0 ? text(anchor.value.data?.info?.uname) : "";
      result.roomId = validId(data?.room_id) ? String(data.room_id) : parsed.roomId || room.roomId;
      result.url = `https://live.bilibili.com/${result.roomId}`;
      result.live = liveStatus(data?.live_status) === "unknown" ? parsed.live : liveStatus(data.live_status);
      result.qualities = parsed.qualities;
      if (data?.live_status === 2) result.note = "直播间正在轮播，主播尚未开播";
      else if (result.live === "unknown") result.note = "暂时无法获取 B 站开播状态，请稍后重试";
    } else if (room.platform === "qie") {
      const headers = { Referer: room.url };
      let parsed;
      try { parsed = parseQieRoom(await fetchLiveJson(`https://p7api.qiecdn.com/api/v1/room/${room.roomId}`, { signal, headers })); }
      catch (error) { signal?.throwIfAborted(); }
      if (!parsed) parsed = parseQiePage(await fetchLiveText(room.url, { signal, headers }));
      if (parsed) result = { ...result, ...parsed, url: `https://www.qie.tv/${parsed.roomId}` };
      else result.note = "暂时无法获取企鹅体育开播状态，请稍后重试";
    } else if (room.platform === 'douyu') {
      const parsed = parseDouyuRoom(await fetchLiveJson(`https://open.douyucdn.cn/api/RoomApi/room/${room.roomId}`,{signal}));
      if (parsed) result = {...result,...parsed,url:`https://www.douyu.com/${parsed.roomId}`};
    } else if (room.platform === 'huya') {
      const {stream,...parsed} = parseHuyaRoom(await fetchLiveText(room.url,{signal}));
      result = {...result,...parsed,roomId:parsed.roomId || room.roomId};
    } else if (room.platform === 'kick') {
      const parsed = parseKickRoom(await fetchKickJson(room.roomId,{signal}));
      if (parsed) result = {...result,...parsed};
    } else {
      result.note = room.platform === "direct" ? "直播直链不提供房间开播状态" : "支持检测 B 站和企鹅体育的直播间";
    }
  } catch (error) {
    signal?.throwIfAborted();
    result.note = error?.name === "TimeoutError" ? "获取直播间状态超时，请稍后重试" : "暂时无法连接直播平台，请稍后重试";
  }
  const knownQuality = qualityCache.get(room.url);
  if (knownQuality && Date.now() - knownQuality.at < 4 * 60_000 && result.qualities.length <= 1) result.qualities = structuredClone(knownQuality.qualities);
  result.checkedAt = Date.now();
  if (room.roomId) {
    if (statusCache.size >= 200) statusCache.delete(statusCache.keys().next().value);
    statusCache.set(room.url, structuredClone(result));
  }
  return result;
}
