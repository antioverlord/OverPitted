import { createReadStream, lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function assetPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || /[\x00-\x1f:]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid card asset path: ${String(value)}`);
  }
  return value;
}

export function validateCardAssetManifest(value) {
  if (!value || value.schemaVersion !== 1 || !Array.isArray(value.files)) throw new Error('Invalid card asset manifest format.');
  let previous = '', bytes = 0;
  for (const entry of value.files) {
    const path = assetPath(entry?.path);
    if (path <= previous || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error(`Invalid or unordered card asset entry: ${path}`);
    }
    previous = path;
    bytes += entry.bytes;
  }
  const revision = createHash('sha256').update(JSON.stringify(value.files)).digest('hex');
  if (!Number.isSafeInteger(bytes) || value.totalBytes !== bytes || value.revision !== revision) {
    throw new Error('Card asset manifest size or revision does not match its entries.');
  }
  return value;
}

export function readCardAssetManifest(path) {
  return validateCardAssetManifest(JSON.parse(readFileSync(path, 'utf8')));
}

/** The first existing file wins. Reject links instead of exposing files outside the card library. */
export function resolveCardAsset(path, directories) {
  const segments = assetPath(path).split('/');
  for (const directory of directories) {
    let target = resolve(directory), missing = false;
    for (const [index, segment] of ['', ...segments].entries()) {
      if (segment) target = resolve(target, segment);
      let stats;
      try { stats = lstatSync(target); } catch (error) {
        if (error.code === 'ENOENT') { missing = true; break; }
        throw error;
      }
      if (stats.isSymbolicLink() || (index < segments.length ? !stats.isDirectory() : !stats.isFile())) {
        throw new Error(`Card asset must be a regular file inside its directory: ${target}`);
      }
    }
    if (!missing) return target;
  }
  return undefined;
}

export async function verifyCardAssets(manifest, directories) {
  validateCardAssetManifest(manifest);
  if (!Array.isArray(directories) || !directories.length) throw new Error('Provide at least one card asset directory.');
  for (const entry of manifest.files) {
    const file = resolveCardAsset(entry.path, directories);
    if (!file) throw new Error(`Missing card asset: ${entry.path}. Extract the matching full or incremental card resource pack beside the server package before installing.`);
    if (lstatSync(file).size !== entry.bytes) throw new Error(`Card asset size mismatch: ${entry.path}`);
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    if (digest.digest('hex') !== entry.sha256) throw new Error(`Card asset SHA256 mismatch: ${entry.path}`);
  }
  return { files: manifest.files.length, totalBytes: manifest.totalBytes, revision: manifest.revision };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, manifestPath, ...directories] = process.argv.slice(2);
    if (command !== 'verify' || !manifestPath || !directories.length) throw new Error('Usage: node server/lib/card-assets.mjs verify <manifest.json> <cards-directory> [fallback-directory ...]');
    const result = await verifyCardAssets(readCardAssetManifest(manifestPath), directories);
    console.log(`Verified ${result.files} card assets (${result.totalBytes} bytes), revision ${result.revision}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
