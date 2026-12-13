/** Keep card artwork outside Git and ship only changed files between asset manifests. */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readCardAssetManifest, validateCardAssetManifest, verifyCardAssets } from '../server/lib/card-assets.mjs';
import { prepareReleaseAssets } from './release-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultCards = resolve(root, 'public/cards');
const defaultManifest = resolve(root, 'public/card-assets-manifest.json');
const slash = path => path.replaceAll('\\', '/');
export async function hashAsset(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
export function manifestFor(files) {
  files = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return validateCardAssetManifest({ schemaVersion: 1, files,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    revision: createHash('sha256').update(JSON.stringify(files)).digest('hex') });
}
export async function inventoryCardAssets(directory = defaultCards) {
  const files = [];
  async function walk(path = '') {
    const absolute = join(directory, path);
    if ((await lstat(absolute)).isSymbolicLink()) throw new Error('Card asset symlinks are not supported: ' + path);
    for (const entry of await readdir(absolute, { withFileTypes: true })) {
      const child = slash(join(path, entry.name));
      if (entry.isSymbolicLink()) throw new Error('Card asset symlinks are not supported: ' + child);
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) {
        const before = await lstat(join(directory, child));
        const sha256 = await hashAsset(join(directory, child));
        const after = await lstat(join(directory, child));
        if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('Asset changed during inventory: ' + child);
        files.push({ path: child, bytes: after.size, sha256 });
      }
    }
  }
  await walk();
  if (!files.length) throw new Error('Card asset directory is empty. Restore the full asset pack first.');
  return manifestFor(files);
}
export function changedCardAssets(manifest, baseline) {
  validateCardAssetManifest(manifest);
  if (!baseline) return manifest.files;
  validateCardAssetManifest(baseline);
  const previous = new Map(baseline.files.map(file => [file.path, file]));
  return manifest.files.filter(file => {
    const old = previous.get(file.path);
    return !old || old.bytes !== file.bytes || old.sha256 !== file.sha256;
  });
}
export async function assertCatalogAssets(manifest, catalogPath = resolve(root, 'src/data/topps-cards.json')) {
  const files = new Set(manifest.files.map(file => '/cards/' + file.path));
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
  const cards = Array.isArray(catalog) ? catalog : catalog.cards;
  if (!Array.isArray(cards)) throw new Error('Unknown card catalog shape.');
  const missing = cards.filter(card => card.image?.startsWith('/cards/') && !files.has(card.image));
  if (missing.length) throw new Error('Asset manifest is missing ' + missing.length + ' catalog images (e.g. ' + missing[0].image + '). Restore the full asset pack before generating a manifest.');
}
export async function writeManifest(manifest, path = defaultManifest) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
}
export async function packCardAssets({ cardsDir = defaultCards, manifest, baseline, outputDir = resolve(root, 'release/cards') } = {}) {
  manifest ??= await inventoryCardAssets(cardsDir);
  validateCardAssetManifest(manifest);
  const changed = changedCardAssets(manifest, baseline);
  if (!changed.length) return { revision: manifest.revision, files: 0, bytes: 0, uploadFiles: [], message: 'No card assets changed; no upload is needed.' };
  const name = 'overpitted-cards-' + (baseline ? 'delta-' + baseline.revision.slice(0, 12) + '-' : '') + manifest.revision.slice(0, 12) + '.tar.gz';
  const archive = resolve(outputDir, name);
  for (const path of [archive, archive + '.sha256', archive + '.manifest.json']) if (existsSync(path)) throw new Error('Refusing to overwrite an asset pack: ' + path);
  const stagingRoot = resolve(root, '.cache/card-assets');
  await mkdir(stagingRoot, { recursive: true });
  const stage = await mkdtemp(join(stagingRoot, 'pack-'));
  const pack = join(stage, 'overpitted/card-assets');
  await mkdir(join(pack, 'cards'), { recursive: true });
  for (const file of changed) {
    const target = join(pack, 'cards', file.path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(cardsDir, file.path), target, constants.COPYFILE_FICLONE);
  }
  await verifyCardAssets(manifestFor(changed), [join(pack, 'cards')]);
  await writeManifest(manifest, join(pack, 'manifest.json'));
  await mkdir(outputDir, { recursive: true });
  const stagedArchive = join(stage, name);
  execFileSync('tar', ['-czf', stagedArchive, '-C', stage, 'overpitted'], { stdio: 'inherit', windowsHide: true });
  await copyFile(stagedArchive, archive, constants.COPYFILE_EXCL);
  const release = prepareReleaseAssets(archive);
  await writeFile(archive + '.sha256', release.sha256 + '  ' + name + '\n', { flag: 'wx' });
  await writeFile(archive + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return { archive, revision: manifest.revision, baseline: baseline?.revision ?? null,
    files: changed.length, assetBytes: changed.reduce((sum, file) => sum + file.bytes, 0), bytes: release.bytes,
    uploadFiles: [...release.uploadFiles, archive + '.sha256', archive + '.manifest.json'] };
}
async function rejectSymlinkAncestors(path) {
  for (let current = resolve(path); ; current = dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('Restore destination contains a symlink: ' + current); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) break;
  }
}
export async function restoreCardAssets(source, cardsDir = defaultCards) {
  source = resolve(source); cardsDir = resolve(cardsDir);
  const sourceCards = join(source, 'cards');
  const rel = relative(sourceCards, cardsDir);
  if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) throw new Error('Restore destination must be separate from the asset pack.');
  await rejectSymlinkAncestors(cardsDir);
  const manifest = readCardAssetManifest(join(source, 'manifest.json'));
  // A delta is usable only if the destination already supplies every unchanged asset.
  await verifyCardAssets(manifest, [sourceCards, cardsDir]);
  for (const file of manifest.files) await rejectSymlinkAncestors(join(cardsDir, file.path));
  let copied = 0;
  for (const file of manifest.files) {
    const input = join(sourceCards, file.path);
    if (!existsSync(input)) continue;
    const target = join(cardsDir, file.path);
    await rejectSymlinkAncestors(target);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(input, target);
    copied++;
  }
  await verifyCardAssets(manifest, [cardsDir]);
  return { copied, revision: manifest.revision, cardsDir };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      baseline: { type: 'string' }, 'output-dir': { type: 'string' }, 'cards-dir': { type: 'string' }, manifest: { type: 'string' },
    } });
    const [command, source] = positionals.filter(value => value !== '--');
    const cardsDir = resolve(values['cards-dir'] || defaultCards);
    const manifestPath = resolve(values.manifest || defaultManifest);
    let report;
    if (command === 'manifest' || command === 'pack') {
      const manifest = await inventoryCardAssets(cardsDir);
      await assertCatalogAssets(manifest);
      await writeManifest(manifest, manifestPath);
      report = command === 'manifest' ? { manifest: manifestPath, files: manifest.files.length, bytes: manifest.totalBytes, revision: manifest.revision }
        : await packCardAssets({ cardsDir, manifest, baseline: values.baseline ? readCardAssetManifest(resolve(values.baseline)) : undefined, outputDir: values['output-dir'] });
    } else if (command === 'verify') {
      const manifest = readCardAssetManifest(manifestPath);
      await assertCatalogAssets(manifest);
      await verifyCardAssets(manifest, [cardsDir]);
      report = { verified: manifest.files.length, revision: manifest.revision };
    } else if (command === 'restore' && source) {
      report = await restoreCardAssets(source, cardsDir);
    } else throw new Error('Usage: node scripts/card-assets.mjs manifest|verify|pack [--baseline old-manifest.json] [--output-dir directory] | restore <extracted overpitted/card-assets>');
    console.log(JSON.stringify(report, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
