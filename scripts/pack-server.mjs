import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { syncServerGame } from './sync-server-game.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
await syncServerGame();
if (!existsSync(resolve(root, 'dist/index.html'))) throw new Error('Run pnpm build first.');
const output = resolve(root, 'release/server');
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
cpSync(resolve(root, 'dist'), join(app, 'dist'), { recursive: true });
mkdirSync(join(app, 'docs'), { recursive: true });
cpSync(resolve(root, 'docs/ubuntu-deploy.md'), join(app, 'docs/ubuntu-deploy.md'));
cpSync(resolve(root, 'docs/multiplayer.md'), join(app, 'docs/multiplayer.md'));
cpSync(resolve(root, 'docs/redeem-codes.md'), join(app, 'docs/redeem-codes.md'));
cpSync(resolve(root, 'docs/server-assets.md'), join(app, 'docs/server-assets.md'));
cpSync(resolve(root, 'server/README.md'), join(app, 'server/README.md'));
writeFileSync(join(app, 'dist/client-config.json'), '{"serverUrl":""}\n');
for (const name of readdirSync(join(app, 'server/deploy'))) {
  const path = join(app, 'server/deploy', name);
  writeFileSync(path, readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
}
const archive = join(output, 'overpitted-ubuntu.tar.gz');
execFileSync('tar', ['-czf', archive, '-C', stage, 'overpitted'], { stdio: 'inherit' });
const size = statSync(archive).size;
if (size > 1_200_000_000) throw new Error(`Deployment archive exceeds the 1.2 GB upload limit: ${size} bytes`);
const hash = createHash('sha256');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
const digest = hash.digest('hex');
writeFileSync(archive + '.sha256', `${digest}  overpitted-ubuntu.tar.gz\n`);
console.log(`${archive}\n${(size / 1_000_000).toFixed(1)} MB (limit: 1200 MB)\nSHA256: ${digest}`);
