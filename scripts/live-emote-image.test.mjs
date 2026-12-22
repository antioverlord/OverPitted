import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { handleLiveEmoteImage } from '../plugins/live-emote-image.mjs';

function reply() {
  const res = new EventEmitter();
  res.headers = {}; res.status = 200; res.body = Buffer.alloc(0);
  res.writeHead = (status, headers = {}) => { res.status = status; res.headers = headers; };
  res.end = body => { res.body = Buffer.from(body || []); };
  return res;
}

test('emote image proxy accepts only known CDN images and supplies the platform referrer', async () => {
  let request;
  const res = reply();
  const req = { method: 'GET', url: '/f1/live-emote?url=' + encodeURIComponent('//i0.hdslb.com/bfs/live/test.webp') };
  assert.equal(await handleLiveEmoteImage(req, res, async (url, options) => {
    request = { url, options };
    return new Response(Buffer.from('image-bytes'), { headers: { 'Content-Type': 'image/webp' } });
  }), true);
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'image/webp');
  assert.equal(request.options.headers.Referer, 'https://live.bilibili.com/');
  assert.equal(res.body.toString(), 'image-bytes');
  let called = false;
  const rejected = reply();
  await handleLiveEmoteImage({ method: 'GET', url: '/f1/live-emote?url=' + encodeURIComponent('https://evil.example/image.png') }, rejected, async () => { called = true; });
  assert.equal(rejected.status, 404);
  assert.equal(called, false);
});

test('emote proxy rejects HTML masquerading as an image', async () => {
  const res = reply();
  await handleLiveEmoteImage({ method: 'GET', url: '/f1/live-emote?url=' + encodeURIComponent('https://i0.hdslb.com/bfs/live/fake.png') }, res,
    async () => new Response('<script>alert(1)</script>', { headers: { 'Content-Type': 'text/html' } }));
  assert.equal(res.status, 502);
});
