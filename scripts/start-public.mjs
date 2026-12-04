import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureClient } from './configure-client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const folder = resolve(root, '.cache/hosting');
const executable = resolve(folder, 'cloudflared.exe');
const local = `http://127.0.0.1:${Number(process.env.OVP_PORT || 5185)}`;
if (!existsSync(executable)) throw new Error('缺少服务器端连接程序 .cache/hosting/cloudflared.exe，请从 Cloudflare 官网下载 Windows 64 位版本放到此位置。玩家无需此程序。');
const health = await fetch(local + '/api/health', { signal: AbortSignal.timeout(3000) }).then(r => r.json());
if (!health.ok) throw new Error('请先启动 start-server.cmd');
mkdirSync(folder, { recursive: true });
const logfile = resolve(folder, 'tunnel.log');
writeFileSync(logfile, '');
console.log('正在建立临时公网连接。玩家只需 OverPitted；此窗口需保持运行。');
const child = spawn(executable, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', local], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
writeFileSync(resolve(folder, 'tunnel.pid'), String(child.pid));
let detected = false, verified = false, stopped = false, buffer = '';
const deadline = setTimeout(() => { if (!verified) { console.error('公网连接未能在 90 秒内通过验证，请查看 .cache/hosting/tunnel.log；客户端地址没有改动。'); child.kill(); process.exitCode = 1; } }, 90000);
async function verify(url) {
  console.log('已分配临时地址，正在验证公网接口：' + url);
  for (let attempt = 0; attempt < 15 && !stopped; attempt++) {
    try {
      const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(4000) });
      const result = await response.json();
      if (!stopped && response.ok && result.ok === true) {
        configureClient(url); verified = true; clearTimeout(deadline);
        console.log(`公网接口已验证：${url}\n客户端默认连接地址已更新。\n你的网页后台：${local}/?page=admin\n重启公网连接会换地址，长期使用请绑定固定域名。`);
        writeFileSync(resolve(folder, 'public-url.txt'), url + '\n');
        return;
      }
    } catch { /* Tunnel and public DNS need time to become available. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
function output(chunk) {
  const text = chunk.toString(); appendFileSync(logfile, text);
  buffer = (buffer + text).slice(-12000);
  const match = buffer.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/);
  if (match && !detected) { detected = true; void verify(match[0]); }
}
child.stdout.on('data', output); child.stderr.on('data', output);
child.on('error', e => { console.error(e.message); clearTimeout(deadline); process.exitCode = 1; });
child.on('exit', code => {
  stopped = true; clearTimeout(deadline); console.log('公网连接已结束。');
  if (!verified) {
    const reason = buffer.split(/\r?\n/).filter(line => /failed|error|ERR/i.test(line)).slice(-2).join('\n');
    if (reason) console.error(reason);
    console.error('未通过公网验证，客户端配置保持原值。详情：.cache/hosting/tunnel.log');
  }
  if (!verified || code) process.exitCode = 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopped = true; child.kill(); });
