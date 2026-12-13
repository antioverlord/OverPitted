import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inventorySource } from './package-source.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(root, '.cache');
mkdirSync(cache, { recursive: true });
const temporary = mkdtempSync(join(cache, 'source-card-assets-test-'));
const project = join(temporary, 'project');
mkdirSync(project);
test.after(() => {
  const withinCache = relative(cache, temporary);
  assert.ok(withinCache && !isAbsolute(withinCache) && !withinCache.startsWith('..' + sep) && withinCache !== '..'
    && basename(temporary).startsWith('source-card-assets-test-'));
  rmSync(temporary, { recursive: true });
});

// Exercise the production inventory and archive functions in an isolated tiny
// project. Never add fixtures to the real card library or recompress its images.
for (const path of inventorySource().files) {
  const target = join(project, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, '');
}
for (const directory of ['src', 'electron', 'plugins', 'public', 'server', 'scripts']) {
  mkdirSync(join(project, directory), { recursive: true });
}
for (const path of ['scripts/package-source.mjs', 'scripts/release-assets.mjs', '.gitignore']) {
  copyFileSync(join(root, path), join(project, path));
}
writeFileSync(join(project, 'package.json'), JSON.stringify({ version: '1.0.0', type: 'module' }));
const images = ['public/cards/card.webp', 'public/cards/nested/card.png', 'public/cards/nested/card.jpg',
  'public/cards/nested/card.jpeg', 'public/cards/nested/card.gif', 'public/cards/nested/card.avif',
  'public/cards/nested/UPPER.WEBP', 'public/cards/nested/mixed.JpEg'];
const retained = ['public/cards/SOURCES.md', 'public/cards/nested/README.txt', 'public/cards/nested/metadata.json',
  'public/cards/nested/icon.svg', 'public/cards/nested/other.bin', 'public/cards/nested/SOURCES.png.md', 'public/branding/outside-card.png',
  'public/card-assets-manifest.json'];
for (const path of [...images, ...retained]) {
  const target = join(project, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, path.endsWith('card-assets-manifest.json') ? '{"revision":"fixture"}' : 'fixture bytes');
}
const fixture = await import(pathToFileURL(join(project, 'scripts/package-source.mjs')).href);
const lean = fixture.inventorySource();
const complete = fixture.inventorySource({ includeCardAssets: true });
const sorted = values => [...values].sort();
function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: project, encoding: 'utf8', windowsHide: true,
    maxBuffer: 16 * 1024 ** 2, ...options });
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
  return result.stdout;
}

test('source archives omit only card raster images by default and preserve source notes and manifest', () => {
  assert.deepEqual(fixture.inventorySource({ includeCardAssets: false }), lean);
  for (const path of images) {
    assert.ok(!lean.files.includes(path), path);
    assert.ok(lean.excluded.includes(path), path);
  }
  for (const path of retained) assert.ok(lean.files.includes(path), path);
  assert.ok(lean.files.includes('docs/card-assets.md'));
});

test('explicit card asset inclusion restores every omitted image and leaves other contents unchanged', () => {
  assert.deepEqual(sorted(complete.files.filter(path => !lean.files.includes(path))), sorted(images));
  assert.deepEqual(sorted(lean.excluded.filter(path => !complete.excluded.includes(path))), sorted(images));
  assert.ok(lean.files.every(path => complete.files.includes(path)));
  assert.equal(complete.bytes - lean.bytes, images.reduce((sum, path) => sum + statSync(join(project, path)).size, 0));
});

test('Git ignores card raster images at any depth but retains notes, manifest and unrelated images', () => {
  const gitProject = join(temporary, 'git-fixture');
  mkdirSync(gitProject);
  copyFileSync(join(root, '.gitignore'), join(gitProject, '.gitignore'));
  run('git', ['init', '--quiet', gitProject]);
  const ignored = run('git', ['check-ignore', '--no-index', '--stdin'], {
    cwd: gitProject, input: [...images, ...retained].join('\n') + '\n',
  }).trim().split(/\r?\n/);
  assert.deepEqual(sorted(ignored), sorted(images));
});

test('inventory CLI honors --include-card-assets without packaging the real library', () => {
  const script = join(project, 'scripts/package-source.mjs');
  const defaultInventory = JSON.parse(run(process.execPath, [script, '--inventory']));
  const fullInventory = JSON.parse(run(process.execPath, [script, '--inventory', '--include-card-assets']));
  assert.deepEqual(defaultInventory, lean);
  assert.deepEqual(fullInventory, complete);
});

test('actual default and full source ZIPs retain matching contents and restoration instructions', () => {
  for (const includeCardAssets of [false, true]) {
    const output = join(temporary, includeCardAssets ? 'full-output' : 'default-output');
    mkdirSync(output);
    const args = [join(project, 'scripts/package-source.mjs'), '--output-root', output, '--zip-bin', '7z'];
    if (includeCardAssets) args.push('--include-card-assets');
    const report = JSON.parse(run(process.execPath, args));
    assert.ok(readFileSync(report.zip).subarray(0, 2).equals(Buffer.from('PK')));
    const manifest = readFileSync(join(report.source, 'SOURCE-MANIFEST.sha256'), 'utf8');
    const paths = new Set(manifest.trim().split(/\r?\n/).map(line => line.slice(66)));
    for (const path of retained) assert.ok(paths.has(path), path);
    for (const path of images) assert.equal(paths.has(path), includeCardAssets, path);
    const notes = readFileSync(join(report.source, 'SOURCE-ARCHIVE-NOTES.md'), 'utf8');
    assert.match(notes, /pnpm assets:restore/);
    assert.match(notes, /public\/card-assets-manifest\.json/);
    assert.match(notes, /public\/cards/);
    assert.match(notes, /pnpm pack:cards --baseline/);
    assert.equal(notes.includes('默认源码归档不包含'), !includeCardAssets);
    assert.equal(notes.includes('已包含本地 public/cards 中的卡图'), includeCardAssets);
    const deployment = readFileSync(join(report.source, 'docs/ubuntu-deploy.md'), 'utf8');
    assert.match(deployment, /pnpm pack:server --include-card-assets/);
    assert.match(deployment, /tar -xzf "\$card_archive" -C "\$deployment_dir"/);
    assert.match(deployment, /复用服务器已有卡图/);
  }
});
