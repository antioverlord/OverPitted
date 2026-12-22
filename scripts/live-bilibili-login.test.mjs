import test from 'node:test';
import assert from 'node:assert/strict';
import { createBilibiliQr, pollBilibiliQr, sendBilibiliComment } from '../electron/bilibili-login.mjs';

const key = '0123456789abcdef0123456789abcdef';

test('Bilibili QR setup validates the official response and renders its signed payload', async () => {
  let request;
  const result = await createBilibiliQr(async (url, options) => {
    request = { url, options };
    return Response.json({ code: 0, data: { url: 'https://passport.bilibili.com/h5-app/passport/login?qr=fixture', qrcode_key: key } });
  }, async (url, options) => `${url}|${options.width}`);
  assert.equal(result.key, key);
  assert.equal(result.image, 'https://passport.bilibili.com/h5-app/passport/login?qr=fixture|180');
  assert.equal(request.url, 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate');
  assert.match(request.options.headers.Referer, /bilibili\.com/);
  assert.equal(request.options.credentials, 'include');
  await assert.rejects(() => createBilibiliQr(async () => Response.json({ code: 1, data: {} })), /无法获取/);
});

test('Bilibili QR polling distinguishes approval, scan, wait, and expiration', async () => {
  let request;
  const poll = body => pollBilibiliQr(key, async url => {
    request = new URL(url);
    return Response.json(body);
  });
  assert.deepEqual(await poll({ code: 0, data: { code: 86101 } }), { status: 'waiting', cookies: [] });
  assert.deepEqual(await poll({ code: 0, data: { code: 86090 } }), { status: 'scanned', cookies: [] });
  assert.equal(request.searchParams.get('qrcode_key'), key);
  assert.deepEqual(await poll({ code: 0, data: { code: 86038 } }), { status: 'expired', cookies: [] });
  const completed = await pollBilibiliQr(key, async () => new Response(JSON.stringify({ code: 0, data: { code: 0 } }), {
    headers: { 'set-cookie': 'SESSDATA=fixture; Domain=.bilibili.com; Path=/; Secure; HttpOnly' },
  }));
  assert.equal(completed.status, 'ready');
  assert.match(completed.cookies.join(';'), /SESSDATA=fixture/);
  let called = false;
  assert.deepEqual(await pollBilibiliQr('bad-key', async () => { called = true; }), { status: 'expired', cookies: [] });
  assert.equal(called, false);
});

test('Bilibili message acceptance allows the API success marker but rejects platform filtering notices', async () => {
  const cookies = [
    { name: 'SESSDATA', value: 'session' },
    { name: 'DedeUserID', value: '12345' },
    { name: 'bili_jct', value: 'csrf' },
  ];
  const success = await sendBilibiliComment('https://live.bilibili.com/23954427', '测试', cookies, async (url, init) => {
    if (url.includes('room_init')) return Response.json({ code: 0, data: { room_id: 23954427 } });
    assert.equal(new URLSearchParams(init.body).get('msg'), '测试');
    return Response.json({ code: 0, message: '0' });
  });
  assert.equal(success, 'submitted');
  const filtered = await sendBilibiliComment('https://live.bilibili.com/23954427', '过滤', cookies, async url => {
    if (url.includes('room_init')) return Response.json({ code: 0, data: { room_id: 23954427 } });
    return Response.json({ code: 0, message: '风控过滤' });
  });
  assert.equal(filtered, 'blocked');
});
