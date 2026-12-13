import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createGameServer } from '../server/app.mjs';
import { createHttpResponses } from '../server/lib/http-response.mjs';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-compression-'));
  const distDir = join(directory, 'dist');
  mkdirSync(distDir);
  const server = createGameServer({ dataDir: join(directory, 'data'), distDir, adminKey: 'compression-test-admin', origins: ['https://client.test'] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); rmSync(directory, { recursive: true, force: true }); });
  const send = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  return { distDir, send };
}
const decode = response => response.headers['content-encoding'] === 'gzip' ? gunzipSync(response.bytes) : response.bytes;

test('catalog gzip and identity are identical, HEAD matches GET, and cache invalidates after an edit', async t => {
  const { send } = await fixture(t);
  const identity = await send('/api/cards', { headers: { 'Accept-Encoding': 'identity' } });
  const [compressed, concurrent] = await Promise.all([
    send('/api/cards', { headers: { 'Accept-Encoding': 'gzip', Origin: 'https://client.test' } }),
    send('/api/cards', { headers: { 'Accept-Encoding': 'gzip' } }),
  ]);
  assert.equal(compressed.status, 200);
  assert.equal(compressed.headers['content-encoding'], 'gzip');
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.deepEqual(decode(compressed), identity.bytes);
  assert.deepEqual(decode(concurrent), identity.bytes);
  assert.ok(compressed.bytes.length < identity.bytes.length / 2);
  assert.equal(Number(compressed.headers['content-length']), compressed.bytes.length);
  assert.deepEqual(new Set(compressed.headers.vary.split(', ')), new Set(['Origin', 'Accept-Encoding']));
  assert.equal(compressed.headers['cache-control'], 'no-store');
  assert.match(compressed.headers.etag, /^W\/"[a-f0-9]{64}"$/);
  assert.equal(identity.headers.etag, compressed.headers.etag);
  assert.equal(compressed.headers['access-control-expose-headers'], 'ETag');
  const preflight = await send('/api/cards', { method: 'OPTIONS', headers: {
    Origin: 'https://client.test', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'if-none-match',
  } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers['access-control-allow-headers'], /If-None-Match/);
  for (const method of ['GET', 'HEAD']) {
    const unchanged = await send('/api/cards', { method, headers: {
      'Accept-Encoding': 'gzip', 'If-None-Match': `"older", ${compressed.headers.etag.slice(2)}`, Origin: 'https://client.test',
    } });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.bytes.length, 0, 'unchanged catalogs send no JSON body');
    assert.equal(unchanged.headers.etag, compressed.headers.etag);
    assert.equal(unchanged.headers['access-control-expose-headers'], 'ETag');
    assert.deepEqual(new Set(unchanged.headers.vary.split(', ')), new Set(['Origin', 'Accept-Encoding']));
  }
  const unauthorized = await send('/api/admin/cards', { headers: { 'If-None-Match': compressed.headers.etag } });
  assert.equal(unauthorized.status, 401, 'a catalog validator never bypasses administrator authentication');
  assert.equal(unauthorized.headers.etag, undefined);
  const head = await send('/api/cards', { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(head.headers['content-encoding'], 'gzip');
  assert.equal(head.headers['content-length'], compressed.headers['content-length']);
  const declined = await send('/api/cards', { headers: { 'Accept-Encoding': '*;q=1, gzip;q=0' } });
  assert.equal(declined.headers['content-encoding'], undefined);
  assert.deepEqual(declined.bytes, identity.bytes);
  const before = JSON.parse(identity.bytes);
  const mutation = await send('/api/admin/cards', { method: 'POST', headers: { Authorization: 'Bearer compression-test-admin', 'Accept-Encoding': 'gzip' }, body: {
    revision: before.revision, name: 'Compression cache test', driver: 'Test Driver', team: '', series: 'Test Set', number: '1',
    rarity: 'common', image: 'https://example.com/card.webp', sourceUrl: '', orientation: 'portrait', enabled: true,
  } });
  assert.equal(mutation.status, 201);
  const after = await send('/api/cards', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': compressed.headers.etag } });
  assert.equal(after.status, 200);
  assert.notEqual(after.headers.etag, compressed.headers.etag);
  const updated = JSON.parse(decode(after));
  assert.equal(updated.revision, before.revision + 1);
  assert.equal(updated.cards.length, before.cards.length + 1);
  assert.ok(updated.cards.some(card => card.name === 'Compression cache test'));
  t.diagnostic(`catalog ${identity.bytes.length} identity bytes -> ${compressed.bytes.length} gzip bytes`);
});

test('catalog validators detect changed content at the same revision after a restart', async () => {
  function response(etag) {
    const headers = new Map();
    return { req: { method: 'GET', headers: etag ? { 'if-none-match': etag } : {} },
      setHeader: (name, value) => headers.set(name.toLowerCase(), value), getHeader: name => headers.get(name.toLowerCase()),
      writeHead(status, values = {}) { this.status = status; for (const [name, value] of Object.entries(values)) this.setHeader(name, value); },
      end(bytes) { this.bytes = bytes; } };
  }
  const original = { revision: 1, cards: [{ id: 'one', name: 'Original builtins' }] };
  const responses = createHttpResponses(), first = response();
  await responses.cachedJson(first, 200, 1, () => original);
  const etag = first.getHeader('ETag');
  const unchanged = response(etag);
  await responses.cachedJson(unchanged, 200, 1, () => { throw new Error('unchanged catalog must reuse the snapshot'); });
  assert.equal(unchanged.status, 304);
  const restarted = response(etag);
  await createHttpResponses().cachedJson(restarted, 200, 1, () => original);
  assert.equal(restarted.status, 304, 'same content remains valid across restarts');
  const updated = response(etag);
  await createHttpResponses().cachedJson(updated, 200, 1, () => ({ ...original, cards: [{ id: 'one', name: 'Updated builtins' }] }));
  assert.equal(updated.status, 200, 'revision reuse must not hide a changed builtin catalog or restored database');
  assert.notEqual(updated.getHeader('ETag'), etag);
  assert.equal(JSON.parse(updated.bytes).cards[0].name, 'Updated builtins');
});

test('text assets negotiate gzip, preserve HEAD headers, and refresh after file replacement', async t => {
  const { distDir, send } = await fixture(t);
  for (const [filename, value] of [
    ['index.html', '<p>赛车卡片</p>'.repeat(500)], ['app.js', 'export const greeting = "cards";\n'.repeat(500)],
    ['theme.css', '.card { color: silver; }\n'.repeat(500)], ['catalog.json', JSON.stringify({ cards: Array(500).fill({ name: 'Driver', number: 12 }) })],
  ]) {
    const bytes = Buffer.from(value);
    writeFileSync(join(distDir, filename), bytes);
    const plain = await send('/' + filename);
    const gzip = await send('/' + filename, { headers: { 'Accept-Encoding': 'br, gzip;q=0.8' } });
    assert.equal(gzip.headers['content-encoding'], 'gzip', filename);
    assert.deepEqual(plain.bytes, bytes);
    assert.deepEqual(decode(gzip), bytes);
    assert.equal(gzip.headers.vary, 'Accept-Encoding');
    const head = await send('/' + filename, { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(head.bytes.length, 0);
    assert.equal(head.headers['content-length'], gzip.headers['content-length']);
    assert.equal(head.headers['content-encoding'], 'gzip');
  }
  const changed = Buffer.from('export const newCards = "updated";\n'.repeat(600));
  writeFileSync(join(distDir, 'app.js'), changed);
  const updated = await send('/app.js', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.deepEqual(decode(updated), changed);
  const ranged = await send('/app.js', { headers: { 'Accept-Encoding': 'gzip', Range: 'bytes=0-100' } });
  assert.equal(ranged.headers['content-encoding'], undefined, 'Range requests retain the existing uncompressed full-response behavior');
  assert.equal(ranged.status, 200);
  assert.deepEqual(ranged.bytes, changed);
});

test('cards, fonts and text revalidate before streaming or compressing and refresh on replacement', async t => {
  const { distDir, send } = await fixture(t);
  mkdirSync(join(distDir, 'cards'));
  for (const name of ['cards/face.webp', 'font.woff2', 'app.js']) {
    const path = join(distDir, name);
    writeFileSync(path, 'first'.repeat(1000));
    const first = await send('/' + name);
    assert.ok(first.headers.etag);
    const headers = { 'If-None-Match': first.headers.etag, 'Accept-Encoding': 'gzip' };
    for (const method of ['GET', 'HEAD']) {
      const repeat = await send('/' + name, { method, headers });
      assert.equal(repeat.status, 304);
      assert.equal(repeat.bytes.length, 0);
      assert.equal(repeat.headers.etag, first.headers.etag);
    }
    writeFileSync(path, 'changed'.repeat(1000));
    const next = await send('/' + name, { headers });
    assert.equal(next.status, 200);
    assert.notEqual(next.headers.etag, first.headers.etag);
    assert.equal(decode(next).toString(), 'changed'.repeat(1000));
  }
});

test('small JSON, small text and raster streams are not compressed', async t => {
  const { distDir, send } = await fixture(t);
  const small = Buffer.from('body{}'), picture = Buffer.alloc(8000, 0x71);
  writeFileSync(join(distDir, 'small.css'), small);
  writeFileSync(join(distDir, 'picture.webp'), picture);
  for (const [path, bytes] of [['/small.css', small], ['/picture.webp', picture]]) {
    const response = await send(path, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(response.headers['content-encoding'], undefined);
    assert.deepEqual(response.bytes, bytes);
    const head = await send(path, { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(head.bytes.length, 0);
    assert.equal(head.headers['content-length'], String(bytes.length));
  }
  const health = await send('/api/health', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(health.headers['content-encoding'], undefined);
  assert.equal(health.headers.etag, undefined, 'ordinary API responses do not acquire a catalog validator');
  assert.equal(JSON.parse(health.bytes).ok, true);
});
