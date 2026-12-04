/**
 * 把网页地址解析成可直接播放的流：
 *  - 已经是 m3u8 / 媒体直链 → 直接返回
 *  - B 站房间号 / 直播间链接 → 先走 playUrl 接口，拿不到再截流
 *  - 企鹅体育、央视频 → 直接截流（地址由页面脚本/WASM 生成）
 *  - 其他页面 → 先扒 HTML 找 m3u8，找不到再截流
 */
import { sniffStream } from "./f1-sniff.mjs";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** 解析结果缓存 4 分钟：地址本身几分钟就失效，但没必要每次都开浏览器截流。 */
const CACHE = new Map();
const CACHE_TTL = 4 * 60 * 1000;

const isM3u8 = (u) => /\.m3u8?(\?|$)/i.test(u);
const isMedia = (u) => /\.(m3u8|mp4|flv|mpd)(\?|$)/i.test(u);

/** 各家的 CDN 校验 Referer，代理转发时按域名补上。 */
export function refererFor(raw) {
  try {
    const host = new URL(raw).host;
    if (host.includes("qiecdn") || host.includes("qie.tv")) return "https://www.qie.tv/";
    if (host.includes("bilivideo") || host.includes("bilibili")) return "https://live.bilibili.com/";
    if (host.includes("cctv") || host.includes("cntv") || host.includes("bdydns") || host.includes("cctvpic")) {
      return "https://tv.cctv.com/";
    }
    if (host.includes("douyu") || host.includes("douyucdn")) return "https://www.douyu.com/";
    if (host.includes("huya")) return "https://www.huya.com/";
    return new URL(raw).origin + "/";
  } catch {
    return "";
  }
}

const NEEDS_SNIFF = /qie\.tv|yangshipin|cctv\.com|cntv\.cn|olympicchannelchina/i;

async function bili(room) {
  // getRoomPlayInfo 才能要 HLS（format 1 = ts）；老的 playUrl 只给 flv。
  const api =
    `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?room_id=${room}` +
    "&protocol=0,1&format=0,1,2&codec=0,1&qn=10000&platform=web&ptype=8&dolby=5&panorama=1";
  try {
    const res = await fetch(api, {
      headers: { "User-Agent": UA, Referer: `https://live.bilibili.com/${room}` },
    });
    if (res.ok) {
      const body = await res.json();
      const info = body?.data?.playurl_info?.playurl;
      const hls = [];
      const flv = [];
      for (const stream of info?.stream ?? []) {
        for (const format of stream.format ?? []) {
          for (const codec of format.codec ?? []) {
            for (const item of codec.url_info ?? []) {
              const url = `${item.host}${codec.base_url}${item.extra ?? ""}`;
              if (isM3u8(url)) hls.push(url);
              else if (/\.flv(\?|$)/i.test(url)) flv.push(url);
            }
          }
        }
      }
      if (hls.length) return { url: hls[0] };
      if (flv.length) return { error: "这个房间没有 HLS，只有 flv；换一个房间或直接填 m3u8" };
      if (body?.data?.live_status === 0) return { error: "这个房间没有开播" };
    }
  } catch {
    /* 落到截流 */
  }
  return sniffStream(`https://live.bilibili.com/${room}`, { want: /\.(m3u8|flv)(\?|$)/i });
}

async function fromPage(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", Referer: new URL(url).origin + "/" },
      redirect: "follow",
    });
    if (res.ok) {
      const html = await res.text();
      const abs = html.match(/https?:\/\/[^\s"'`\\]+\.m3u8[^\s"'`\\]*/i);
      if (abs) return { url: abs[0] };
      const rel = html.match(/["'`](\/[^"'`\s]+\.m3u8[^"'`\s]*)["'`]/i);
      if (rel) return { url: new URL(rel[1], url).href };
    }
  } catch {
    /* 页面打不开就交给截流 */
  }
  return sniffStream(url, { want: /\.(m3u8|flv)(\?|$)/i });
}

export async function resolveStream(raw, { fresh = false } = {}) {
  const input = String(raw ?? "").trim();
  if (!input) return { error: "地址为空" };
  if (isMedia(input)) return { url: input };
  if (fresh) CACHE.clear();
  if (/^\d{2,}$/.test(input)) {
    const hit = CACHE.get(`bili:${input}`);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.result;
    const result = await bili(input);
    if (result?.url) CACHE.set(`bili:${input}`, { at: Date.now(), result });
    return result;
  }

  const room = /live\.bilibili\.com\/(?:h5\/)?(\d+)/i.exec(input);
  if (room) {
    const key = `bili:${room[1]}`;
    const hit = CACHE.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.result;
    const result = await bili(room[1]);
    if (result?.url) CACHE.set(key, { at: Date.now(), result });
    return result;
  }

  if (!/^https?:\/\//i.test(input)) return { error: "不是 m3u8、也不是可解析的网页地址" };

  // 截流一次要 2~4 秒，拿到的地址几分钟内有效，这里按原地址缓存 4 分钟。
  const hit = CACHE.get(input);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.result;

  const result = NEEDS_SNIFF.test(input)
    ? await sniffStream(input, { want: /\.(m3u8|flv)(\?|$)/i })
    : await fromPage(input);

  if (result?.url) {
    // 播放时 CDN 校验 Referer，把来源页面一起带回去。
    const withRef = { ...result, referer: input };
    CACHE.set(input, { at: Date.now(), result: withRef });
    return withRef;
  }
  return result;
}
