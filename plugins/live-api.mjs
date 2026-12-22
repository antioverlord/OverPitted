import { getLiveRoom } from './live-rooms.mjs';
import { resolveStream } from './f1-resolve.mjs';
import { handleDanmakuRequest } from './live-danmaku.mjs';
import { handleLiveEmoteImage } from './live-emote-image.mjs';

/** Same endpoints in the desktop protocol and Vite; cancellation reaches upstream work. */
export async function handleLiveRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/f1/live-emote') return handleLiveEmoteImage(req, res);
  if (!['/f1/room', '/f1/resolve', '/f1/danmaku'].includes(url.pathname)) return false;
  if (url.pathname === '/f1/danmaku') { await handleDanmakuRequest(req, res); return true; }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  try {
    const raw = url.searchParams.get('url') || '';
    const options = { fresh: url.searchParams.get('fresh') === '1', quality: url.searchParams.get('quality') || 'auto', signal: controller.signal };
    const result = url.pathname === '/f1/room' ? await getLiveRoom(raw, options) : await resolveStream(raw, options);
    if (!res.destroyed && !controller.signal.aborted) {
      res.writeHead(url.pathname === '/f1/resolve' && !result.url ? 422 : 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    }
  } catch (error) {
    if (!res.destroyed && !controller.signal.aborted) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    }
  } finally { res.off('close', cancel); }
  return true;
}
