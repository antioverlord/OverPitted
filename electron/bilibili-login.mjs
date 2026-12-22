import QRCode from 'qrcode';
import { platformEmoteImage } from '../src/lib/live-emotes.js';

const API = 'https://passport.bilibili.com/x/passport-login/web';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36';
const validKey = value => typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value);

export async function createBilibiliQr(fetchImpl = fetch, encodeQr = QRCode.toDataURL) {
  const response = await fetchImpl(`${API}/qrcode/generate`, {
    headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
    credentials: 'include',
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('B站登录服务暂时不可用');
  const body = await response.json();
  const key = body?.code === 0 && validKey(body?.data?.qrcode_key) ? body.data.qrcode_key : '';
  const url = body?.data?.url;
  if (!key || typeof url !== 'string' || !url.startsWith('https://')) throw new Error('无法获取B站登录二维码');
  return { key, image: await encodeQr(url, { width: 180, margin: 1, errorCorrectionLevel: 'M' }) };
}

export async function pollBilibiliQr(key, fetchImpl = fetch) {
  if (!validKey(key)) return { status: 'expired', cookies: [] };
  const url = new URL(`${API}/qrcode/poll`);
  url.searchParams.set('qrcode_key', key);
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
    credentials: 'include',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return { status: 'error', cookies: [] };
  const body = await response.json();
  if (body?.code === 86038 || body?.data?.code === 86038) return { status: 'expired', cookies: [] };
  if (body?.code !== 0 || body?.data?.code !== 0) {
    return { status: body?.data?.code === 86090 ? 'scanned' : 'waiting', cookies: [] };
  }
  return { status: 'ready', cookies: response.headers.getSetCookie?.() ?? [] };
}

export function parseBilibiliEmotes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).flatMap(group => {
    if (typeof group?.pkg_name !== 'string' || !Array.isArray(group.emoticons)) return [];
    const emotes = group.emoticons.slice(0, 200).flatMap(item => {
      const url = platformEmoteImage(item?.url);
      if (!url || typeof item.emoji !== 'string' || !item.emoji.trim()) return [];
      const unique = typeof item.emoticon_unique === 'string' && /^[\w-]{1,128}$/.test(item.emoticon_unique) ? item.emoticon_unique : '';
      return [{ text: item.emoji.slice(0, 100), url, unique, unlocked: item.perm === 1, level: Number(item.unlock_need_level) || 0 }];
    });
    return emotes.length ? [{ name: group.pkg_name.slice(0, 80), inline: group.pkg_type === 3, emotes }] : [];
  });
}

export async function getBilibiliEmotes(roomUrl, cookies, fetchImpl = fetch, abortSignal) {
  const values = new Map(cookies.map(cookie => [cookie.name, cookie.value]));
  if (!values.get('SESSDATA')) return { status: 'login', packages: [] };
  const room = /^https:\/\/live\.bilibili\.com\/(\d{1,20})$/.exec(roomUrl)?.[1];
  if (!room) return { status: 'unavailable', packages: [] };
  const signal = AbortSignal.any([AbortSignal.timeout(12000), ...(abortSignal ? [abortSignal] : [])]);
  const headers = { 'User-Agent': UA, Referer: roomUrl, Cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ') };
  const info = await fetchImpl(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${room}`, { headers, signal });
  const resolved = info.ok ? await info.json() : null;
  const canonical = String(resolved?.data?.room_id ?? '');
  if (resolved?.code !== 0 || !/^\d{1,20}$/.test(canonical)) return { status: 'unavailable', packages: [] };
  signal.throwIfAborted();
  const response = await fetchImpl(`https://api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id=${canonical}`, { headers, signal });
  if (!response.ok) return { status: 'unavailable', packages: [] };
  const body = await response.json();
  if (body?.code === -101) return { status: 'login', packages: [] };
  return body?.code === 0 ? { status: 'ready', packages: parseBilibiliEmotes(body?.data?.data) } : { status: 'unavailable', packages: [] };
}

export async function sendBilibiliComment(roomUrl, text, cookies, fetchImpl = fetch, abortSignal, emote = false) {
  const values = new Map(cookies.map(cookie => [cookie.name, cookie.value]));
  if (!values.get('SESSDATA') || !values.get('bili_jct')) return 'login';
  const room = /^https:\/\/live\.bilibili\.com\/(\d{1,20})$/.exec(roomUrl)?.[1];
  if (!room || typeof text !== 'string' || !text.trim() || text.length > 200) return 'blocked';
  const headers = {
    'User-Agent': UA, Referer: roomUrl, Origin: 'https://live.bilibili.com',
    Cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
  };
  const signal = AbortSignal.any([AbortSignal.timeout(12000), ...(abortSignal ? [abortSignal] : [])]);
  const info = await fetchImpl(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${room}`, { headers, signal });
  if (!info.ok) return 'unavailable';
  const resolved = await info.json();
  const canonical = String(resolved?.data?.room_id ?? '');
  if (resolved?.code !== 0 || !/^\d{1,20}$/.test(canonical)) return 'unavailable';
  const body = new URLSearchParams({
    roomid: canonical, msg: text.trim(), color: '16777215', fontsize: '25', mode: '1',
    bubble: '0', dm_type: emote ? '1' : '0', rnd: String(Math.floor(Date.now() / 1000)),
    csrf: values.get('bili_jct'), csrf_token: values.get('bili_jct'),
  });
  signal.throwIfAborted();
  const response = await fetchImpl('https://api.live.bilibili.com/msg/send', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal,
  });
  if (!response.ok) return 'unavailable';
  const result = await response.json();
  if (result?.code === -101 || result?.code === -111) return 'login';
  const notice = [result?.message, result?.msg].filter(value => typeof value === 'string').map(value => value.trim()).find(value => value && value !== '0');
  if (result?.code !== 0 || notice) return 'blocked';
  return 'submitted';
}
