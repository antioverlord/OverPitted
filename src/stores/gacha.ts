import { computed, reactive, ref, watch } from 'vue';
import { predict } from './predict';
import { api, applyEconomy, currentOnlineSession, hasCurrentOnlineState, online, refreshOnline, type PlayerEconomy } from './multiplayer';
import { CARDS, hasCardImage, refreshCardCatalog } from './card-catalog';
import builtin from '../data/topps-cards.json';
import { readPitcoins } from './pitcoins';
import { defaultGachaConfig, emptyGacha, GACHA_KEY, parseGacha, prepareDraw, spendable, type CollectibleCard, type DrawnCard, type DrawCount, type GachaSnapshot } from '../data/gacha';

export { RARITIES, RECYCLE_COINS, baseRates, effectiveRates, SINGLE_COST, TEN_COST, PACK_SIZE, BOX_PACKS, PACK_COST, BOX_COST } from '../data/gacha';
export type { CollectibleCard, DrawnCard, DrawBatch, DrawCount, Rarity } from '../data/gacha';
export { CARDS } from './card-catalog';
export const LOCAL_CARDS = builtin as CollectibleCard[];
const LOCAL_DRAWABLE_CARDS = LOCAL_CARDS.filter(hasCardImage);
export const storageError = ref('');
export const busy = ref(false);
const migrationPending = ref(false);
export const cloudMode = computed(() => !!online.token || !!online.user);
export const cloudAccount = computed(() => cloudMode.value ? JSON.stringify([online.server, online.token, online.user?.id ?? '']) : 'local');
export const cloudReady = computed(() => !!online.token && hasCurrentOnlineState() && online.connected && !!online.state?.economy);
export const activeGachaConfig = computed(() => cloudMode.value && hasCurrentOnlineState()
  ? online.state?.economy?.gachaConfig ?? defaultGachaConfig() : defaultGachaConfig());
export const economyMessage = computed(() => !cloudMode.value ? '未登录 · 本机收藏与余额' : cloudReady.value
  ? `${online.user?.name} · 在线收藏与余额`
  : online.connected && hasCurrentOnlineState() ? '服务器尚未支持在线抽卡，请更新服务端。' : '在线余额尚未同步，请刷新或重新登录。');

function readSnapshot(): GachaSnapshot {
  const raw = localStorage.getItem(GACHA_KEY);
  const snapshot = parseGacha(raw, CARDS);
  if (raw !== null && JSON.parse(raw).version !== 3) {
    try { localStorage.setItem(GACHA_KEY, JSON.stringify(snapshot)); } catch {
      throw new Error('旧版重复卡转换保存失败，请清理本地存储空间后重启软件重试。原存档和 Pitcoins 未变更。');
    }
  }
  return snapshot;
}
function initialSnapshot(): GachaSnapshot {
  try {
    const raw = localStorage.getItem(GACHA_KEY);
    const snapshot = parseGacha(raw, CARDS);
    if (raw !== null && JSON.parse(raw).version !== 3) {
      migrationPending.value = true;
      busy.value = true;
      return emptyGacha();
    }
    return snapshot;
  } catch (error) {
    storageError.value = error instanceof Error ? error.message : '无法读取本地抽卡存档。';
    return emptyGacha();
  }
}
let localSnapshot = initialSnapshot();
export const gacha = reactive<GachaSnapshot>(structuredClone(localSnapshot));
const walletCoins = ref(predict.coins);
watch(() => predict.coins, value => { walletCoins.value = value; }, { flush: 'sync' });
const localWallet = (local = walletCoins.value) => ({ local, online: 0, account: null });
export const availableCoins = computed(() => cloudMode.value
  ? (hasCurrentOnlineState() ? online.state?.economy?.coins ?? 0 : 0)
  : migrationPending.value ? 0 : spendable(gacha, localWallet()));

function showActiveSnapshot(): void {
  const snapshot = cloudMode.value
    ? hasCurrentOnlineState() ? online.state?.economy?.gacha ?? emptyGacha() : emptyGacha()
    : localSnapshot;
  Object.assign(gacha, snapshot);
}
watch([cloudAccount, () => online.state], showActiveSnapshot, { flush: 'sync', immediate: true });
function updateLocal(snapshot: GachaSnapshot): void {
  localSnapshot = snapshot;
  migrationPending.value = false;
  storageError.value = '';
  showActiveSnapshot();
}
function failed(error: unknown): { ok: false; cards: DrawnCard[]; error: string } {
  return { ok: false, cards: [], error: error instanceof Error ? error.message : '抽卡失败，请重试。' };
}
async function exclusive<T>(operation: () => T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(GACHA_KEY, operation);
  throw new Error('当前页面无法安全保存抽卡，请使用桌面版或 HTTPS 页面。');
}

let refreshing: Promise<void> | undefined;
export function refreshGacha(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const results = await Promise.allSettled([refreshCardCatalog(), ...(cloudMode.value ? [refreshOnline()] : [])]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  })().finally(() => { refreshing = undefined; });
  return refreshing;
}
interface PendingDraw { count: DrawCount; revision: number; requestId: string; configRevision?: number }
export const pendingDrawCount = ref<DrawCount | null>(null);
const pendingKey = (userId: string) => `overpitted.pending-draw:${JSON.stringify([online.server || location.origin, userId])}`;
watch(cloudAccount, () => {
  pendingDrawCount.value = null;
  if (!online.user) return;
  try {
    const saved = JSON.parse(localStorage.getItem(pendingKey(online.user.id)) ?? 'null');
    if (saved?.count === 1 || saved?.count === 10 || saved?.count === 100) pendingDrawCount.value = saved.count;
  } catch { /* drawOnline reports unreadable records without risking a new charge. */ }
}, { flush: 'sync', immediate: true });
async function drawOnline(count: DrawCount): Promise<{ ok: boolean; cards: DrawnCard[]; error?: string }> {
  const session = currentOnlineSession(), userId = online.user?.id;
  if (!userId || !cloudReady.value) throw new Error(economyMessage.value);
  const key = pendingKey(userId);
  let request: PendingDraw | undefined;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw) as PendingDraw;
      if (![1, 10, 100].includes(saved.count) || !Number.isSafeInteger(saved.revision) || typeof saved.requestId !== 'string'
        || (saved.configRevision !== undefined && (!Number.isSafeInteger(saved.configRevision) || saved.configRevision < 1))) throw new Error('invalid');
      request = saved;
    }
  } catch { throw new Error('无法读取待确认抽卡记录，请保留本机数据后重试。'); }
  if (request && request.count !== count) throw new Error(`上次${request.count === 100 ? '购盒' : request.count === 10 ? '购包' : '单张购买'}结果尚未确认，请先确认上次购买。`);
  if (!request) {
    const config = online.state!.economy!.gachaConfig;
    request = { count, revision: online.state!.economy!.revision, requestId: crypto.randomUUID(), ...(config ? { configRevision: config.revision } : {}) };
    try { localStorage.setItem(key, JSON.stringify(request)); } catch { throw new Error('无法保存待确认抽卡记录，本次未扣除 Pitcoins。'); }
    pendingDrawCount.value = count;
  }
  try {
    const result = await api<{ economy: PlayerEconomy; cards: DrawnCard[] }>('/gacha/draw', 'POST', request);
    if (session !== currentOnlineSession() || online.user?.id !== userId || !hasCurrentOnlineState()) throw new Error('抽卡结果保存在原账号，请切回该账号查看。');
    if (!Array.isArray(result.cards) || result.cards.length !== count || result.cards.some(card => !card || typeof card.cardId !== 'string' || typeof card.key !== 'string')) throw new Error('暂时无法确认抽卡结果，请重试同样的抽取按钮。');
    applyEconomy(result.economy, session, userId);
    if (result.cards.some(card => !CARDS.some(known => known.id === card.cardId))) await refreshCardCatalog({ afterMutation: true }).catch(() => {});
    if (session !== currentOnlineSession() || online.user?.id !== userId) throw new Error('抽卡结果保存在原账号，请切回该账号查看。');
    try { localStorage.removeItem(key); } catch { throw new Error('抽卡已完成但本机确认记录无法保存，请刷新后重试。'); }
    pendingDrawCount.value = null;
    return { ok: true, cards: result.cards };
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      try { localStorage.removeItem(key); } catch { /* The same id remains safe to retry. */ }
      if (session === currentOnlineSession()) pendingDrawCount.value = null;
      if (session === currentOnlineSession() && online.user?.id === userId) await refreshOnline().catch(() => {});
    }
    throw error;
  }
}
export async function drawCards(count: DrawCount): Promise<{ ok: boolean; cards: DrawnCard[]; error?: string }> {
  if (count !== 1 && count !== 10 && count !== 100) return failed(new Error('请选择购买一包或一盒。'));
  if (busy.value) return failed(new Error('正在开包，请稍候。'));
  busy.value = true;
  try {
    if (cloudMode.value) return await drawOnline(count);
    const account = cloudAccount.value;
    return await exclusive(() => {
      if (cloudAccount.value !== account) throw new Error('账号状态已变化，请重新抽卡。');
      const current = readSnapshot();
      const gross = readPitcoins(localStorage);
      walletCoins.value = gross;
      updateLocal(current);
      const { next, batch } = prepareDraw(current, count, LOCAL_DRAWABLE_CARDS, localWallet(gross), Math.random, Date.now(), crypto.randomUUID());
      try { localStorage.setItem(GACHA_KEY, JSON.stringify(next)); } catch { throw new Error('无法保存抽卡记录，本次未扣除 Pitcoins。请检查本地存储空间。'); }
      updateLocal(next);
      return { ok: true, cards: batch.cards };
    });
  } catch (error) {
    const result = failed(error);
    if (!cloudMode.value && (result.error.includes('存档') || result.error.includes('存储') || result.error.includes('保存'))) storageError.value = result.error;
    return result;
  } finally { busy.value = false; }
}
export const gachaReady: Promise<void> = migrationPending.value
  ? exclusive(() => { updateLocal(readSnapshot()); })
    .catch(error => { storageError.value = failed(error).error; })
    .finally(() => { busy.value = false; })
  : Promise.resolve();
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === GACHA_KEY || event.key === null) void exclusive(() => { updateLocal(readSnapshot()); }).catch(error => { storageError.value = failed(error).error; });
    if (event.key === 'overpitted.pitcoins.v1' || event.key === 'overpitted.coins' || event.key === null) {
      try { walletCoins.value = readPitcoins(localStorage); } catch { /* The next draw reports storage failures. */ }
    }
  });
}
