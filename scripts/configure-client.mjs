import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export function configureClient(value, base = root) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('请输入完整服务器源地址，例如 https://predict.example.com（不带路径、密码或查询参数）');
  const payload = JSON.stringify({ serverUrl: url.origin }, null, 2) + '\n';
  const paths = ['public/client-config.json', 'dist/client-config.json', 'dist-desktop/client-config.json', 'release/OverPitted/resources/app/dist/client-config.json'];
  for (const name of paths) {
    const target = resolve(base, name);
    if (existsSync(dirname(target))) writeFileSync(target, payload);
  }
  const dataDir = base === root ? resolve(process.env.OVP_DATA_DIR || resolve(base, 'server-data')) : resolve(base, 'server-data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(resolve(dataDir, 'public-origin.json'), payload);
  return url.origin;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log('客户端默认服务器已设置：' + configureClient(process.argv[2]));
  console.log('请重新运行 pnpm pack:win 生成用户分发包；已生成的 ASAR/ZIP 不会被此命令改写。');
}
