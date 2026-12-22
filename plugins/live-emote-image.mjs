import { platformEmoteImage } from '../src/lib/live-emotes.js';

const images = new Map();
const MAX_BYTES = 512 * 1024;

export async function handleLiveEmoteImage(req, res, fetchImpl = fetch) {
  const requestUrl = new URL(req.url || '/', 'http://localhost');
  if (requestUrl.pathname !== '/f1/live-emote' || req.method !== 'GET') return false;
  const target = platformEmoteImage(requestUrl.searchParams.get('url'));
  if (!target) {
    res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end();
    return true;
  }
  const cached = images.get(target);
  if (cached && cached.expires > Date.now()) {
    res.writeHead(200, { 'Content-Type': cached.type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    res.end(cached.bytes);
    return true;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  try {
    const host = new URL(target).hostname;
    const referer = host.endsWith('.qie.tv') || host === 'qie.tv' || host.endsWith('.qiecdn.com')
      ? 'https://www.qie.tv/' : host.endsWith('.gtimg.com') ? 'https://sports.qq.com/' : 'https://live.bilibili.com/';
    const response = await fetchImpl(target, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), headers: { Referer: referer } });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() || '';
    if (!response.ok || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) {
      await response.body?.cancel();
      res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end();
      return true;
    }
    const advertised = Number(response.headers.get('content-length'));
    if (Number.isFinite(advertised) && advertised > MAX_BYTES) {
      await response.body?.cancel();
      res.writeHead(413, { 'Cache-Control': 'no-store' }); res.end();
      return true;
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Image body is unavailable');
    const chunks = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); res.writeHead(413); res.end(); return true; }
      chunks.push(Buffer.from(part.value));
    }
    if (controller.signal.aborted || res.destroyed) return true;
    const bytes = Buffer.concat(chunks);
    if (images.size >= 80) images.delete(images.keys().next().value);
    images.set(target, { bytes, type, expires: Date.now() + 3_600_000 });
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    res.end(bytes);
  } catch {
    if (!res.destroyed && !controller.signal.aborted) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); }
  } finally { res.off('close', cancel); }
  return true;
}
