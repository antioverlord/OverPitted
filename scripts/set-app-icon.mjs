/** Brand a release copy of Electron with local Windows icon and version resources. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// electron-builder already pins resedit in its dependency tree; no native tool or download is needed.
const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
const { Data, NtExecutable, NtExecutableResource, Resource } = builderRequire('resedit');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function versionParts(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)) throw new Error('A numeric three- or four-part application version is required.');
  const parts = version.split('.').map(Number);
  if (parts.some(value => value > 65535)) throw new Error('Windows version components must be at most 65535.');
  return [...parts, ...Array(4 - parts.length).fill(0)];
}

function readIcon(iconPath) {
  const bytes = readFileSync(iconPath);
  if (bytes.length < 6 || bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) throw new Error('Invalid Windows ICO header.');
  const count = bytes.readUInt16LE(4);
  if (!count || count > 32 || bytes.length < 6 + count * 16) throw new Error('Invalid Windows ICO directory.');
  const frames = Array.from({ length: count }, (_, index) => {
    const position = 6 + index * 16;
    const width = bytes[position] || 256, height = bytes[position + 1] || 256;
    const length = bytes.readUInt32LE(position + 8), offset = bytes.readUInt32LE(position + 12);
    if (!length || offset < 6 + count * 16 || offset + length > bytes.length) throw new Error('Truncated Windows ICO image.');
    return { width, height, sha256: digest(bytes.subarray(offset, offset + length)) };
  });
  for (const size of [16, 32, 48, 256]) {
    if (!frames.some(frame => frame.width === size && frame.height === size)) throw new Error(`The application icon is missing its ${size}px image.`);
  }
  const icon = Data.IconFile.from(bytes);
  if (icon.icons.length !== count) throw new Error('Windows ICO image count does not match its directory.');
  return { frames, icons: icon.icons.map(item => item.data) };
}

function inspect(bytes, icon, version, productName, executableName) {
  const executable = NtExecutable.from(bytes, { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!groups.length) throw new Error('Executable has no application icon resource.');
  const expected = icon.frames.map(frame => `${frame.width}:${frame.height}:${frame.sha256}`).sort();
  for (const group of groups) {
    const actual = group.icons.map(frame => {
      const image = resources.entries.find(entry => entry.type === 3 && entry.id === frame.iconID && entry.lang === group.lang);
      if (!image || image.bin.byteLength !== frame.dataSize) throw new Error('Executable icon resource is missing or truncated.');
      return `${frame.width || 256}:${frame.height || 256}:${digest(Buffer.from(image.bin))}`;
    }).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Executable icon pixels or dimensions do not match the branding ICO.');
  }
  const parts = versionParts(version);
  const normalizedVersion = parts.join('.');
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (!versions.length) throw new Error('Executable has no version resource.');
  for (const info of versions) {
    const fixed = info.fixedInfo;
    const high = (parts[0] * 65536 + parts[1]) >>> 0, low = (parts[2] * 65536 + parts[3]) >>> 0;
    if ((fixed.fileVersionMS >>> 0) !== high || (fixed.fileVersionLS >>> 0) !== low
      || (fixed.productVersionMS >>> 0) !== high || (fixed.productVersionLS >>> 0) !== low) throw new Error('Executable numeric version does not match the application.');
    const languages = info.getAllLanguagesForStringValues();
    if (!languages.length) throw new Error('Executable version strings are missing.');
    for (const language of languages) {
      const values = info.getStringValues(language);
      if (values.ProductName !== productName || values.FileDescription !== productName || values.CompanyName !== productName
        || values.FileVersion !== normalizedVersion || values.ProductVersion !== normalizedVersion
        || values.OriginalFilename !== executableName || values.InternalName !== productName) throw new Error('Executable product/version strings do not match the application.');
    }
  }
  return { productName, version: normalizedVersion, iconGroups: groups.length, iconSizes: icon.frames.map(frame => frame.width).sort((a, b) => a - b), sha256: digest(bytes) };
}

export function verifyAppIcon({ executablePath, iconPath, version, productName = 'OverPitted' }) {
  return inspect(readFileSync(executablePath), readIcon(iconPath), version, productName, basename(executablePath));
}

export function brandExecutable({ sourceExecutable, targetExecutable, iconPath, version, productName = 'OverPitted' }) {
  const source = realpathSync(sourceExecutable), target = resolve(targetExecutable);
  if (source.toLowerCase() === target.toLowerCase()) throw new Error('Branding requires a separate release copy; the source executable must stay untouched.');
  if (existsSync(target)) {
    const sourceStat = statSync(source), targetStat = statSync(target);
    if (realpathSync(target).toLowerCase() === source.toLowerCase() || sourceStat.dev === targetStat.dev && sourceStat.ino === targetStat.ino) {
      throw new Error('The release target aliases the source executable.');
    }
  }
  const parts = versionParts(version);
  const icon = readIcon(iconPath);
  const executable = NtExecutable.from(readFileSync(source), { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  // Preserve existing group IDs/languages so Windows uses the branded icon in every shell context.
  for (const group of groups.length ? groups : [{ id: 1, lang: 1033 }]) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icon.icons);
  }
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  for (const info of versions.length ? versions : [Resource.VersionInfo.createEmpty()]) {
    const languages = info.getAllLanguagesForStringValues();
    for (const language of languages.length ? languages : [{ lang: 1033, codepage: 1200 }]) {
      info.setFileVersion(...parts, Number(language.lang));
      info.setProductVersion(...parts, Number(language.lang));
      info.setStringValues(language, {
        CompanyName: productName, FileDescription: productName, ProductName: productName,
        InternalName: productName, OriginalFilename: basename(target),
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(executable);
  const output = Buffer.from(executable.generate());
  const result = inspect(output, icon, version, productName, basename(target));
  const temporary = `${target}.${process.pid}.branding.part`;
  try {
    writeFileSync(temporary, output, { flag: 'wx' });
    // Read back and verify before publishing; an incomplete write cannot replace a working release copy.
    inspect(readFileSync(temporary), icon, version, productName, basename(target));
    renameSync(temporary, target);
  } finally { rmSync(temporary, { force: true }); }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { verify: { type: 'boolean' }, source: { type: 'string' }, target: { type: 'string' }, icon: { type: 'string' }, version: { type: 'string' } } });
    if (!values.target || !values.icon || !values.version || !values.verify && !values.source) throw new Error('Usage: node scripts/set-app-icon.mjs [--verify | --source SOURCE.exe] --target TARGET.exe --icon ICON.ico --version 1.0.0');
    const result = values.verify
      ? verifyAppIcon({ executablePath: values.target, iconPath: values.icon, version: values.version })
      : brandExecutable({ sourceExecutable: values.source, targetExecutable: values.target, iconPath: values.icon, version: values.version });
    console.log(JSON.stringify(result));
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
