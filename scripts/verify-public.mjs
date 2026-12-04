import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DESKTOP_ORIGIN = 'ovp://app';

function publicAddress(host) {
  if (isIP(host) === 4) {
    const [a, b, c] = host.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  if (isIP(host) === 6) {
    // Only global-unicast literals; mapped IPv4, local, multicast and transition ranges are excluded.
    const first = Number.parseInt(host.split(':')[0], 16);
    return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 &&
      !/^2001:(?:db8|0):/i.test(host);
  }
  return host.includes('.') && !/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host) && !host.endsWith('.home.arpa');
}

export async function verifyPublicServer(value, { fetchImpl = fetch } = {}) {
  let url;
  try { url = new URL(value); } catch { throw new Error('请输入完整 HTTPS 服务器地址。'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('公开服务器必须使用 HTTPS 源地址，不能含路径、密码或查询参数。');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!publicAddress(host)) throw new Error('发布地址不能使用本机、局域网或保留地址。');

  const read = async path => {
    let response;
    try {
      response = await fetchImpl(url.origin + path, {
        method: 'GET', headers: { Origin: DESKTOP_ORIGIN, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      });
    } catch { throw new Error(`${path} 连接失败，请检查公网入口、HTTPS 证书或重定向配置。`); }
    if (!response.ok || response.redirected) throw new Error(`${path} 返回异常状态：HTTP ${response.status}`);
    if (response.headers.get('access-control-allow-origin') !== DESKTOP_ORIGIN) {
      throw new Error(`${path} 尚未允许 OverPitted 客户端连接。`);
    }
    try { return await response.json(); } catch { throw new Error(`${path} 没有返回有效 JSON。`); }
  };
  const health = await read('/api/health');
  if (!health || health.ok !== true || !Number.isFinite(health.now)) throw new Error('服务器健康检查未通过。');
  const state = await read('/api/state');
  if (!state || !Array.isArray(state.rounds) || !Array.isArray(state.leaderboard) ||
      !Array.isArray(state.seasons) || !Number.isFinite(state.season)) {
    throw new Error('服务器没有返回有效的比赛和排行榜数据。');
  }
  return url.origin;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { console.log('公网连接验证通过：' + await verifyPublicServer(process.argv[2])); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
