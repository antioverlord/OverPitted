/** Stage an audited player-only ASAR runtime for the installer or portable ZIP. */
import { build } from 'esbuild';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, cpSync, createReadStream, existsSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brandExecutable, verifyAppIcon } from './set-app-icon.mjs';
import { prepareReleaseAssets } from './release-assets.mjs';

export const RUNTIME_FILES = Object.freeze([
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll',
  'electron_wer.dll', 'ffmpeg.dll', 'icudtl.dat', 'LICENSE', 'LICENSES.chromium.html',
  'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader.dll',
  'vk_swiftshader_icd.json', 'vulkan-1.dll',
]);
export const LOCALES = Object.freeze(['en-US.pak', 'zh-CN.pak']);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
const asar = builderRequire('@electron/asar');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
const slash = path => path.replaceAll('\\', '/');
const log = message => console.log(`[distribute] ${message}`);
const mediaExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico', '.m4a', '.wav', '.mp3', '.ogg', '.mp4', '.webm', '.woff', '.woff2', '.ttf']);
const dataDirectories = new Set(['cards', 'circuits', 'drivers', 'flags', 'hall-of-fame', 'patterns', 'predict', 'schedules', 'season-visuals']);
const adminCode = /\/admin\/(?:rounds|users|redeem-codes|cards|media)|RACE CONTROL · ADMIN|后台管理|Admin(?:Page|Users|RedeemCodes|Cards|ImageInput)/;

export function within(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function assertDesktopMainSources(inputs) {
  // Only the two public feed readers are shared with the desktop process.
  const readers = new Set(['f1-news.mjs', 'f1-predict.mjs'].map(name => join(root, 'server/lib', name)));
  for (const path of inputs) {
    if (readers.has(resolve(root, path))) continue;
    if (/(?:^|\/)(?:server|Admin[^/]*)\//i.test(slash(path))) {
      throw new Error(`Backend/admin source entered the Electron main bundle: ${path}`);
    }
  }
}

export function walkFiles(directory) {
  const result = [];
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink() || lstatSync(path).isSymbolicLink()) throw new Error(`Symlinks are not allowed in a release: ${path}`);
    if (entry.isDirectory()) result.push(...walkFiles(path));
    else if (entry.isFile()) result.push(path);
    else throw new Error(`Unsupported release entry: ${path}`);
  }
  return result;
}

export function clientFileAllowed(path, referencedAssets = '') {
  const rel = slash(path);
  if (rel.split('/').some(part => part.startsWith('.') || /^(?:server|admin|node_modules|docs|cache|tests?)$/i.test(part))) return false;
  if (/\.(?:map|md|ts|vue|key|pem|sqlite|sqlite3|db|log)$/i.test(rel) || /(?:^|\/)(?:probe|readme|manifest)(?:[.-]|$)/i.test(rel)) return false;
  if (/F1_tire_Pirelli_PZero_Pink/i.test(rel)) return false; // Unused source reference caught by the broad Pic glob.
  if (rel === 'index.html' || rel === 'client-config.json') return true;
  if (/^live\/platforms\/[a-z]+\.(ico|png)$/.test(rel)) return true;
  if (['branding/overpitted-tire.svg', 'branding/overpitted-icon.png', 'branding/overpitted-icon.ico'].includes(rel)) return true;
  const [directory] = rel.split('/');
  const extension = extname(rel).toLowerCase();
  if (directory === 'assets') {
    if (extension === '.js' || extension === '.css') return true;
    return mediaExtensions.has(extension) && referencedAssets.includes(basename(rel));
  }
  if (extension === '.json') return rel === 'predict/snapshot.json' || /^schedules\/\d{4}\.json$/.test(rel);
  return dataDirectories.has(directory) && mediaExtensions.has(extension);
}

export function collectClient(input) {
  const files = walkFiles(input);
  const text = files.filter(path => /\.(?:js|css|html)$/.test(path)).map(path => readFileSync(path, 'utf8')).join('\n');
  const included = [], excluded = [];
  for (const path of files) {
    const rel = slash(relative(input, path));
    if (!clientFileAllowed(rel, text)) { excluded.push(rel); continue; }
    if (/\.js$/.test(rel) && adminCode.test(readFileSync(path, 'utf8'))) throw new Error(`Administration code found in player build: ${rel}. Build with vite --mode desktop.`);
    included.push({ source: path, path: `dist/${rel}` });
  }
  for (const required of ['index.html', 'client-config.json', 'branding/overpitted-icon.png', 'branding/overpitted-tire.svg']) {
    if (!included.some(file => file.path === `dist/${required}`)) throw new Error(`Missing desktop client file: ${required}`);
  }
  const config = JSON.parse(readFileSync(join(input, 'client-config.json'), 'utf8'));
  if (Object.keys(config).some(key => key !== 'serverUrl') || typeof config.serverUrl !== 'string') throw new Error('client-config.json must contain only a public serverUrl string.');
  if (config.serverUrl) {
    const url = new URL(config.serverUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Public serverUrl must be a server origin without credentials, a path, query parameters or fragments.');
  }
  return { included, excluded, serverUrl: config.serverUrl };
}

function nearestPackage(input) {
  let directory = dirname(realpathSync(input));
  while (within(root, directory)) {
    const path = join(directory, 'package.json');
    if (existsSync(path) && JSON.parse(readFileSync(path, 'utf8')).name) return path;
    directory = dirname(directory);
  }
  return null;
}

function productionPackages(inputs) {
  const packages = new Map();
  // 字体由 CSS 引入，mpegts.js 的发行文件已经合并了运行依赖。
  const mpegts = createRequire(require.resolve('mpegts.js'));
  const bundled = [require.resolve('@fontsource/noto-sans-sc/package.json'), mpegts.resolve('es6-promise/package.json'), mpegts.resolve('events/package.json')];
  for (const input of [...inputs, ...bundled]) {
    if (!slash(input).includes('node_modules/')) continue;
    const path = nearestPackage(resolve(root, input));
    if (path && !packages.has(path)) packages.set(path, JSON.parse(readFileSync(path, 'utf8')));
  }
  return [...packages].sort((a, b) => `${a[1].name}@${a[1].version}`.localeCompare(`${b[1].name}@${b[1].version}`, 'en'));
}

function thirdPartyLicenses(inputs) {
  const sections = ['OverPitted — third-party software licenses\n\nSee THIRD_PARTY_NOTICES.md for software and media credits.\nElectron and Chromium licenses are preserved separately as LICENSE and LICENSES.chromium.html.'];
  sections.push('card-pack-opening\nhttps://github.com/chrisocling/card-pack-opening\n\n' + readFileSync(join(root, 'public/licenses/card-pack-opening.txt'), 'utf8'));
  sections.push(readFileSync(require.resolve('mpegts.js') + '.LICENSE.txt', 'utf8'));
  sections.push('FastF1 — historical team color data\nhttps://github.com/theOehrly/Fast-F1\n\n' + readFileSync(join(root, 'public/third-party/FastF1-LICENSE.txt'), 'utf8'));
  sections.push('circle-flags — circular country flags\nhttps://github.com/HatScripts/circle-flags\n\n' + readFileSync(join(root, 'public/flags/LICENSE.txt'), 'utf8'));
  const packages = productionPackages(inputs);
  for (const [path, info] of packages) {
    const directory = dirname(path);
    const licenses = readdirSync(directory).filter(name => /^(?:licen[cs]e|copying|notice)(?:[.-]|$)/i.test(name) && statSync(join(directory, name)).isFile());
    const header = `${info.name} ${info.version}\nDeclared license: ${typeof info.license === 'string' ? info.license : JSON.stringify(info.license ?? 'See package notices')}`;
    sections.push(`${header}\n\n${licenses.map(name => `${name}\n${readFileSync(join(directory, name), 'utf8')}`).join('\n\n')}`);
  }
  return { text: sections.join('\n\n' + '='.repeat(78) + '\n\n') + '\n', packages: packages.map(([, info]) => ({ name: info.name, version: info.version, license: info.license })) };
}

function archiveFiles(archive) {
  const files = [];
  function visit(entries, prefix = '') {
    for (const [name, entry] of Object.entries(entries)) {
      const path = `${prefix}${name}`;
      if (entry.files) visit(entry.files, `${path}/`);
      else {
        if (entry.link || entry.unpacked) throw new Error(`Unexpected ASAR link/unpacked file: ${path}`);
        files.push(path);
      }
    }
  }
  visit(asar.getRawHeader(archive).header.files);
  return files.sort();
}

export function auditAsar(archive, expected) {
  const files = archiveFiles(archive);
  const expectedFiles = [...expected.keys()].sort();
  if (JSON.stringify(files) !== JSON.stringify(expectedFiles)) throw new Error('ASAR contents differ from the runtime allowlist.');
  for (const path of files) {
    if (digest(asar.extractFile(archive, path.split('/').join(sep))) !== expected.get(path).sha256) throw new Error(`ASAR hash mismatch: ${path}`);
  }
  return files;
}

export async function createAsarClosed(source, archive) {
  // asar 3.4.1 resolves with out.end(), before the returned fs.WriteStream closes.
  // Let its finish/close callbacks run before synchronous audit reads or 7-Zip.
  const output = await asar.createPackageWithOptions(source, archive, { dot: false });
  if (output && typeof output.on === 'function') {
    await finished(output, { cleanup: true });
    if (!output.closed) await once(output, 'close');
    if (!output.closed) throw new Error('ASAR output writer did not close.');
  }
}

function runZip(executable, args, cwd) {
  const result = spawnSync(executable, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`ZIP operation failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
  return result.stdout;
}

export function zipFileEntries(listing) {
  return listing.trim().split(/\r?\n\r?\n/).map(block => Object.fromEntries(block.split(/\r?\n/).filter(line => line.includes(' = ')).map(line => { const split = line.indexOf(' = '); return [line.slice(0, split), line.slice(split + 3)]; })))
    .filter(entry => entry.Folder !== '+' && entry.Attributes?.[0] !== 'D').map(entry => slash(entry.Path)).sort();
}

function assertNewTargets(paths) {
  for (const path of paths) if (existsSync(path)) throw new Error(`Refusing to overwrite an existing release path: ${path}`);
}

export async function distribute({ input = 'dist-desktop', outputRoot = dirname(root), zipBin = '7z', stageOnly = false } = {}) {
  const inputDirectory = realpathSync(resolve(root, input));
  if (!within(root, inputDirectory) || basename(inputDirectory) !== 'dist-desktop') throw new Error('Input must be the project dist-desktop player build.');
  const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(metadata.version)) throw new Error('A numeric x.y.z package version is required.');
  const electronDist = join(root, 'node_modules/electron/dist');
  const iconPath = join(root, 'public/branding/overpitted-icon.ico');
  const destination = realpathSync(resolve(outputRoot));
  if (destination === root || within(root, destination)) throw new Error('Distribution output must be outside the project.');
  const base = `OverPitted-${metadata.version}-Windows-x64`;
  const finalDirectory = join(destination, base), finalZip = join(destination, `${base}-portable.zip`), finalChecksum = `${finalZip}.sha256.txt`;
  assertNewTargets([finalDirectory, finalZip, finalChecksum]);
  const client = collectClient(inputDirectory);
  const stage = join(root, '.cache', `distribution-${metadata.version}-${randomUUID()}`);
  mkdirSync(stage, { recursive: true });
  const portable = join(stage, 'portable'), appRoot = join(portable, 'OverPitted'), appSource = join(stage, 'app-source');
  mkdirSync(appSource, { recursive: true });
  mkdirSync(join(appRoot, 'resources'), { recursive: true });
  for (const file of RUNTIME_FILES) copyFileSync(join(electronDist, file), join(appRoot, file));
  mkdirSync(join(appRoot, 'locales'));
  for (const locale of LOCALES) copyFileSync(join(electronDist, 'locales', locale), join(appRoot, 'locales', locale));
  const branding = brandExecutable({ sourceExecutable: join(electronDist, 'electron.exe'), targetExecutable: join(appRoot, 'OverPitted.exe'), iconPath, version: metadata.version });
  const options = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], minify: true, legalComments: 'eof', metafile: true, logOverride: { 'empty-import-meta': 'silent' } };
  const main = await build({ ...options, entryPoints: [join(root, 'electron/main.mjs')], outfile: join(appSource, 'main.cjs') });
  await build({ ...options, entryPoints: [join(root, 'electron/preload.cjs')], outfile: join(appSource, 'preload.cjs') });
  const mainInputs = Object.keys(main.metafile.inputs);
  assertDesktopMainSources(mainInputs);
  for (const file of client.included) {
    const target = join(appSource, file.path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file.source, target);
  }
  writeFileSync(join(appSource, 'package.json'), JSON.stringify({ name: metadata.name, productName: 'OverPitted', version: metadata.version, main: 'main.cjs' }) + '\n');
  copyFileSync(join(root, 'docs/USER_GUIDE.md'), join(appRoot, 'README.md'));
  copyFileSync(join(root, 'public/THIRD_PARTY_NOTICES.md'), join(appRoot, 'THIRD_PARTY_NOTICES.md'));
  const rendererInputs = JSON.parse(readFileSync(join(inputDirectory, '.vite/desktop-inputs.json'), 'utf8'));
  const notices = thirdPartyLicenses([...rendererInputs, ...mainInputs]);
  writeFileSync(join(appRoot, 'THIRD_PARTY_LICENSES.txt'), notices.text);
  const expected = new Map(walkFiles(appSource).map(path => [slash(relative(appSource, path)), { bytes: statSync(path).size, sha256: digest(readFileSync(path)) }]));
  const archive = join(appRoot, 'resources/app.asar');
  await createAsarClosed(appSource, archive);
  const archiveEntries = auditAsar(archive, expected);
  const runtimeExpected = [...RUNTIME_FILES, ...LOCALES.map(locale => `locales/${locale}`), 'OverPitted.exe', 'resources/app.asar', 'README.md', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_LICENSES.txt'].sort();
  const runtimeFiles = walkFiles(appRoot).map(path => slash(relative(appRoot, path))).sort();
  if (JSON.stringify(runtimeFiles) !== JSON.stringify(runtimeExpected)) throw new Error('Portable runtime differs from the exact file allowlist.');
  verifyAppIcon({ executablePath: join(appRoot, 'OverPitted.exe'), iconPath, version: metadata.version });
  const runtime = await Promise.all(runtimeFiles.map(async path => ({ path, bytes: statSync(join(appRoot, path)).size, sha256: await fileDigest(join(appRoot, path)) })));
  const report = { version: metadata.version, input: slash(relative(root, inputDirectory)), serverUrl: client.serverUrl, stage, executable: join(appRoot, 'OverPitted.exe'), finalDirectory, finalZip, finalChecksum,
    asar: { bytes: statSync(archive).size, sha256: await fileDigest(archive), files: Object.fromEntries(expected) }, runtime, excludedClientFiles: client.excluded,
    mainSourceInputs: mainInputs, thirdPartyPackages: notices.packages, iconSizes: branding.iconSizes, checks: { asarHashes: true, exactRuntimeAllowlist: true, playerBuildOnly: true, sourcesAndDataExcluded: true } };
  const reportPath = join(stage, 'audit.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  log(`Validated ${archiveEntries.length} ASAR files and ${runtime.length} runtime files. Audit: ${reportPath}`);
  if (stageOnly) { log(`Stage ready: ${report.executable}`); return report; }
  const stagedZip = join(stage, `${base}-portable.zip`);
  log('Compressing and validating portable ZIP…');
  runZip(zipBin, ['a', '-tzip', '-mx=7', '-mmt=on', '-bd', '-bso0', '-bsp0', stagedZip, 'OverPitted'], portable);
  runZip(zipBin, ['t', '-bd', '-bso0', '-bsp0', stagedZip], portable);
  const listed = runZip(zipBin, ['l', '-slt', '-ba', stagedZip], portable);
  const zipFiles = zipFileEntries(listed);
  const expectedZip = runtimeFiles.map(path => `OverPitted/${path}`).sort();
  if (JSON.stringify(zipFiles) !== JSON.stringify(expectedZip)) throw new Error('ZIP entries differ from the exact portable runtime allowlist.');
  const zipHash = await fileDigest(stagedZip);
  const checksum = `${zipHash}  ${basename(finalZip)}\n`;
  const lockPath = join(destination, `.${base}.distribution.lock`);
  const lock = openSync(lockPath, 'wx');
  closeSync(lock);
  try {
    assertNewTargets([finalDirectory, finalZip, finalChecksum]);
    const token = randomUUID();
    const temporaryDirectory = join(destination, `.${base}-${token}.tmp`), temporaryZip = `${finalZip}.${token}.tmp`, temporaryChecksum = `${finalChecksum}.${token}.tmp`;
    mkdirSync(temporaryDirectory);
    cpSync(appRoot, join(temporaryDirectory, 'OverPitted'), { recursive: true, errorOnExist: true, force: false });
    copyFileSync(stagedZip, temporaryZip, 1);
    writeFileSync(temporaryChecksum, checksum, { flag: 'wx' });
    if (await fileDigest(temporaryZip) !== zipHash) throw new Error('Published ZIP copy failed SHA256 validation.');
    assertNewTargets([finalDirectory, finalZip, finalChecksum]);
    renameSync(temporaryDirectory, finalDirectory);
    // Atomic, exclusive file publication: a newly created unknown file is never replaced.
    linkSync(temporaryZip, finalZip);
    linkSync(temporaryChecksum, finalChecksum);
    unlinkSync(temporaryZip);
    unlinkSync(temporaryChecksum);
  } finally { unlinkSync(lockPath); }
  report.zip = { bytes: statSync(finalZip).size, sha256: zipHash, entries: zipFiles.length };
  report.releaseAssets = prepareReleaseAssets(finalZip);
  report.uploadFiles = [...report.releaseAssets.uploadFiles, finalChecksum];
  report.checks.zipCrc = true;
  report.checks.zipAllowlist = true;
  report.published = true;
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  log(`Ready: ${finalZip}\nSHA256: ${zipHash}\nUnpacked: ${finalDirectory}\nUpload: ${report.uploadFiles.join('\n')}`);
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { input: { type: 'string' }, 'output-root': { type: 'string' }, 'zip-bin': { type: 'string' }, 'stage-only': { type: 'boolean' } } });
    await distribute({ input: values.input, outputRoot: values['output-root'], zipBin: values['zip-bin'], stageOnly: values['stage-only'] });
  } catch (error) { console.error(`[distribute] ${error.stack ?? error}`); process.exitCode = 1; }
}
