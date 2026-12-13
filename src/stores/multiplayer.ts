import { reactive, ref } from 'vue';
import { parseGacha, parseGachaConfig, type GachaConfig, type GachaSnapshot } from '../data/gacha';
import { isDesktop as desktop } from './runtime';

export type OnlineAnswer = string | string[];
export interface OnlineQuestion {
  id: string; label: string; points: number; options: string[]; multiplier?: number;
  kind?: 'driver' | 'team' | 'choice';
  presentation?: 'podium' | 'picker' | 'duel' | 'range' | 'choices';
  hint?: string; multi?: number; ordered?: boolean;
  image?: string; optionImages?: Record<string, string>;
  optionPoints?: Record<string, number>; optionChances?: Record<string, number>; optionTeams?: Record<string, string>;
}
export interface Player { id: string; name: string }
export interface BoardRow extends Player { rank: number; points: number; correct: number; total: number; played: number; settled: number; rate: number | null }
export interface OnlineRound {
  id: string; title: string; season: number; deadline: string; published: boolean; revision: number;
  source?: 'hunao' | 'official' | 'f1'; slug?: string;
  image?: string; multiplier?: number;
  questions: OnlineQuestion[]; result: Record<string, OnlineAnswer> | null;
  phase: 'draft' | 'open' | 'locked' | 'settled'; participants: number; hasEntries?: boolean;
  mine?: { answers: Record<string, OnlineAnswer>; boost?: string; at: number; score?: { points: number; correct: number; total: number } } | null; leaderboard?: BoardRow[];
}
export interface Redemption { id: string; codeId: string; label: string; amount: number; at: number }
export interface PlayerEconomy { revision: number; coins: number; gacha: GachaSnapshot; gachaConfig?: GachaConfig }
interface State { now: number; user: Player | null; points: number; redemptionCoins?: number; redemptions?: Redemption[]; economy?: PlayerEconomy | null; rounds: OnlineRound[]; leaderboard: BoardRow[]; season: number; seasons: number[] }
const read = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Browser storage may be disabled. */ } };
const defaultServer = !desktop && import.meta.env.DEV && ['5184', '5173'].includes(location.port) ? 'http://127.0.0.1:5185' : '';
export const online = reactive({ server: defaultServer, token: '', user: null as Player | null, state: null as State | null, error: '', connected: false, offset: 0 });
const tokenKey = () => `overpitted.session:${online.server || location.origin}`;
const stateSession = ref('');
online.token = read(tokenKey());
export const currentOnlineSession = () => JSON.stringify([online.server, online.token]);
export const hasCurrentOnlineState = () => stateSession.value === currentOnlineSession() && !!online.user && online.state?.user?.id === online.user.id;
export function validateEconomy(value: unknown): PlayerEconomy {
  const economy = value as PlayerEconomy | null;
  if (!economy || !Number.isSafeInteger(economy.revision) || economy.revision < 0 || !Number.isSafeInteger(economy.coins) || economy.coins < 0 || economy.coins > 1_000_000_000) throw new Error('无法读取在线余额，请刷新后重试。');
  return { revision: economy.revision, coins: economy.coins, gacha: parseGacha(JSON.stringify(economy.gacha)),
    ...(economy.gachaConfig === undefined ? {} : { gachaConfig: parseGachaConfig(economy.gachaConfig) }) };
}
/** Rule edits and wallet transactions advance independently. Merge both revisions. */
function mergeEconomy(previous: PlayerEconomy | null | undefined, incoming: PlayerEconomy): PlayerEconomy {
  if (!previous) return incoming;
  const wallet = previous.revision > incoming.revision ? previous : incoming;
  const config = (previous.gachaConfig?.revision ?? 0) > (incoming.gachaConfig?.revision ?? 0) ? previous.gachaConfig : incoming.gachaConfig;
  return { ...wallet, ...(config ? { gachaConfig: config } : {}) };
}
/** Reject a late response for another account or a snapshot older than a confirmed mutation. */
export function applyEconomy(value: unknown, session: string, userId: string): boolean {
  if (session !== currentOnlineSession() || !hasCurrentOnlineState() || online.user?.id !== userId || !online.state) return false;
  const economy = validateEconomy(value);
  const walletCurrent = (online.state.economy?.revision ?? -1) <= economy.revision;
  online.state = { ...online.state, economy: mergeEconomy(online.state.economy, economy) };
  return walletCurrent;
}
/** The distributed client contains only a public URL. Browser administration stays on its own origin. */
export async function initializeOnline() {
  if (!desktop) return;
  try {
    const response = await fetch('/client-config.json', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (!response.ok) return;
    const config = await response.json();
    if (typeof config.serverUrl === 'string' && config.serverUrl) {
      online.server = normalizeServer(config.serverUrl);
      online.token = read(tokenKey());
    }
  } catch { /* An unconfigured client remains usable for local F1 features. */ }
}
function normalizeServer(value: string) {
  const clean = value.trim().replace(/\/+$/, '');
  if (!clean) return '';
  const url = new URL(clean);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('连接配置不可用，请更新客户端后重试。');
  return url.origin;
}
export async function api<T>(path: string, method = 'GET', data?: unknown, adminKey?: string): Promise<T> {
  if (desktop && !online.server) await initializeOnline();
  if (desktop && !online.server) throw new Error('在线服务暂未就绪，请稍后重试。');
  const res = await fetch(`${online.server}/api${path}`, { method, headers: { ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...((adminKey || online.token) ? { Authorization: `Bearer ${adminKey || online.token}` } : {}) }, ...(data !== undefined ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(10000) }).catch(() => { throw new Error('暂时无法连接，请检查网络后重试。'); });
  const body = await res.json().catch(() => { throw new Error('在线服务暂时不可用，请稍后重试。'); });
  if (!res.ok) throw Object.assign(new Error(body.error || `请求失败 (${res.status})`), { status: res.status });
  return body as T;
}
/** Only this public, account-independent catalog uses an in-memory validator. */
export async function publicCardCatalog<T>(etag?: string): Promise<{ notModified: true } | { notModified: false; data: T; etag: string }> {
  if (desktop && !online.server) await initializeOnline();
  if (desktop && !online.server) throw new Error('在线服务暂未就绪，请稍后重试。');
  const res = await fetch(`${online.server}/api/cards`, {
    cache: 'no-store', credentials: 'omit', headers: etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(10000),
  }).catch(() => { throw new Error('暂时无法连接，请检查网络后重试。'); });
  if (res.status === 304 && etag) return { notModified: true };
  const body = await res.json().catch(() => { throw new Error('在线服务暂时不可用，请稍后重试。'); });
  if (!res.ok) throw Object.assign(new Error(body.error || `请求失败 (${res.status})`), { status: res.status });
  return { notModified: false, data: body as T, etag: res.headers.get('ETag') || '' };
}
export async function refreshOnline(season?: number) {
  if (desktop && !online.server) await initializeOnline();
  const server = online.server, token = online.token;
  try {
    const state = await api<State>(`/state${season ? `?season=${season}` : ''}`);
    if (server !== online.server || token !== online.token) return;
    // A refresh started before a redemption must not briefly remove an already confirmed reward.
    const previous = online.state;
    if (state.economy != null) state.economy = validateEconomy(state.economy);
    if (stateSession.value === JSON.stringify([server, token]) && state.user && previous?.user?.id === state.user.id
      && previous.economy && state.economy) state.economy = mergeEconomy(previous.economy, state.economy);
    if (stateSession.value === JSON.stringify([server, token]) && state.user && previous?.user?.id === state.user.id && state.redemptionCoins !== undefined
      && (previous.redemptionCoins ?? 0) > state.redemptionCoins) {
      state.redemptionCoins = previous.redemptionCoins;
      state.redemptions = previous.redemptions;
    }
    stateSession.value = JSON.stringify([server, token]);
    online.state = state; online.user = state.user; online.offset = state.now - Date.now(); online.connected = true; online.error = '';
  } catch (e) { if (server !== online.server || token !== online.token) return; online.connected = false; online.error = e instanceof Error ? e.message : '连接失败'; throw e; }
}
export async function redeemCode(code: string): Promise<Redemption> {
  const clean = code.trim();
  if (!/^[A-Za-z0-9 -]+$/.test(clean) || clean.replace(/[ -]/g, '').length < 8 || clean.replace(/[ -]/g, '').length > 48) {
    throw new Error('请输入 8–48 位兑换码，可包含英文字母、数字和连字符。');
  }
  if (!online.user || !online.token) throw new Error('请先登录账号再兑换。');
  const server = online.server, token = online.token, userId = online.user.id;
  if (online.state?.user?.id !== userId || stateSession.value !== JSON.stringify([server, token])) await refreshOnline();
  if (server !== online.server || token !== online.token || online.user?.id !== userId || online.state?.user?.id !== userId) {
    throw new Error('账号状态已变化，请重新确认登录后兑换。');
  }
  const result = await api<{ ok: true; redemption: Redemption; redemptionCoins: number; economy?: PlayerEconomy }>('/redeem', 'POST', { code: clean });
  if (server !== online.server || token !== online.token || online.user?.id !== userId || online.state?.user?.id !== userId) {
    throw new Error('兑换已记入原账号，请切回该账号查看奖励。');
  }
  if (!Number.isSafeInteger(result.redemptionCoins) || result.redemptionCoins < 0 || !result.redemption?.id
    || !Number.isSafeInteger(result.redemption.amount) || result.redemption.amount <= 0) {
    throw new Error('暂时无法确认兑换结果，请刷新兑换记录后查看。');
  }
  const previous = online.state;
  online.state = {
    ...previous,
    redemptionCoins: Math.max(previous.redemptionCoins ?? 0, result.redemptionCoins),
    redemptions: [result.redemption, ...(previous.redemptions ?? []).filter(r => r.id !== result.redemption.id)]
      .sort((a, b) => b.at - a.at).slice(0, 20),
  };
  if (result.economy) applyEconomy(result.economy, JSON.stringify([server, token]), userId);
  return result.redemption;
}
export async function authenticate(name: string, password: string, register: boolean) {
  const result = await api<{ token: string; user: Player }>(register ? '/register' : '/login', 'POST', { name, password });
  online.token = result.token; write(tokenKey(), result.token); online.user = result.user; await refreshOnline();
}
export async function logout() {
  await api('/logout', 'POST'); online.token = ''; write(tokenKey(), ''); online.user = null; await refreshOnline();
}
