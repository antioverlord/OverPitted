import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, relative, sep } from 'node:path';
import { inventoryCardAssets, changedCardAssets, packCardAssets, restoreCardAssets, writeManifest, assertCatalogAssets } from './card-assets.mjs';
import { verifyCardAssets } from '../server/lib/card-assets.mjs';
import { cardAssets } from '../plugins/card-assets.mjs';

const cache = resolve('.cache');
await mkdir(cache, { recursive: true });
const fixture = await mkdtemp(join(cache, 'card-pack-test-'));
test.after(async () => {
  const path = relative(cache, fixture);
  assert.ok(path && !path.startsWith('..' + sep) && path !== '..');
  await rm(fixture, { recursive: true });
});
async function createFiles(name, entries) {
  const directory = join(fixture, name);
  for (const [path, value] of Object.entries(entries)) {
    await mkdir(join(directory, path, '..'), { recursive: true });
    await writeFile(join(directory, path), value);
  }
  return directory;
}
test('manifest changes detect new and rewritten bytes, without depending on mtime', async () => {
  const dir = await createFiles('diff', { 'topps/a.webp': 'aaa', 'topps/b.webp': 'bbb', 'SOURCES.md': 'provenance' });
  const first = await inventoryCardAssets(dir);
  assert.equal(first.files.length, 3);
  assert.deepEqual(changedCardAssets(first, first), []);
  await writeFile(join(dir, 'topps/a.webp'), 'ccc');
  await writeFile(join(dir, 'topps/c.webp'), 'ddd');
  const second = await inventoryCardAssets(dir);
  assert.notEqual(first.revision, second.revision);
  assert.deepEqual(changedCardAssets(second, first).map(file => file.path), ['topps/a.webp', 'topps/c.webp']);
});
test('real full and delta archives restore identical assets; bad or incomplete delta fails before writing', async () => {
  const dir = await createFiles('library', { 'topps/a.webp': 'first-card', 'topps/b.webp': 'second-card', 'SOURCES.md': 'source' });
  const baseline = await inventoryCardAssets(dir);
  const outputDir = join(fixture, 'archives');
  const full = await packCardAssets({ cardsDir: dir, manifest: baseline, outputDir });
  const extracted = join(fixture, 'full');
  await mkdir(extracted);
  execFileSync('tar', ['-xzf', full.archive, '-C', extracted], { windowsHide: true });
  const dest = join(fixture, 'restored');
  await restoreCardAssets(join(extracted, 'overpitted/card-assets'), dest);
  await verifyCardAssets(baseline, [dest]);
  await assert.rejects(packCardAssets({ cardsDir: dir, manifest: baseline, outputDir }), /overwrite/);
  await writeFile(join(dir, 'topps/a.webp'), 'changed-card');
  await writeFile(join(dir, 'topps/c.webp'), 'new-card');
  const updated = await inventoryCardAssets(dir);
  const delta = await packCardAssets({ cardsDir: dir, manifest: updated, baseline, outputDir });
  assert.equal(delta.files, 2);
  const deltaExtract = join(fixture, 'delta');
  await mkdir(deltaExtract);
  execFileSync('tar', ['-xzf', delta.archive, '-C', deltaExtract], { windowsHide: true });
  const deltaSource = join(deltaExtract, 'overpitted/card-assets');
  assert.equal(existsSync(join(deltaSource, 'cards/topps/b.webp')), false);
  await assert.rejects(restoreCardAssets(deltaSource, join(fixture, 'empty')), /Missing card asset/);
  assert.equal(existsSync(join(fixture, 'empty')), false);
  await writeFile(join(deltaSource, 'cards/topps/a.webp'), 'broken');
  await assert.rejects(restoreCardAssets(deltaSource, dest), /mismatch/);
  assert.equal(await readFile(join(dest, 'topps/a.webp'), 'utf8'), 'first-card');
  await copyFile(join(dir, 'topps/a.webp'), join(deltaSource, 'cards/topps/a.webp'));
  await restoreCardAssets(deltaSource, dest);
  await verifyCardAssets(updated, [dest]);
  assert.equal((await packCardAssets({ cardsDir: dir, manifest: updated, baseline: updated, outputDir })).uploadFiles.length, 0);
});
test('catalog validation catches missing references and ignores remote artwork', async () => {
  const directory = await createFiles('catalog-assets', { 'a.webp': 'a' });
  const manifest = await inventoryCardAssets(directory);
  const catalog = join(fixture, 'catalog.json');
  await writeFile(catalog, JSON.stringify([{ image: '/cards/a.webp' }, { image: 'https://example.com/a.webp' }]));
  await assertCatalogAssets(manifest, catalog);
  await writeFile(catalog, JSON.stringify([{ image: '/cards/missing.webp' }]));
  await assert.rejects(assertCatalogAssets(manifest, catalog), /missing 1 catalog/);
});
test('desktop builds preserve originals and small files and repair damaged WebP cache entries', async () => {
  const project = await createFiles('desktop', {
    'public/cards/effects/SOURCES.md': 'credit',
    'public/cards/topps/small.webp': 'small file copied verbatim',
    'src/data/topps-cards.json': JSON.stringify([{ image: '/cards/topps/large.webp' }]),
  });
  const scripts = join(project, 'scripts');
  await mkdir(scripts);
  await copyFile(resolve('scripts/desktop-cards.py'), join(scripts, 'desktop-cards.py'));
  const publicDir = join(project, 'public');
  const cards = join(publicDir, 'cards');
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
  execFileSync(python, ['-c', `from PIL import Image
import sys
Image.effect_noise((1600, 1000), 50).save(sys.argv[1], 'WEBP', quality=95)`, join(cards, 'topps/large.webp')], { windowsHide: true });
  const original = await inventoryCardAssets(cards);
  await writeManifest(original, join(publicDir, 'card-assets-manifest.json'));
  const plugin = cardAssets();
  plugin.configResolved({ root: project, publicDir, command: 'build', mode: 'desktop', build: { outDir: 'dist' } });
  await plugin.buildStart();
  await plugin.writeBundle();
  const output = join(project, 'dist/cards');
  const compressed = await inventoryCardAssets(output);
  assert.ok(compressed.totalBytes < original.totalBytes);
  assert.deepEqual(changedCardAssets(compressed, original).map(file => file.path), ['topps/large.webp']);
  assert.deepEqual(JSON.parse(await readFile(join(project, 'dist/card-assets-manifest.json'), 'utf8')), compressed);
  const cacheDir = join(project, '.cache/desktop-cards');
  const source = original.files.find(file => file.path === 'topps/large.webp');
  const cached = join(cacheDir, (await readdir(cacheDir))[0], source.sha256 + '.webp');
  await writeFile(cached, 'corrupt');
  await plugin.writeBundle();
  await verifyCardAssets(compressed, [output]);
  await verifyCardAssets(original, [cards]);
});

test('server build works without local card images and excludes the entire card directory', async () => {
  const project = await createFiles('build', { 'public/cards/topps/a.webp': 'fixture', 'public/cards/SOURCES.md': 'notes',
    'public/client-config.json': '{}', 'public/branding/icon.svg': '<svg/>', 'src/data/topps-cards.json': JSON.stringify([{ image: '/cards/topps/a.webp' }]) });
  const manifest = await inventoryCardAssets(join(project, 'public/cards'));
  await writeManifest(manifest, join(project, 'public/card-assets-manifest.json'));
  const plugin = cardAssets();
  plugin.configResolved({ root: project, command: 'build', mode: 'server', publicDir: join(project, 'public'), build: { outDir: 'dist' } });
  await plugin.buildStart();
  plugin.writeBundle();
  assert.equal(existsSync(join(project, 'dist/cards')), false);
  assert.equal(existsSync(join(project, 'dist/client-config.json')), true);
  assert.equal(existsSync(join(project, 'dist/branding/icon.svg')), true);
  assert.equal(existsSync(join(project, 'dist/card-assets-manifest.json')), true);
  await rm(join(project, 'public/cards'), { recursive: true });
  await plugin.buildStart();
  const offline = cardAssets();
  offline.configResolved({ root: project, command: 'build', mode: 'desktop', publicDir: join(project, 'public') });
  await assert.rejects(offline.buildStart(), /Missing card asset/);
});
