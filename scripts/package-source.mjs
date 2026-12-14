/** Reproducible project sources and assets, without local runtime data or deployment details. */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { prepareReleaseAssets } from './release-assets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slash = value => value.replaceAll('\\', '/');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
// Keep archive verification bounded even when the card library approaches 2 GiB.
export function hashSourceFile(path) {
  const digest = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const file = openSync(path, 'r');
  try {
    let bytes;
    while ((bytes = readSync(file, buffer, 0, buffer.length, null)) > 0) digest.update(buffer.subarray(0, bytes));
  } finally { closeSync(file); }
  return digest.digest('hex');
}
const ROOT_FILES = Object.freeze([
  '.gitignore', 'README.md', 'CHANGELOG.md', 'index.html', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'tsconfig.json', 'vite.config.ts', 'open-admin.cmd', 'start-public.cmd', 'start-server.cmd',
]);
const SOURCE_DIRECTORIES = Object.freeze(['src', 'electron', 'plugins', 'public', 'server', 'scripts']);
// Only reviewed, general documentation is published. Local deployment notes are replaced below.
const DOC_FILES = Object.freeze([
  'USER_GUIDE.md', 'asoultappo-resonance.json', 'card-assets.md', 'card-effects.md', 'card-expansion.md',
  'gacha-realism.md', 'gacha-realism-2024-odds.json', 'gacha-release.md',
  'gridgarage-import.md', 'gridgarage-import-report.json', 'legacy-card-editions.json',
  'multiplayer.md', 'redeem-codes.md', 'server-assets.md',
  'screenshots/README.md', 'screenshots/schedule.jpg', 'screenshots/data.jpg', 'screenshots/data-preview.jpg', 'screenshots/profile.jpg',
  'screenshots/live.jpg', 'screenshots/predict.jpg', 'screenshots/gacha.jpg', 'screenshots/collection.jpg', 'screenshots/settings.jpg',
]);
const EXCLUDED_SEGMENTS = /^(?:node_modules|server-data|__pycache__|dist|dist-desktop|release|shot|tmp|\.git|\.cache)$/i;
const EXCLUDED_FILES = /(?:^\.env(?:\.|$)|\.local$|\.pyc$|\.log$|\.bak$|\.(?:db|sqlite3?|pem|key|p12|pfx)$|^(?:admin-key|credentials?|secrets?|tokens?|passwords?)(?:\.(?:json|txt|yaml|yml|env)|$)|^\.DS_Store$|^Thumbs\.db$)/i;
const CARD_IMAGE_EXTENSION = /\.(?:webp|png|jpe?g|gif|avif)$/i;
const TEXT_EXTENSIONS = new Set(['.md', '.mjs', '.cjs', '.js', '.ts', '.vue', '.json', '.html', '.css', '.yaml', '.yml', '.cmd', '.ps1', '.sh', '.conf', '.service', '.py', '.txt']);
const CREDENTIAL_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[A-Z0-9]{16}\b/, /\bsk-[A-Za-z0-9]{32,}\b/,
];

const PUBLIC_DEPLOYMENT_GUIDE = `# Ubuntu 部署

1.1.9 可复用 1.1.8 的完整图库。首次安装请从 [v1.1.8 发布页](https://github.com/antioverlord/OverPitted/releases/tag/v1.1.8) 下载 overpitted-cards-0efb16d43bad.tar.gz 和同名校验文件。更新前备份完整数据目录，升级后确认网页预测和在线重复卡返还。

本说明使用示例域名和占位主机名。请替换为自己的服务器与账户，管理员密钥、玩家数据和本机部署笔记不包含在源码包中。

## 构建与上传

在 Windows 开发电脑安装 Node.js 24 和 pnpm 12；生成 Windows 用户包还需要安装 7-Zip，并确保终端能运行 \`7z\`。在项目目录构建服务端包：

\`\`\`sh
pnpm install --frozen-lockfile
pnpm pack:server
\`\`\`

服务端代码包默认不含卡图。首次部署需同时下载与 \`public/card-assets-manifest.json\` 匹配的完整卡图资源包；已有完整本地卡图库时，可运行 \`pnpm pack:cards\` 生成。卡图资源包位于 \`release/cards/overpitted-cards-<revision 前 12 位>.tar.gz\`，附 \`.sha256\` 校验文件和完整 \`.manifest.json\` 清单。保留清单供后续生成增量包。也可用 \`pnpm pack:server --include-card-assets\` 生成包含全部卡图的服务端包，此时首次安装无需另传卡图包。

上传 \`release/server/overpitted-ubuntu.tar.gz\`、同名 \`.sha256\`，以及首次部署需要的卡图资源包及其校验文件。超过 GitHub 单附件大小限制时，下载并上传该归档的全部 \`.001\`、\`.002\` 等分卷，以及 \`.parts.sha256\`、\`.parts.json\` 和原包 \`.sha256\` 文件。各卷为 1500 MiB（最后一卷可更小），保留原包字节及卡图画质；\`.parts.json\` 记录顺序、大小和原包/分卷 SHA256。

分卷须放在同一目录，先逐卷校验，全部显示 \`OK\` 后按清单顺序二进制合并。以下为卡图包两卷示例，将 \`xxxxxxxxxxxx\` 替换为实际文件名中的 revision；更多分卷须继续追加：

\`\`\`sh
card_archive=overpitted-cards-xxxxxxxxxxxx.tar.gz
sha256sum -c "$card_archive.parts.sha256"
cat "$card_archive.001" "$card_archive.002" > "$card_archive"
\`\`\`

首次部署时，在上传目录校验代码包与完整卡图包，确认均输出 \`OK\` 后才继续。每次使用全新目录解压，代码包与卡图包须解压到同一目录；不要直接解压到程序安装目录 \`/opt/overpitted\`：

\`\`\`sh
card_archive=overpitted-cards-xxxxxxxxxxxx.tar.gz
sha256sum -c overpitted-ubuntu.tar.gz.sha256
sha256sum -c "$card_archive.sha256"
deployment_dir="$(mktemp -d "$PWD/overpitted-deploy-XXXXXX")"
tar -xzf overpitted-ubuntu.tar.gz -C "$deployment_dir"
tar -xzf "$card_archive" -C "$deployment_dir"
sudo bash "$deployment_dir/overpitted/server/deploy/install.sh"
\`\`\`

卡图包解压后位于 \`overpitted/card-assets/\`，其中 \`cards/\` 是图片，\`manifest.json\` 是清单。使用带卡图的完整服务端包时，可省略上述卡图包校验与解压两行。

安装需要服务器能访问 apt、Node.js 和 npm 软件源。脚本安装 Node.js 24，程序位于 \`/opt/overpitted\`，持久化数据位于 \`/var/lib/overpitted\`；默认只监听 \`127.0.0.1:5185\`。检查服务：

\`\`\`sh
sudo systemctl is-active overpitted
curl -fsS http://127.0.0.1:5185/api/health
\`\`\`

应分别返回 \`active\` 和包含 \`"ok":true\` 的 JSON。失败时先检查安装终端的报错，再运行 \`sudo systemctl status overpitted --no-pager\` 和 \`sudo journalctl -u overpitted -n 60 --no-pager\`；安装中途失败可能留下停止的服务，不能仅凭安装命令已执行就认定部署成功。

## 后台与正式入口

先通过自己的 SSH 隧道访问后台，例如 \`ssh -N -L 15185:127.0.0.1:5185 user@your-server\`，再访问 \`http://127.0.0.1:15185/?page=admin\`。管理员密钥由首次启动生成，位于服务器数据目录的 \`admin-key.txt\`；只在自己的后台使用。

首次配置正式入口时，先完成自己的域名解析及 HTTPS 条件，再运行 \`sudo bash "$deployment_dir/overpitted/server/deploy/install.sh" predict.example.com your@email.example\`，将示例域名与邮箱替换为自己的信息。已有 HTTPS 的程序升级无需再次传入域名和邮箱。

验证服务后，在开发电脑配置并构建玩家端：

\`\`\`sh
pnpm client:verify https://predict.example.com
pnpm client:server https://predict.example.com
pnpm exec install-electron
pnpm pack:win
\`\`\`

用户产物默认在项目上级目录：\`OverPitted-版本-Windows-x64-portable.zip\`、同名 \`.sha256.txt\` 及对应解压目录。小包分发 ZIP 和校验文件；大包分发全部 \`.001\`、\`.002\` 等分卷、\`.parts.sha256\`、\`.parts.json\` 和原包校验文件。玩家把全部分卷放在同一目录，用 7-Zip 打开 \`.001\` 并完整解压，Windows 内置解压不支持这些分卷。运行 \`OverPitted/OverPitted.exe\`，保留同目录全部运行时文件。

同版本产物不会被覆盖。需要重建同版本时，创建一个新的项目外目录，然后指定 \`--output-root\`：

\`\`\`sh
pnpm build:desktop
mkdir ../overpitted-release-next
node scripts/distribute-win.mjs --output-root ../overpitted-release-next
\`\`\`

示例目录名可自行更换，需提前创建且不能位于项目内部。更新连接地址后必须重新打包，配置命令不会改写已有 ASAR 或 ZIP。\`release/OverPitted/\` 为内部验证目录，玩家分发使用专用 ZIP。

## 更新与备份

升级前停止服务，备份完整 \`/var/lib/overpitted\`，包括 \`game.json\`、\`media/\` 上传图片、管理员密钥和其他数据文件。以下命令使用独立备份文件，并在备份结束时恢复服务：

\`\`\`sh
sudo bash -c 'set -e; umask 077; install -d -m 0700 /var/backups/overpitted; systemctl stop overpitted; trap "systemctl start overpitted" EXIT; tar -czf "/var/backups/overpitted/data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /var/lib overpitted'
\`\`\`

把备份另存一份到服务器之外。仅更新代码时，上传新代码包、校验 SHA256，并按前面的 \`mktemp\` 步骤将代码包解压到全新目录，执行不带域名和邮箱参数的安装命令；安装会复用服务器已有卡图，不必重新上传。卡图有变化时，另上传匹配的完整或增量资源包并解压到同一新目录。增量包可用 \`pnpm pack:cards --baseline <旧卡图包的完整 .manifest.json>\` 生成，文件名为 \`overpitted-cards-delta-<旧 revision 前 12 位>-<新 revision 前 12 位>.tar.gz\`。安装会短暂重启服务；程序文件更新，持久化数据保留。同一数据目录只运行一个服务进程。

已有 HTTPS 时，保留现有 Nginx 与证书配置，只将站点代理 \`location /\` 中的 \`client_max_body_size\` 调整为 \`3m\`，以容纳小于 1 MB 图片的 Base64 JSON 上传。执行 \`sudo nginx -t && sudo systemctl reload nginx\` 验证并重载；普通升级不要重复传域名运行证书配置步骤。没有 Nginx、仅用 SSH 隧道测试时无需此项。

运行数据、密钥和备份不要上传 GitHub。更多功能和环境变量见 [多人服务说明](multiplayer.md)、[玩家资产与图片](server-assets.md) 与 [服务端说明](../server/README.md)；玩家操作见 [使用指南](USER_GUIDE.md)。
`;

export function sourceArchiveNotes({ includeCardAssets = false } = {}) {
  return `# 源码归档说明

本归档包含 OverPitted 的客户端、Electron 主进程、服务端、构建及回归检查脚本，以及音频、字体、非卡图图片和数据快照。

${includeCardAssets ? '本归档使用 --include-card-assets 生成，已包含本地 public/cards 中的卡图。' : '默认源码归档不包含 public/cards 下的 WebP、PNG、JPG、JPEG、GIF、AVIF 卡图。要运行或构建含完整离线卡图的版本，须先下载独立卡图资源包并恢复到 public/cards。'} 卡图来源文档、其他非图片文件和 public/card-assets-manifest.json 完整清单均保留。

- 开发环境使用 Node.js 24 和项目固定的 pnpm 12；包含根目录依赖锁定文件，可用 pnpm install --frozen-lockfile 安装依赖。
- 首次运行或打包桌面程序前执行 pnpm exec install-electron 下载对应运行时；仅构建网页或服务端时不需要。
- Windows 用户打包需要 7-Zip，终端应能运行 7z；源码归档脚本也可使用项目依赖中配套的 7-Zip 工具。
- node_modules、构建产物、旧发布包、缓存、Python 字节码和实际服务运行数据不在归档中。
- 本机环境文件、管理员密钥、账户数据、会话、凭据及私人部署笔记不在归档中。
- public/client-config.json 在归档中使用空 serverUrl；部署自己的服务后再配置。
- docs/ubuntu-deploy.md 使用通用部署示例；公开服务器校验测试只使用通用地址与模拟请求。
- 本地原始文件未因归档处理而修改。所有归档文件（除校验清单自身）都列在 SOURCE-MANIFEST.sha256 中。
- 超过 GitHub 单附件限制时保留本地完整归档，并按每卷 1500 MiB 生成 .001、.002 等分卷；不重编码图片，拼回后与原包字节一致。.parts.sha256 校验各卷，.parts.json 记录合并顺序、字节数和原包/分卷 SHA256。
- 下载全部分卷到同一目录，在 Windows 使用 7-Zip 打开 .001 并解压；Windows 内置解压不支持此格式。Linux 先用 sha256sum -c 对 .parts.sha256 校验，全部 OK 后用 cat 按 .parts.json 顺序合并，再校验原包 SHA256 并解压。
- 第三方素材说明见 public/THIRD_PARTY_NOTICES.md、素材目录的 SOURCES.md 和 README.md。

## 恢复独立卡图资源

以下步骤适用于默认源码包或从 Git 检出的源码；使用已含完整卡图的归档可直接运行构建命令。

下载与 public/card-assets-manifest.json 匹配的完整卡图包 overpitted-cards-<revision 前 12 位>.tar.gz，校验同名 .sha256 后解压；如有分卷，先按上面的说明校验并合并。然后在项目目录运行 pnpm assets:restore <解压后的 overpitted/card-assets 目录>。该命令校验清单并恢复图片；也可将其中的 cards/ 内容复制到项目的 public/cards/。请保留源码包中的卡图来源文档。

资源包的 manifest.json 及同包附带的 .tar.gz.manifest.json 都是完整卡图清单。更新卡图时可用 pnpm assets:restore 应用匹配的增量资源包；新环境先恢复完整包，再应用后续增量。已有完整本地卡图库时，pnpm assets:manifest 更新清单，pnpm pack:cards 生成完整包，pnpm pack:cards --baseline <旧完整清单> 生成增量包。

恢复完整卡图后可使用 pnpm dev、pnpm build、pnpm build:desktop、pnpm pack:win 构建含离线卡图的版本。桌面构建另需 Python 3 和支持 WebP 的 Pillow，见 docs/card-assets.md。服务端代码包用 pnpm pack:server 生成，默认不带卡图。首次部署将代码包和完整卡图包解压到同一新建目录再运行安装脚本，后续代码升级复用服务器已有卡图。

Windows 用户产物默认在项目上级目录，名称为 OverPitted-版本-Windows-x64-portable.zip，附同名 .sha256.txt 和解压目录。用户完整解压后运行 OverPitted/OverPitted.exe；release/OverPitted/ 是内部验证目录。

脚本拒绝覆盖已有同版本产物。需要同版本重新构建时，先创建新的项目外目录，再运行 pnpm build:desktop 和 node scripts/distribute-win.mjs --output-root <新目录>。源码归档可使用 node scripts/package-source.mjs --output-root <新目录>；如需源码包同时包含本地卡图，追加 --include-card-assets。两个脚本的输出目录均需先创建。

服务端升级应先停服备份整个数据目录，包含 game.json、media/ 和密钥；新包校验后解压到全新目录。已有 HTTPS 的普通升级不重复传域名或申请证书。完整流程见 [Ubuntu 部署](docs/ubuntu-deploy.md)，玩家功能见 [使用指南](docs/USER_GUIDE.md)。
`;
}

export function inventorySource({ includeCardAssets = false } = {}) {
  const files = [], excluded = [];
  const add = path => {
    const absolute = resolve(root, path);
    const info = lstatSync(absolute);
    if (info.isSymbolicLink()) throw new Error(`Source archive does not follow symlinks: ${path}`);
    if (!info.isFile()) throw new Error(`Expected a source file: ${path}`);
    files.push(slash(path));
  };
  function walk(directory) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = slash(join(directory, entry.name));
      if (EXCLUDED_SEGMENTS.test(entry.name) || EXCLUDED_FILES.test(entry.name) || entry.name.startsWith('.')) {
        excluded.push(path); continue;
      }
      if (entry.isSymbolicLink()) throw new Error(`Source archive does not follow symlinks: ${path}`);
      if (entry.isDirectory()) walk(path);
      else if (!includeCardAssets && path.startsWith('public/cards/') && CARD_IMAGE_EXTENSION.test(entry.name)) excluded.push(path);
      else add(path);
    }
  }
  ROOT_FILES.forEach(add);
  SOURCE_DIRECTORIES.forEach(walk);
  for (const file of DOC_FILES) add(`docs/${file}`);
  function findExcludedDocs(directory = '') {
    for (const entry of readdirSync(join(root, 'docs', directory), { withFileTypes: true })) {
      const file = slash(join(directory, entry.name));
      if (DOC_FILES.includes(file)) continue;
      if (entry.isDirectory() && DOC_FILES.some(allowed => allowed.startsWith(`${file}/`))) findExcludedDocs(file);
      else excluded.push(`docs/${file}`);
    }
  }
  findExcludedDocs();
  return {
    files: files.sort(), excluded: excluded.sort(),
    bytes: files.reduce((sum, path) => sum + statSync(join(root, path)).size, 0),
    generated: ['docs/ubuntu-deploy.md', 'SOURCE-ARCHIVE-NOTES.md', 'SOURCE-MANIFEST.sha256'],
    sanitized: ['public/client-config.json', 'scripts/verify-public.test.mjs'],
  };
}

function publicBytes(path) {
  if (path === 'public/client-config.json') return Buffer.from('{\n  "serverUrl": ""\n}\n');
  if (path === 'scripts/verify-public.test.mjs') {
    // Preserve loopback/private rejection examples; anonymize the mocked public-IP success case only.
    return Buffer.from(readFileSync(join(root, path), 'utf8').split('\n').map(line =>
      line.includes('assert.equal(await verifyPublicServer')
        ? line.replace(/https:\/\/(?:\d{1,3}\.){3}\d{1,3}/g, 'https://1.1.1.1') : line,
    ).join('\n'));
  }
  return readFileSync(join(root, path));
}

function checkCredentials(path, bytes) {
  if (!TEXT_EXTENSIONS.has(extname(path).toLowerCase()) && path !== '.gitignore') return;
  const text = bytes.toString('utf8');
  if (CREDENTIAL_PATTERNS.some(pattern => pattern.test(text))) throw new Error(`Possible credential in source archive; review ${path} before publishing.`);
}

function bundledZipBin(directory) {
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
  const vendor = join(dirname(builderRequire.resolve('electron-winstaller/package.json')), 'vendor');
  const architecture = process.arch === 'arm64' ? 'arm64' : 'x64';
  // The bundled executable requires the companion library to be named 7z.dll.
  // Prepare an isolated tool pair without renaming or altering node_modules.
  mkdirSync(directory, { recursive: true });
  const executable = join(directory, '7z.exe');
  copyFileSync(join(vendor, `7z-${architecture}.exe`), executable, 1);
  copyFileSync(join(vendor, `7z-${architecture}.dll`), join(directory, '7z.dll'), 1);
  return executable;
}

function runZip(executable, args, cwd) {
  const result = spawnSync(executable, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 ** 2 });
  if (result.error || result.status !== 0) throw new Error(`Source ZIP operation failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
  return result.stdout;
}

export function packageSource({ outputRoot = dirname(root), zipBin, includeCardAssets = false } = {}) {
  const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(metadata.version)) throw new Error('Source archives require a numeric release version.');
  const name = `OverPitted-${metadata.version}-source`;
  const destination = resolve(outputRoot);
  const destinationRelative = relative(root, destination);
  if (!destinationRelative || (!destinationRelative.startsWith(`..${sep}`) && destinationRelative !== '..' && !isAbsolute(destinationRelative))) {
    throw new Error('Source output directory must be outside the project.');
  }
  const zip = join(destination, `${name}.zip`), checksum = `${zip}.sha256.txt`;
  if (!existsSync(destination)) throw new Error(`Output directory must exist: ${destination}`);
  for (const path of [zip, checksum]) if (existsSync(path)) throw new Error(`Refusing to replace an existing release artifact: ${path}`);
  const inventory = inventorySource({ includeCardAssets });
  const stage = join(root, '.cache', 'source-pack', `${name}-${randomUUID()}`);
  const source = join(stage, name);
  mkdirSync(source, { recursive: true });
  const executable = zipBin || bundledZipBin(join(stage, 'zip-tool'));
  const manifest = [];
  function write(path, bytes) {
    checkCredentials(path, bytes);
    const target = resolve(source, path);
    const rel = relative(source, target);
    if (rel.startsWith(`..${sep}`) || rel === '..') throw new Error(`Invalid archive path: ${path}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
    manifest.push({ path, bytes: bytes.length, sha256: hash(bytes) });
  }
  for (const path of inventory.files) write(path, publicBytes(path));
  write('docs/ubuntu-deploy.md', Buffer.from(PUBLIC_DEPLOYMENT_GUIDE));
  write('SOURCE-ARCHIVE-NOTES.md', Buffer.from(sourceArchiveNotes({ includeCardAssets })));
  manifest.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  writeFileSync(join(source, 'SOURCE-MANIFEST.sha256'), manifest.map(file => `${file.sha256}  ${file.path}\n`).join(''), { flag: 'wx' });
  const stagedZip = join(stage, `${name}.zip`);
  runZip(executable, ['a', '-tzip', '-mx=7', '-mmt=on', '-bd', '-bso0', '-bsp0', stagedZip, name], stage);
  runZip(executable, ['t', '-bd', '-bso0', '-bsp0', stagedZip], stage);
  const listing = runZip(executable, ['l', '-slt', '-ba', stagedZip], stage);
  const actual = listing.trim().split(/\r?\n\r?\n/).map(block => Object.fromEntries(block.split(/\r?\n/).filter(line => line.includes(' = ')).map(line => {
    const index = line.indexOf(' = '); return [line.slice(0, index), line.slice(index + 3)];
  }))).filter(entry => entry.Folder !== '+' && entry.Attributes?.[0] !== 'D').map(entry => slash(entry.Path)).sort();
  const expected = [...manifest.map(file => `${name}/${file.path}`), `${name}/SOURCE-MANIFEST.sha256`].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Source ZIP entries differ from the approved source inventory.');
  const digest = hashSourceFile(stagedZip);
  copyFileSync(stagedZip, zip, 1);
  if (hashSourceFile(zip) !== digest) throw new Error('Source ZIP copy failed checksum validation.');
  writeFileSync(checksum, `${digest}  ${basename(zip)}\n`, { flag: 'wx' });
  const report = { zip, checksum, source, version: metadata.version, files: actual.length, bytes: statSync(zip).size, sha256: digest, inventory, manifest };
  report.releaseAssets = prepareReleaseAssets(zip);
  report.uploadFiles = [...report.releaseAssets.uploadFiles, checksum];
  writeFileSync(join(stage, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ zip, checksum, source, files: report.files, bytes: report.bytes, sha256: digest, uploadFiles: report.uploadFiles }, null, 2));
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { inventory: { type: 'boolean' }, 'include-card-assets': { type: 'boolean' }, 'output-root': { type: 'string' }, 'zip-bin': { type: 'string' } } });
  if (values.inventory) console.log(JSON.stringify(inventorySource({ includeCardAssets: values['include-card-assets'] }), null, 2));
  else packageSource({ outputRoot: values['output-root'], zipBin: values['zip-bin'], includeCardAssets: values['include-card-assets'] });
}
