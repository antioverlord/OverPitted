import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyPublicServer } from './verify-public.mjs';

const payload = path => path.endsWith('/api/health')
  ? { ok: true, now: Date.now() }
  : { rounds: [], leaderboard: [], seasons: [2026], season: 2026 };
const response = body => Response.json(body, { headers: { 'Access-Control-Allow-Origin': 'ovp://app' } });

test('verified HTTPS origin checks both endpoints with desktop CORS and bounded, redirect-free requests', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Origin, 'ovp://app');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return response(payload(url));
  };
  assert.equal(await verifyPublicServer('https://predict.example.com/', { fetchImpl }), 'https://predict.example.com');
  assert.deepEqual(calls, ['https://predict.example.com/api/health', 'https://predict.example.com/api/state']);
  assert.equal(await verifyPublicServer('https://1.1.1.1', { fetchImpl }), 'https://1.1.1.1');
  assert.equal(await verifyPublicServer('https://[2606:4700:4700::1111]', { fetchImpl }), 'https://[2606:4700:4700::1111]');
});

test('insecure, credential-bearing, local and private destinations fail before requesting anything', async () => {
  const fetchImpl = () => { assert.fail('invalid addresses must not be contacted'); };
  for (const url of [undefined, 'http://example.com', 'file:///server', 'https://a:b@example.com',
    'https://example.com/api', 'https://example.com/?key=secret', 'https://example.com/#x',
    'https://localhost', 'https://x.localhost.', 'https://server.local', 'https://server',
    'https://127.0.0.1', 'https://127.1', 'https://10.2.3.4', 'https://172.16.0.1',
    'https://192.168.1.1', 'https://169.254.169.254', 'https://100.64.0.1', 'https://0.0.0.0',
    'https://[::1]', 'https://[::]', 'https://[fc00::1]', 'https://[fe80::1]',
    'https://[::ffff:127.0.0.1]', 'https://[2001:db8::1]']) {
    await assert.rejects(verifyPublicServer(url, { fetchImpl }), Error, String(url));
  }
});

test('failed health, invalid state, HTTP errors, HTML and CORS failures cannot verify a release', async () => {
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async () => response({ ok: false, now: Date.now() }) }), /健康检查/);
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async url => response(url.endsWith('/health') ? payload(url) : { rounds: [] }) }), /排行榜/);
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async () => new Response('unavailable', { status: 503 }) }), /HTTP 503/);
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async () => new Response('<html></html>', { headers: { 'Access-Control-Allow-Origin': 'ovp://app' } }) }), /JSON/);
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async url => Response.json(payload(url)) }), /客户端/);
  await assert.rejects(verifyPublicServer('https://example.com', { fetchImpl: async () => { throw new TypeError('redirect'); } }), /连接失败/);
});
