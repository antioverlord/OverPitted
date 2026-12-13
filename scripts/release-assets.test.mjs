import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MAX_RELEASE_ASSET_BYTES, RELEASE_PART_BYTES, prepareReleaseAssets } from './release-assets.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function fixture(t, name, bytes) {
  const directory = mkdtempSync(join(tmpdir(), 'overpitted-release-assets-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const archive = join(directory, name);
  writeFileSync(archive, bytes);
  return { directory, archive };
}

test('small and empty archives remain unchanged and directly uploadable', t => {
  for (const bytes of [Buffer.alloc(0), Buffer.from('small')]) {
    const { directory, archive } = fixture(t, `small-${bytes.length}.zip`, bytes);
    const report = prepareReleaseAssets(archive, { maxAssetBytes: 6, partBytes: 3 });
    assert.equal(report.split, false);
    assert.equal(report.sha256, hash(bytes));
    assert.deepEqual(report.uploadFiles, [archive]);
    assert.deepEqual(readdirSync(directory), [basename(archive)]);
    assert.deepEqual(readFileSync(archive), bytes);
  }
});

test('the exact asset-size limit is split and binary reassembly matches every byte', t => {
  const bytes = Buffer.from([0, 255, 13, 10, 128, 0, 42, 61, 17]);
  const { archive } = fixture(t, 'edge.tar.gz', bytes);
  const report = prepareReleaseAssets(archive, { maxAssetBytes: bytes.length, partBytes: 4 });
  assert.equal(report.split, true);
  assert.deepEqual(report.parts.map(part => part.bytes), [4, 4, 1]);
  assert.deepEqual(report.parts.map(part => part.filename), ['edge.tar.gz.001', 'edge.tar.gz.002', 'edge.tar.gz.003']);
  const buffers = report.uploadFiles.slice(0, 3).map(path => readFileSync(path));
  assert.deepEqual(Buffer.concat(buffers), bytes);
  assert.deepEqual(readFileSync(archive), bytes);
  assert.equal(report.sha256, hash(bytes));
  report.parts.forEach((part, index) => assert.equal(part.sha256, hash(buffers[index])));
  const manifest = JSON.parse(readFileSync(report.manifest));
  assert.deepEqual(manifest.archive, { filename: 'edge.tar.gz', bytes: bytes.length, sha256: hash(bytes) });
  assert.deepEqual(manifest.parts, report.parts);
  assert.equal(readFileSync(report.checksum, 'utf8'), report.parts.map(part => `${part.sha256}  ${part.filename}\n`).join(''));
  assert.ok(report.uploadFiles.every(path => path !== archive));
  assert.equal(report.uploadFiles.length, 5);
});

test('multiple transfer buffers and an exact part boundary create no empty trailing part', t => {
  const partBytes = 1024 ** 2 + 17;
  const bytes = Buffer.alloc(partBytes * 3);
  for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
  const { archive } = fixture(t, 'chunked.zip', bytes);
  const report = prepareReleaseAssets(archive, { maxAssetBytes: partBytes * 2, partBytes });
  assert.equal(report.parts.length, 3);
  assert.ok(report.parts.every(part => part.bytes === partBytes));
  assert.deepEqual(Buffer.concat(report.uploadFiles.slice(0, 3).map(path => readFileSync(path))), bytes);
});

test('refuses unsafe limits and preserves existing assets without leaving temporary files', t => {
  const { directory, archive } = fixture(t, 'existing.zip', Buffer.from('123456789'));
  assert.equal(MAX_RELEASE_ASSET_BYTES, 2 * 1024 ** 3);
  assert.equal(RELEASE_PART_BYTES, 1500 * 1024 ** 2);
  for (const options of [{ partBytes: 0 }, { partBytes: -1 }, { partBytes: MAX_RELEASE_ASSET_BYTES }, { maxAssetBytes: MAX_RELEASE_ASSET_BYTES + 1 }, { maxAssetBytes: 1 }]) {
    assert.throws(() => prepareReleaseAssets(archive, options), /Part size/);
  }
  const collision = archive + '.002';
  writeFileSync(collision, 'must survive');
  assert.throws(() => prepareReleaseAssets(archive, { maxAssetBytes: 8, partBytes: 4 }), /Refusing to overwrite/);
  assert.equal(readFileSync(collision, 'utf8'), 'must survive');
  assert.deepEqual(readdirSync(directory).sort(), ['existing.zip', 'existing.zip.002']);
});

test('CLI reports a real existing archive without changing its contents', t => {
  const bytes = Buffer.from('existing release');
  const { archive } = fixture(t, 'cli.zip', bytes);
  const result = spawnSync(process.execPath, ['scripts/release-assets.mjs', '--archive', archive], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).uploadFiles, [archive]);
  assert.deepEqual(readFileSync(archive), bytes);
});

test('7-Zip opens the first raw ZIP part and extracts the original file', t => {
  const { directory, archive } = fixture(t, 'archive.zip', Buffer.alloc(0));
  rmSync(archive);
  const bytes = Buffer.from(Array.from({ length: 8193 }, (_, index) => index % 251));
  writeFileSync(join(directory, 'fixture.bin'), bytes);
  const packed = spawnSync('7z', ['a', '-tzip', '-mx=0', '-bso0', '-bsp0', archive, 'fixture.bin'], { cwd: directory, encoding: 'utf8', windowsHide: true });
  assert.equal(packed.status, 0, packed.stderr || packed.error?.message);
  const report = prepareReleaseAssets(archive, { maxAssetBytes: 8192, partBytes: 4096 });
  assert.equal(report.split, true);
  const extracted = spawnSync('7z', ['x', '-so', report.uploadFiles[0], 'fixture.bin'], { windowsHide: true });
  assert.equal(extracted.status, 0, extracted.stderr?.toString() || extracted.error?.message);
  assert.deepEqual(extracted.stdout, bytes);
});
