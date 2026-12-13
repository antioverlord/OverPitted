import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { createGameServer } from './app.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dataDir = resolve(process.env.OVP_DATA_DIR || resolve(root, 'server-data'));
const distDir = resolve(root, 'dist');
const cardAssetsDir = resolve(process.env.OVP_CARD_ASSETS_DIR || resolve(dataDir, 'cards'));
if (!existsSync(resolve(distDir, 'index.html'))) throw new Error('请先运行 pnpm build');
const port = Number(process.env.OVP_PORT || 5185);
const host = process.env.OVP_HOST || '0.0.0.0';
const origins = () => {
  let publicUrl = '';
  try { publicUrl = JSON.parse(readFileSync(resolve(dataDir, 'public-origin.json'), 'utf8')).serverUrl; } catch { /* Local deployment. */ }
  return [...(process.env.OVP_ALLOWED_ORIGINS || '').split(',').filter(Boolean), ...(publicUrl ? [publicUrl] : [])];
};
const server = createGameServer({ dataDir, distDir, cardAssetsDir, adminKey: process.env.OVP_ADMIN_KEY, origins });
server.on('error', e => { console.error('服务器启动失败：', e.message); process.exitCode = 1; });
server.listen(port, host, () => {
  console.log(`OverPitted 真人预测服务器已启动\n本机：http://127.0.0.1:${port}/?page=predict\n管理：http://127.0.0.1:${port}/?page=admin\n数据目录：${dataDir}\n管理员密钥：${resolve(dataDir, 'admin-key.txt')}（仅供管理员使用）`);
  for (const addresses of Object.values(networkInterfaces())) for (const a of addresses || []) if (a.family === 'IPv4' && !a.internal) console.log(`局域网：http://${a.address}:${port}/?page=predict`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
