import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { createGameServer } from '../server/app.mjs';
import { validateCardAssetManifest, readCardAssetManifest, resolveCardAsset, verifyCardAssets } from '../server/lib/card-assets.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function manifest(entries) {
  const files = Object.entries(entries).sort(([a], [b]) => a < b ? -1 : 1).map(([path, bytes]) => ({ path, bytes: Buffer.byteLength(bytes), sha256: sha256(bytes) }));
  return { schemaVersion: 1, files, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0), revision: sha256(JSON.stringify(files)) };
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ovp-card-assets-'));
  t.after(() => {
    assert.ok(relative(tmpdir(), root).startsWith('ovp-card-assets-'));
    rmSync(root, { recursive: true, force: true });
  });
  const write = (path, bytes) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, bytes); return file; };
  return { root, write };
}

test('manifest validates sorted entries, revision, paths and total bytes', t => {
  const f = fixture(t), value = manifest({ 'effects/source.md': 'source notice', 'topps/a.webp': 'image' });
  assert.equal(validateCardAssetManifest(value), value);
  const file = f.write('manifest.json', JSON.stringify(value));
  assert.deepEqual(readCardAssetManifest(file), value);
  for (const bad of [
    { ...value, schemaVersion: 2 }, { ...value, totalBytes: 0 }, { ...value, revision: '0'.repeat(64) },
    { ...value, files: [...value.files].reverse() },
    ...['../secret.webp', '/topps/a.webp', 'topps/../a.webp', 'topps\\a.webp', 'C:/a.webp', 'topps//a.webp', 'topps/./a.webp', 'bad\0.webp'].map(path => ({ ...value, files: [{ ...value.files[0], path }] })),
  ]) assert.throws(() => validateCardAssetManifest(bad));
});

test('incremental assets resolve across directories and never mask a corrupt newer file', async t => {
  const f = fixture(t), previous = join(f.root, 'previous'), delta = join(f.root, 'delta');
  f.write('previous/topps/a.webp', 'original-a');
  f.write('previous/topps/b.webp', 'original-b');
  f.write('delta/topps/b.webp', 'updated-b');
  f.write('delta/topps/c.webp', 'new-c');
  const value = manifest({ 'topps/a.webp': 'original-a', 'topps/b.webp': 'updated-b', 'topps/c.webp': 'new-c' });
  assert.equal((await verifyCardAssets(value, [delta, previous])).files, 3);
  assert.equal(resolveCardAsset('topps/b.webp', [delta, previous]), join(delta, 'topps/b.webp'));
  await assert.rejects(verifyCardAssets(value, [delta]), /Missing card asset: topps\/a.webp/);
  f.write('delta/topps/a.webp', 'corrupt-aa');
  await assert.rejects(verifyCardAssets(value, [delta, previous]), /SHA256 mismatch: topps\/a.webp/);
  f.write('delta/topps/a.webp', 'short');
  await assert.rejects(verifyCardAssets(value, [delta, previous]), /size mismatch: topps\/a.webp/);
});

test('asset resolution refuses directory links and non-file entries', t => {
  const f = fixture(t);
  f.write('outside/private.webp', 'private');
  mkdirSync(join(f.root, 'cards'), { recursive: true });
  symlinkSync(join(f.root, 'outside'), join(f.root, 'cards/link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => resolveCardAsset('link/private.webp', [join(f.root, 'cards')]), /regular file/);
  assert.throws(() => resolveCardAsset('../outside/private.webp', [join(f.root, 'cards')]), /Invalid card asset path/);
  mkdirSync(join(f.root, 'cards/not-a-file.webp'));
  assert.throws(() => resolveCardAsset('not-a-file.webp', [join(f.root, 'cards')]), /regular file/);
});

async function httpFixture(t, custom = false) {
  const f = fixture(t);
  f.write('dist/index.html', '<title>app</title>');
  f.write('dist/cards/topps/old.webp', 'legacy-card');
  f.write('dist/cards/topps/both.webp', 'old-card');
  f.write('data/cards/topps/both.webp', 'persistent-card');
  f.write('data/cards/topps/new.webp', 'new-card');
  f.write('data/game-secret.txt', 'private');
  f.write('custom/topps/custom.webp', 'custom-card');
  const server = createGameServer({ dataDir: join(f.root, 'data'), distDir: join(f.root, 'dist'), adminKey: 'test-card-assets-admin',
    ...(custom ? { cardAssetsDir: join(f.root, 'custom') } : {}) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const get = (path, method = 'GET') => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path, method }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject); req.end();
  });
  return { ...f, get };
}

test('GET and HEAD prioritize persistent cards, retain legacy fallback, and return real missing-image errors', async t => {
  const f = await httpFixture(t);
  for (const [name, expected] of [['both', 'persistent-card'], ['new', 'new-card'], ['old', 'legacy-card']]) {
    const result = await f.get(`/cards/topps/${name}.webp`);
    assert.equal(result.status, 200); assert.equal(result.body, expected);
    assert.equal(result.headers['content-type'], 'image/webp');
    const head = await f.get(`/cards/topps/${name}.webp`, 'HEAD');
    assert.equal(head.status, 200); assert.equal(head.body, ''); assert.equal(Number(head.headers['content-length']), expected.length);
  }
  for (const path of ['/cards/topps/missing.webp', '/cards/', '/cards', '/cards/%5c..%5cgame-secret.txt', '/cards/%2e%2e%2fgame-secret.txt', '/cards/%00.webp', '/cards/%ZZ.webp']) {
    const response = await f.get(path);
    assert.equal(response.status, 404, path);
    assert.ok(!response.body.includes('<title>app</title>') && !response.body.includes('private'), path);
    assert.equal((await f.get(path, 'HEAD')).body, '', path);
  }
  assert.equal((await f.get('/cards/topps/new.webp', 'POST')).status, 405);
});

test('explicit card asset directory overrides default storage with dist fallback', async t => {
  const f = await httpFixture(t, true);
  assert.equal((await f.get('/cards/topps/custom.webp')).body, 'custom-card');
  assert.equal((await f.get('/cards/topps/old.webp')).body, 'legacy-card');
  assert.equal((await f.get('/cards/topps/new.webp')).status, 404);
});

test('installer checks completeness before stopping and migrates cards before dist deletion', () => {
  const script = readFileSync(new URL('../server/deploy/install.sh', import.meta.url), 'utf8');
  const verify = script.indexOf('verify "$ASSET_MANIFEST" "$DELTA_CARDS" "$PACKAGED_CARDS" "$DATA_DIR/cards" "$LEGACY_CARDS"');
  const stop = script.indexOf('systemctl stop overpitted');
  const seed = script.indexOf('rsync -a --ignore-existing');
  const overlay = script.indexOf('rsync -a --checksum "$PACKAGED_CARDS/"');
  const delta = script.indexOf('rsync -a --checksum "$DELTA_CARDS/"');
  const replace = script.indexOf('rsync -a --delete --chown=root:root "$SOURCE_DIR/dist/"');
  assert.ok(verify >= 0 && verify < stop && stop < seed && seed < overlay && overlay < delta && delta < replace);
  assert.match(script, /install -o overpitted -g overpitted -m 0644 "\$ASSET_MANIFEST" "\$DATA_DIR\/cards-manifest.json"/);
  assert.doesNotMatch(script, /rsync[^\n]*--delete[^\n]*"\$DATA_DIR\/cards/);
});
