import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { readCardAssetManifest, verifyCardAssets } from '../server/lib/card-assets.mjs';
import { assertCatalogAssets, manifestFor, writeManifest } from '../scripts/card-assets.mjs';

async function buildDesktopCards(config, manifest, output) {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
  const result = execFileSync(python, [join(config.root, 'scripts/desktop-cards.py')], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 ** 2,
  });
  const { cache, variants } = JSON.parse(result);
  const entries = manifest.files.map(({ path, bytes, sha256 }) => {
    const variant = variants[sha256];
    const source = variant ? join(cache, sha256 + '.webp') : join(config.publicDir, 'cards', path);
    const data = readFileSync(source);
    const digest = createHash('sha256').update(data).digest('hex');
    if (data.length > bytes || digest !== (variant ?? sha256)) throw new Error(`卡图校验失败：${path}`);
    const target = join(output, 'cards', path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
    return { path, bytes: data.length, sha256: digest };
  });
  const desktop = manifestFor(entries);
  await writeManifest(desktop, join(output, 'card-assets-manifest.json'));
  console.log(`[desktop-cards] ${manifest.totalBytes} -> ${desktop.totalBytes} bytes`);
}

/** Server builds keep only the manifest; artwork is deployed independently. */
export function cardAssets() {
  let config, manifest;
  return {
    name: 'card-assets',
    configResolved(value) { config = value; },
    async buildStart() {
      if (config.command !== 'build') return;
      manifest = readCardAssetManifest(join(config.publicDir, 'card-assets-manifest.json'));
      await assertCatalogAssets(manifest, join(config.root, 'src/data/topps-cards.json'));
      if (config.mode !== 'server') await verifyCardAssets(manifest, [join(config.publicDir, 'cards')]);
    },
    writeBundle() {
      if (!['server', 'desktop'].includes(config.mode)) return;
      const cards = resolve(config.publicDir, 'cards');
      const output = resolve(config.root, config.build.outDir);
      cpSync(config.publicDir, output, { recursive: true, filter(source) {
        const path = relative(cards, source);
        return path !== '' && (path === '..' || path.startsWith('..' + sep));
      } });
      if (config.mode === 'desktop') return buildDesktopCards(config, manifest, output);
    },
  };
}
