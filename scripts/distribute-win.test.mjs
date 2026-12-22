import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertDesktopMainSources, auditAsar, clientFileAllowed, collectClient, createAsarClosed, within, zipFileEntries } from './distribute-win.mjs';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { hashSourceFile, inventorySource, packageSource } from './package-source.mjs';

test('source archive includes the documentation fixtures required by shipped tests', () => {
  const inventory = inventorySource();
  const files = new Set(inventory.files);
  for (const script of inventory.files.filter(path => /^scripts\/.*\.test\.mjs$/.test(path))) {
    const source = readFileSync(script, 'utf8');
    for (const match of source.matchAll(/new URL\(['"]\.\.\/(docs\/[^'"]+)['"]/g)) {
      assert.ok(files.has(match[1]), `${script} requires archived fixture ${match[1]}`);
    }
  }
  assert.ok(inventory.files.every(path => !/(^|\/)(?:tmp|\.cache|server-data|node_modules|dist|dist-desktop)(\/|$)/.test(path)));
});

test('release paths cannot alias or escape the permitted parent', () => {
  const parent = resolve('.cache');
  assert.equal(within(parent, parent), false);
  assert.equal(within(parent, resolve('.cache/release')), true);
  assert.equal(within(parent, resolve('.cache-other')), false);
  assert.equal(within(parent, resolve('.cache/../../OverPitted-other')), false);
  assert.throws(() => packageSource({ outputRoot: resolve('.') }), /outside the project/);
  assert.throws(() => packageSource({ outputRoot: resolve('release/source') }), /outside the project/);
});

test('client allowlist keeps runtime resources and excludes source, secrets and unused material', () => {
  for (const path of ['flags/gb.svg', 'hall-of-fame/nino-farina.webp']) assert.equal(clientFileAllowed(path), true, path);
  for (const path of ['index.html', 'client-config.json', 'branding/overpitted-tire.svg', 'branding/overpitted-icon.png', 'cards/topps/chrome-2026-test.webp', 'cards/effects/signature.png', 'schedules/2026.json', 'predict/snapshot.json', 'assets/index-123.js']) assert.equal(clientFileAllowed(path), true, path);
  for (const path of ['server/db.json', 'admin/users.json', '.env', 'assets/index.js.map', 'assets/unused.woff', 'assets/F1_tire_Pirelli_PZero_Pink.svg-test.webp', 'branding/manifest.json', 'branding/overpitted-tire.png', 'cards/topps/SOURCES.md', 'probe.html', 'predict/private.json', 'schedules/users.json', 'src/main.ts']) assert.equal(clientFileAllowed(path), false, path);
  assert.equal(clientFileAllowed('assets/used.woff2', 'url(used.woff2)'), true);
  assert.equal(clientFileAllowed('live/platforms/douyu.ico'), true);
  assert.equal(clientFileAllowed('live/platforms/huya.png'), true);
  assert.equal(clientFileAllowed('live/platforms/local.js'), false);
  assert.equal(clientFileAllowed('live/preview.png'), false);
});

test('desktop main permits the exact public news reader while rejecting other backend sources', async () => {
  const result = await build({ entryPoints: ['plugins/f1-news.mjs'], bundle: true, write: false,
    platform: 'node', format: 'cjs', metafile: true });
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(inputs.includes('server/lib/f1-news.mjs'), 'exercise the real shared news dependency');
  assert.doesNotThrow(() => assertDesktopMainSources(inputs));
  assert.doesNotThrow(() => assertDesktopMainSources([resolve('server/lib/f1-news.mjs')]));
  for (const path of ['server/app.mjs', 'server/start.mjs', 'server/lib/f1-sync.mjs',
    'server/lib/f1-news.mjs/private.mjs', '../other/server/lib/f1-news.mjs', 'src/AdminPage/private.mjs']) {
    assert.throws(() => assertDesktopMainSources([...inputs, path]), /Backend\/admin source/, path);
  }
});

const cache = resolve('.cache');
mkdirSync(cache, { recursive: true });
const temporary = mkdtempSync(join(cache, 'distribution-test-'));
test.after(() => {
  assert.ok(within(cache, temporary) && basename(temporary).startsWith('distribution-test-'));
  rmSync(temporary, { recursive: true });
});

test('source archive hashing handles multiple chunks and an incomplete final chunk', () => {
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 0x5a);
  bytes[1024 * 1024] = 0x21;
  bytes[bytes.length - 1] = 0x7f;
  const path = join(temporary, 'source-hash.bin');
  writeFileSync(path, bytes);
  assert.equal(hashSourceFile(path), createHash('sha256').update(bytes).digest('hex'));
  writeFileSync(path, '');
  assert.equal(hashSourceFile(path), createHash('sha256').digest('hex'));
});

function fixture(name, code, config = { serverUrl: '' }) {
  const directory = join(temporary, name);
  mkdirSync(join(directory, 'assets'), { recursive: true });
  mkdirSync(join(directory, 'branding'));
  writeFileSync(join(directory, 'index.html'), '<script src="/assets/index.js"></script>');
  writeFileSync(join(directory, 'client-config.json'), JSON.stringify(config));
  writeFileSync(join(directory, 'assets/index.js'), code);
  writeFileSync(join(directory, 'branding/overpitted-icon.png'), 'fixture');
  writeFileSync(join(directory, 'branding/overpitted-tire.svg'), '<svg/>');
  return directory;
}

test('desktop collection rejects accidentally shipping the web administration graph', () => {
  assert.throws(() => collectClient(fixture('admin', 'fetch("/admin/redeem-codes")')), /Administration code/);
  assert.equal(collectClient(fixture('player', 'console.log("player")')).included.length, 5);
});

test('client configuration cannot carry private credentials or extra keys', () => {
  assert.throws(() => collectClient(fixture('password', '', { serverUrl: 'https://user:secret@example.com' })), /credentials/);
  assert.throws(() => collectClient(fixture('key', '', { serverUrl: '', adminKey: 'secret' })), /only a public/);
});

test('real ZIP enumeration keeps files and ignores directory records', () => {
  const directory = join(temporary, 'zip');
  mkdirSync(join(directory, 'OverPitted'), { recursive: true });
  writeFileSync(join(directory, 'OverPitted/fixture.txt'), 'release fixture');
  const archive = join(directory, 'fixture.zip');
  const packed = spawnSync('7z', ['a', '-tzip', '-bso0', '-bsp0', archive, 'OverPitted'], { cwd: directory, encoding: 'utf8', windowsHide: true });
  assert.equal(packed.status, 0, packed.stderr || packed.error?.message);
  const listed = spawnSync('7z', ['l', '-slt', '-ba', archive], { encoding: 'utf8', windowsHide: true });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(zipFileEntries(listed.stdout), ['OverPitted/fixture.txt']);
  assert.ok(readFileSync(archive).subarray(0, 2).equals(Buffer.from('PK')));
});

test('ASAR writer closes before immediate synchronous 7-Zip archive operation', async () => {
  const directory = join(temporary, 'asar-close');
  const source = join(directory, 'source');
  mkdirSync(source, { recursive: true });
  const bytes = Buffer.alloc(1024 * 1024, 0x5a);
  writeFileSync(join(source, 'fixture.bin'), bytes);
  const archive = join(directory, 'app.asar');
  await createAsarClosed(source, archive);
  auditAsar(archive, new Map([['fixture.bin', { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }]]));
  const zip = join(directory, 'asar.zip');
  const packed = spawnSync('7z', ['a', '-tzip', '-bso0', '-bsp0', zip, archive], { cwd: directory, encoding: 'utf8', windowsHide: true });
  assert.equal(packed.status, 0, packed.stderr || packed.stdout || packed.error?.message);
  const checked = spawnSync('7z', ['t', '-bso0', '-bsp0', zip], { encoding: 'utf8', windowsHide: true });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
});
