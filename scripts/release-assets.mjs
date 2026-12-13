/** Preserve archive bytes while keeping each GitHub release attachment below 2 GiB. */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const MAX_RELEASE_ASSET_BYTES = 2 * 1024 ** 3;
export const RELEASE_PART_BYTES = 1500 * 1024 ** 2;
const BUFFER_BYTES = 1024 ** 2;
const digest = () => createHash('sha256');

function hashFiles(paths) {
  const hash = digest(), buffer = Buffer.allocUnsafe(BUFFER_BYTES);
  for (const path of paths) {
    const file = openSync(path, 'r');
    try {
      let bytes;
      while ((bytes = readSync(file, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytes));
    } finally { closeSync(file); }
  }
  return hash.digest('hex');
}

/** Bounded I/O: even multi-gigabyte archives use only one 1 MiB transfer buffer. */
export function prepareReleaseAssets(archive, { outputDirectory, maxAssetBytes = MAX_RELEASE_ASSET_BYTES, partBytes = RELEASE_PART_BYTES } = {}) {
  if (!Number.isSafeInteger(maxAssetBytes) || maxAssetBytes < 2 || maxAssetBytes > MAX_RELEASE_ASSET_BYTES
    || !Number.isSafeInteger(partBytes) || partBytes < 1 || partBytes >= maxAssetBytes) {
    throw new Error('Part size must be positive and strictly below the release asset limit (at most 2 GiB).');
  }
  archive = resolve(archive);
  const initial = lstatSync(archive);
  if (!initial.isFile() || initial.isSymbolicLink()) throw new Error('Release archive must be a regular file.');
  const name = basename(archive);
  if (/[\r\n\\]/.test(name)) throw new Error('Archive filename is not safe for a SHA256 checksum list.');
  if (initial.size < maxAssetBytes) {
    return { archive, bytes: initial.size, sha256: hashFiles([archive]), split: false, uploadFiles: [archive] };
  }
  const destination = realpathSync(resolve(outputDirectory ?? dirname(archive)));
  if (!statSync(destination).isDirectory()) throw new Error('Release output directory must exist.');
  const count = Math.ceil(initial.size / partBytes), digits = Math.max(3, String(count).length);
  const names = Array.from({ length: count }, (_, index) => `${name}.${String(index + 1).padStart(digits, '0')}`);
  const checksumName = `${name}.parts.sha256`, manifestName = `${name}.parts.json`;
  const uploadNames = [...names, checksumName, manifestName];
  for (const entry of uploadNames) if (existsSync(join(destination, entry))) throw new Error(`Refusing to overwrite a release asset: ${join(destination, entry)}`);
  const stage = join(destination, `.${name}.parts-${randomUUID()}.tmp`);
  mkdirSync(stage);
  const published = [];
  try {
    const source = openSync(archive, 'r'), buffer = Buffer.allocUnsafe(BUFFER_BYTES), originalHash = digest(), parts = [];
    let total = 0;
    try {
      for (const filename of names) {
        const target = openSync(join(stage, filename), 'wx'), partHash = digest();
        let bytes = 0;
        try {
          while (bytes < partBytes && total < initial.size) {
            const length = readSync(source, buffer, 0, Math.min(buffer.length, partBytes - bytes, initial.size - total), null);
            if (length === 0) throw new Error('Release archive changed while splitting.');
            let written = 0;
            while (written < length) {
              const size = writeSync(target, buffer, written, length - written);
              if (size === 0) throw new Error('Release part write made no progress.');
              written += size;
            }
            const chunk = buffer.subarray(0, length);
            originalHash.update(chunk); partHash.update(chunk);
            bytes += length; total += length;
          }
        } finally { closeSync(target); }
        if (bytes <= 0 || bytes >= maxAssetBytes) throw new Error('Release part violates the asset size limit.');
        parts.push({ filename, bytes, sha256: partHash.digest('hex') });
      }
    } finally { closeSync(source); }
    const current = statSync(archive);
    if (total !== initial.size || current.size !== initial.size || current.mtimeMs !== initial.mtimeMs) throw new Error('Release archive changed while splitting.');
    const sha256 = originalHash.digest('hex');
    if (hashFiles(names.map(entry => join(stage, entry))) !== sha256) throw new Error('Recombined release parts do not match the original archive SHA256.');
    const manifest = {
      format: 'overpitted-archive-parts-v1',
      archive: { filename: name, bytes: total, sha256 },
      partBytes, parts,
      reassembly: 'Concatenate every part in the listed order as binary data, verify the original archive SHA256, then extract the archive.',
    };
    writeFileSync(join(stage, checksumName), parts.map(part => `${part.sha256}  ${part.filename}\n`).join(''), { flag: 'wx' });
    writeFileSync(join(stage, manifestName), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    for (const entry of uploadNames) {
      const target = join(destination, entry);
      linkSync(join(stage, entry), target); // Exclusive publication: existing files are never replaced.
      published.push(target);
    }
    return { archive, bytes: total, sha256, split: true, parts, checksum: join(destination, checksumName), manifest: join(destination, manifestName), uploadFiles: published };
  } catch (error) {
    for (const path of published) rmSync(path);
    throw error;
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { archive: { type: 'string' }, 'output-dir': { type: 'string' } } });
    if (!values.archive) throw new Error('Usage: node scripts/release-assets.mjs --archive <archive> [--output-dir <existing directory>]');
    console.log(JSON.stringify(prepareReleaseAssets(values.archive, { outputDirectory: values['output-dir'] }), null, 2));
  } catch (error) { console.error(error.stack ?? error); process.exitCode = 1; }
}
