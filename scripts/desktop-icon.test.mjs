import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { brandExecutable, verifyAppIcon } from './set-app-icon.mjs';

const require = createRequire(import.meta.url);
const { Data, NtExecutable, NtExecutableResource } = createRequire(require.resolve('electron-builder/package.json'))('resedit');
const sourceExecutable = resolve('node_modules/electron/dist/electron.exe');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function png(size) {
  const crc = bytes => {
    let value = 0xffffffff;
    for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value >>> 1 ^ (value & 1 ? 0xedb88320 : 0); }
    return (value ^ 0xffffffff) >>> 0;
  };
  const chunk = (name, bytes) => {
    const kind = Buffer.from(name), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length); checksum.writeUInt32BE(crc(Buffer.concat([kind, bytes])));
    return Buffer.concat([length, kind, bytes, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const offset = y * (size * 4 + 1) + 1 + x * 4;
    pixels.set([239, 89, 153, 255], offset);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'overpitted-icon-test-'));
  const targetExecutable = join(directory, 'OverPitted.exe'), iconPath = join(directory, 'brand.ico');
  t.after(() => { rmSync(targetExecutable, { force: true }); rmSync(iconPath, { force: true }); rmdirSync(directory); });
  const icon = new Data.IconFile();
  icon.icons = [16, 24, 32, 48, 64, 128, 256].map(size => ({ data: new Data.RawIconItem(png(size), size, size, 32) }));
  writeFileSync(iconPath, Buffer.from(icon.generate()));
  return { sourceExecutable, targetExecutable, iconPath, version: '1.8.0', productName: 'OverPitted' };
}

test('branding changes only the release copy resources and embeds every exact ICO frame and product version', t => {
  const options = fixture(t);
  writeFileSync(options.targetExecutable, Buffer.from('previous release copy'));
  const before = readFileSync(sourceExecutable), originalHash = hash(before);
  const original = NtExecutable.from(before, { ignoreCert: true });
  const codeSections = original.getAllSections().filter(section => section.info.name !== '.rsrc').map(section => [section.info.name, hash(Buffer.from(section.data ?? new ArrayBuffer(0)))]);
  const unrelatedResources = NtExecutableResource.from(original).entries.filter(entry => ![3, 14, 16].includes(entry.type)).map(entry => [entry.type, entry.id, entry.lang, hash(Buffer.from(entry.bin))]);
  const result = brandExecutable(options);
  assert.equal(result.productName, 'OverPitted'); assert.equal(result.version, '1.8.0.0');
  assert.deepEqual(result.iconSizes, [16, 24, 32, 48, 64, 128, 256]); assert.ok(result.iconGroups > 0);
  assert.notEqual(result.sha256, originalHash);
  assert.equal(hash(readFileSync(sourceExecutable)), originalHash, 'the installed Electron runtime must not be modified');
  const output = NtExecutable.from(readFileSync(options.targetExecutable), { ignoreCert: true });
  assert.equal(output.is32bit(), original.is32bit());
  assert.equal(output.getImageBase(), original.getImageBase());
  assert.equal(output.newHeader.optionalHeader.addressOfEntryPoint, original.newHeader.optionalHeader.addressOfEntryPoint);
  assert.deepEqual(output.getAllSections().filter(section => section.info.name !== '.rsrc').map(section => [section.info.name, hash(Buffer.from(section.data ?? new ArrayBuffer(0)))]), codeSections);
  assert.deepEqual(NtExecutableResource.from(output).entries.filter(entry => ![3, 14, 16].includes(entry.type)).map(entry => [entry.type, entry.id, entry.lang, hash(Buffer.from(entry.bin))]), unrelatedResources);
  assert.deepEqual(verifyAppIcon({ ...options, executablePath: options.targetExecutable }), result);
  assert.throws(() => verifyAppIcon({ ...options, executablePath: sourceExecutable }), /icon|version|product/);
  assert.throws(() => verifyAppIcon({ ...options, executablePath: options.targetExecutable, version: '9.9.9' }), /version/);
});

test('invalid icon or version never replaces an existing release executable', t => {
  const options = fixture(t), untouched = Buffer.from('existing release');
  writeFileSync(options.targetExecutable, untouched);
  assert.throws(() => brandExecutable({ ...options, version: 'invalid' }), /version/);
  assert.deepEqual(readFileSync(options.targetExecutable), untouched);
  writeFileSync(options.iconPath, Buffer.from('invalid icon'));
  assert.throws(() => brandExecutable(options), /ICO/);
  assert.deepEqual(readFileSync(options.targetExecutable), untouched);
});

test('branding the original runtime in place is rejected before any write', () => {
  assert.throws(() => brandExecutable({ sourceExecutable, targetExecutable: sourceExecutable, iconPath: 'unused.ico', version: '1.8.0' }), /separate release copy|aliases the source/);
});
