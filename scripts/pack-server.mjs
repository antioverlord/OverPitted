import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { syncServerGame } from './sync-server-game.mjs';
import { prepareReleaseAssets } from './release-assets.mjs';
import { parseArgs } from 'node:util';
import { readCardAssetManifest, verifyCardAssets } from '../server/lib/card-assets.mjs';
import { assertCatalogAssets } from './card-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const buildDir = resolve(root, 'dist-server');
export async function packServer({ includeCardAssets = false, outputDir = resolve(root, 'release/server') } = {}) {
  await syncServerGame();
  if (!existsSync(join(buildDir, 'index.html'))) throw new Error('Run pnpm build:server first.');
  const manifest = readCardAssetManifest(join(buildDir, 'card-assets-manifest.json'));
  await assertCatalogAssets(manifest);
  if (includeCardAssets) await verifyCardAssets(manifest, [resolve(root, 'public/cards')]);
  const output = resolve(outputDir);
  mkdirSync(output, { recursive: true });
  const staging = resolve(root, '.cache/server-package');
  mkdirSync(staging, { recursive: true });
  const stage = mkdtempSync(join(staging, 'build-'));
  const app = join(stage, 'overpitted');
  mkdirSync(join(app, 'server'), { recursive: true });
  // An explicit allowlist keeps local accounts, keys and caches out of the archive.
  for (const name of ['start.mjs', 'app.mjs', 'package.json', 'lib', 'deploy']) {
    cpSync(resolve(root, 'server', name), join(app, 'server', name), { recursive: true });
  }
  const bundledCards = join(buildDir, 'cards');
  cpSync(buildDir, join(app, 'dist'), { recursive: true, filter(source) {
    const path = relative(bundledCards, source);
    return path !== '' && (path === '..' || path.startsWith('..' + sep));
  } });
  if (includeCardAssets) cpSync(resolve(root, 'public/cards'), join(app, 'dist/cards'), { recursive: true });
  mkdirSync(join(app, 'docs'), { recursive: true });
  for (const name of [
    'card-assets.md', 'ubuntu-deploy.md', 'multiplayer.md', 'redeem-codes.md', 'server-assets.md', 'USER_GUIDE.md',
    'gacha-realism.md', 'gacha-realism-2024-odds.json', 'legacy-card-editions.json',
    'gridgarage-import.md', 'gridgarage-import-report.json',
  ]) cpSync(resolve(root, 'docs', name), join(app, 'docs', name));
  cpSync(resolve(root, 'CHANGELOG.md'), join(app, 'CHANGELOG.md'));
  cpSync(resolve(root, 'server/README.md'), join(app, 'server/README.md'));
  writeFileSync(join(app, 'dist/client-config.json'), '{"serverUrl":""}\n');
  for (const name of readdirSync(join(app, 'server/deploy'))) {
    const path = join(app, 'server/deploy', name);
    writeFileSync(path, readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
  }
  const archive = join(output, 'overpitted-ubuntu.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', stage, 'overpitted'], { stdio: 'inherit' });
  const size = statSync(archive).size;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const digest = hash.digest('hex');
  writeFileSync(archive + '.sha256', `${digest}  overpitted-ubuntu.tar.gz\n`);
  const releaseAssets = prepareReleaseAssets(archive);
  const uploadFiles = [...releaseAssets.uploadFiles, archive + '.sha256'];
  writeFileSync(join(stage, 'release-assets.json'), JSON.stringify({ releaseAssets, uploadFiles }, null, 2) + '\n');
  console.log(`${archive}\n${(size / 1_000_000).toFixed(1)} MB\nSHA256: ${digest}\nUpload: ${uploadFiles.join('\n')}`);

  return { archive, bytes: size, sha256: digest, uploadFiles, stage, includeCardAssets };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { 'include-card-assets': { type: 'boolean' }, 'output-dir': { type: 'string' } } });
    await packServer({ includeCardAssets: values['include-card-assets'], outputDir: values['output-dir'] });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
