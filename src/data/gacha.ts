/** F1 card defaults and configurable server odds, with collection-independent rolls and shared refunds.
 * Captured source values and explicit overrides are documented in docs/asoultappo-resonance.json. */
export type Rarity = 'common' | 'rare' | 'epic' | 'uncommon' | 'skin' | 'legendary';
export interface CollectibleCard {
  id: string;
  name: string;
  driver: string;
  team: string;
  series: string;
  number: string;
  rarity: Rarity;
  image: string;
  sourceUrl: string;
  imageUrl: string;
  orientation?: 'portrait' | 'landscape';
}

export const SINGLE_COST = 160;
export const TEN_COST = SINGLE_COST * 10;
export const GACHA_KEY = 'overpitted.gacha.v1';
export const HISTORY_LIMIT = 50;
export const PITY_LIMITS = { legendary: 400, skin: 200 } as const;
export const RECYCLE_COINS: Readonly<Record<Rarity, number>> = { common: 20, uncommon: 180, rare: 360, epic: 360, skin: 360, legendary: 360 };
const LEGACY_REFUNDS: Readonly<Record<Rarity, number>> = { common: 10, uncommon: 20, rare: 20, epic: 30, skin: 40, legendary: 40 };
export const RARITIES: ReadonlyArray<{ id: Rarity; label: string; color: string; weight: number }> = [
  { id: 'common', label: '普通', color: '#778798', weight: 80 },
  { id: 'rare', label: '稀有', color: '#438cde', weight: 12 },
  { id: 'epic', label: '史诗', color: '#a668d8', weight: 5 },
  { id: 'uncommon', label: '闪卡', color: '#d5a852', weight: 2.5 },
  { id: 'skin', label: '珍藏', color: '#da729d', weight: 0.4 },
  { id: 'legendary', label: '传奇', color: '#d7a444', weight: 0.1 },
];
export interface PityCounters { legendary: number; skin: number }
export interface GachaRules { rates: Record<Rarity, number>; pity: PityCounters }
export interface GachaConfig extends GachaRules { revision: number }
export const defaultGachaConfig = (): GachaConfig => ({ revision: 1, rates: baseRates(), pity: { ...PITY_LIMITS } });

/** Percentages use hundredths of one percent. Zero disables an individual pity. */
export function parseGachaConfig(value: unknown): GachaConfig {
  const bad = () => new Error('抽卡配置无效：概率需为 0–100 的数字（最多两位小数），合计 100%；保底需为 0–100000 的整数。');
  if (!record(value) || Object.keys(value).some(key => !['revision', 'rates', 'pity'].includes(key))
    || !integer(value.revision) || value.revision < 1 || !record(value.rates) || !record(value.pity)
    || Object.keys(value.rates).length !== RARITIES.length || Object.keys(value.pity).length !== 2) throw bad();
  const rates = {} as Record<Rarity, number>;
  let total = 0;
  for (const tier of RARITIES) {
    const rate = value.rates[tier.id];
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100
      || Math.abs(rate * 100 - Math.round(rate * 100)) > 1e-8) throw bad();
    total += Math.round(rate * 100);
    rates[tier.id] = Math.round(rate * 100) / 100;
  }
  if (total !== 10000) throw bad();
  const pity = { legendary: value.pity.legendary, skin: value.pity.skin };
  if (!integer(pity.legendary) || !integer(pity.skin) || pity.legendary > 100000 || pity.skin > 100000) throw bad();
  return { revision: value.revision, rates, pity: pity as PityCounters };
}

export interface CollectionEntry { count: number; firstAt: number; lastAt: number }
export interface DrawnCard { key: string; cardId: string; isNew: boolean; recycledCoins: number }
export interface DrawBatch { id: string; at: number; count: 1 | 10; cost: number; recycledCoins: number; cards: DrawnCard[]; economy?: 'resonance-v1' | 'fixed-v1'; gachaConfig?: GachaConfig }
export interface GachaSnapshot {
  version: 3;
  revision: number;
  collection: Record<string, CollectionEntry>;
  totalDraws: number;
  history: DrawBatch[];
  /** Lifetime duplicate count and credits, saved atomically with the collection and spending. */
  recycledCount: number;
  recycledCoins: number;
  pity: PityCounters;
  /** Cumulative gross rewards stay in their original wallets; this ledger records spending. */
  localSpent: number;
  onlineSpent: Record<string, number>;
}
export interface WalletBalance { local: number; online: number; account: string | null }

export const emptyGacha = (): GachaSnapshot => ({
  version: 3, revision: 0, collection: {}, totalDraws: 0, history: [], recycledCount: 0, recycledCoins: 0, pity: { legendary: 0, skin: 0 }, localSpent: 0, onlineSpent: {},
});
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const safeId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 500 && !['__proto__', 'constructor', 'prototype'].includes(value);
const corrupt = () => new Error('抽卡存档无法读取，请保留本地数据后重试。');

/** Fail closed on damaged spending data, so corruption cannot silently restore spent coins. */
export function parseGacha(raw: string | null, cards: readonly CollectibleCard[] = []): GachaSnapshot {
  if (raw === null) return emptyGacha();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw corrupt(); }
  if (!record(value) || ![1, 2, 3].includes(Number(value.version)) || typeof value.version !== 'number' || !integer(value.revision) || !integer(value.totalDraws)
    || !integer(value.localSpent) || !record(value.collection) || !record(value.onlineSpent)
    || !Array.isArray(value.history) || value.history.length > HISTORY_LIMIT) throw corrupt();
  const legacy = value.version === 1;
  const resonance = value.version === 3;
  if (resonance && (!record(value.pity) || !integer(value.pity.legendary) || !integer(value.pity.skin)
    || value.pity.legendary > value.totalDraws || value.pity.skin > value.totalDraws)) throw corrupt();
  if (!legacy && (!integer(value.recycledCount) || !integer(value.recycledCoins)
    || value.recycledCoins < value.recycledCount * 10 || value.recycledCoins > value.recycledCount * (resonance ? 360 : 40)
    || value.recycledCoins % 10 !== 0 || Object.hasOwn(value, 'favorites'))) throw corrupt();
  let total = 0;
  for (const [id, entry] of Object.entries(value.collection)) {
    if (!safeId(id) || !record(entry) || !integer(entry.count) || entry.count === 0 || !integer(entry.firstAt)
      || !integer(entry.lastAt) || entry.firstAt > entry.lastAt || (!legacy && entry.count !== 1)) throw corrupt();
    total += entry.count;
  }
  if (!Number.isSafeInteger(total) || total + (legacy ? 0 : Number(value.recycledCount)) !== value.totalDraws) throw corrupt();
  let spent = value.localSpent;
  for (const [account, amount] of Object.entries(value.onlineSpent)) {
    if (!safeId(account) || !integer(amount)) throw corrupt();
    spent += amount;
  }
  if (!Number.isSafeInteger(spent) || spent < value.totalDraws * 45 || spent > value.totalDraws * (resonance ? SINGLE_COST : 50)
    || spent % (resonance ? 10 : 50) !== 0) throw corrupt();
  if (legacy && (!Array.isArray(value.favorites)
    || value.favorites.some(id => !safeId(id) || !Object.hasOwn(value.collection as object, id))
    || new Set(value.favorites).size !== value.favorites.length)) throw corrupt();
  let historyCount = 0;
  let historyCost = 0;
  let historyCredits = 0;
  let historyDuplicates = 0;
  const batchIds = new Set<string>();
  const cardKeys = new Set<string>();
  for (const batch of value.history) {
    if (!record(batch) || !safeId(batch.id) || batchIds.has(batch.id) || !integer(batch.at) || (batch.count !== 1 && batch.count !== 10)
      || (batch.economy !== undefined && !['resonance-v1', 'fixed-v1'].includes(String(batch.economy)))
      || (!resonance && batch.economy !== undefined)
      || batch.cost !== (batch.economy !== undefined ? batch.count * SINGLE_COST : batch.count === 1 ? 50 : 450) || !Array.isArray(batch.cards)
      || batch.cards.length !== batch.count) throw corrupt();
    batchIds.add(batch.id);
    if (batch.gachaConfig !== undefined) parseGachaConfig(batch.gachaConfig);
    historyCount += batch.count;
    historyCost += Number(batch.cost);
    let credits = 0;
    for (const card of batch.cards) {
      if (!record(card) || !safeId(card.key) || cardKeys.has(card.key) || !safeId(card.cardId) || typeof card.isNew !== 'boolean'
        || !Object.hasOwn(value.collection, card.cardId)) throw corrupt();
      cardKeys.add(card.key);
      if (!card.isNew) historyDuplicates++;
      if (!legacy) {
        if (!integer(card.recycledCoins) || (card.isNew ? card.recycledCoins !== 0
          : !(batch.economy !== undefined ? [20, 180, 360] : [10, 20, 30, 40]).includes(card.recycledCoins))) throw corrupt();
        credits += card.recycledCoins;
      }
    }
    if (!legacy && batch.recycledCoins !== credits) throw corrupt();
    historyCredits += credits;
  }
  if (historyCount > value.totalDraws || historyCost > spent
    || (!legacy && (historyCredits > Number(value.recycledCoins) || historyDuplicates > Number(value.recycledCount)))) throw corrupt();
  if (legacy) {
    const byId = new Map(cards.map(card => [card.id, card]));
    const refund = (id: string) => {
      const card = byId.get(id);
      if (!card || !Object.hasOwn(LEGACY_REFUNDS, card.rarity)) throw new Error(`旧版重复卡 ${id} 缺少卡池资料，请保留存档后重试。`);
      // The two recategorized cards use their original four-tier refunds, not today's economy.
      return LEGACY_REFUNDS[card.rarity];
    };
    const migrated = emptyGacha();
    migrated.revision = value.revision + 1;
    if (!Number.isSafeInteger(migrated.revision)) throw corrupt();
    migrated.totalDraws = value.totalDraws;
    migrated.localSpent = value.localSpent;
    migrated.onlineSpent = value.onlineSpent as Record<string, number>;
    for (const [id, entry] of Object.entries(value.collection)) {
      const owned = entry as unknown as CollectionEntry;
      const extras = owned.count - 1;
      migrated.collection[id] = { ...owned, count: 1 };
      migrated.recycledCount += extras;
      if (extras) migrated.recycledCoins += extras * refund(id);
    }
    migrated.history = (value.history as unknown as DrawBatch[]).map(batch => {
      const drawn = batch.cards.map(card => ({ key: card.key, cardId: card.cardId, isNew: card.isNew, recycledCoins: card.isNew ? 0 : refund(card.cardId) }));
      return { id: batch.id, at: batch.at, count: batch.count, cost: batch.cost, cards: drawn, recycledCoins: drawn.reduce((sum, card) => sum + card.recycledCoins, 0) };
    });
    return parseGacha(JSON.stringify(migrated));
  }
  if (!resonance) {
    const migrated = { ...value, version: 3, revision: value.revision + 1, pity: { legendary: 0, skin: 0 } };
    return parseGacha(JSON.stringify(migrated));
  }
  return value as unknown as GachaSnapshot;
}

export function spendable(snapshot: GachaSnapshot, wallet: WalletBalance): number {
  return Math.max(0, wallet.local + snapshot.recycledCoins - snapshot.localSpent)
    + (wallet.account ? Math.max(0, wallet.online - (snapshot.onlineSpent[wallet.account] ?? 0)) : 0);
}

function unitRandom(random: () => number): number {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('随机抽取暂不可用，请重试。');
  return value;
}

/** Base tier probabilities stay fixed regardless of which faces the player owns. */
export function baseRates(): Record<Rarity, number> {
  return Object.fromEntries(RARITIES.map(r => [r.id, r.weight])) as Record<Rarity, number>;
}

/** Compatibility alias for older consumers; ownership never changes these probabilities. */
export function effectiveRates(_cards: readonly CollectibleCard[], _collection: GachaSnapshot['collection']): Record<Rarity, number> {
  return baseRates();
}

export function pickCard(cards: readonly CollectibleCard[], random: () => number = Math.random,
  _collection: GachaSnapshot['collection'] = {}, pity: PityCounters = { legendary: 0, skin: 0 }, config?: GachaConfig): CollectibleCard {
  const rules = config ? parseGachaConfig(config) : defaultGachaConfig();
  if (RARITIES.some(rarity => !cards.some(card => card.rarity === rarity.id))) throw new Error('卡池尚未准备好，请稍后重试。');
  const roll = unitRandom(random);
  let rarity: Rarity = 'common';
  const guaranteed = (['legendary', 'skin'] as const).find(tier => rules.pity[tier] > 0 && pity[tier] + 1 >= rules.pity[tier]);
  // Highest grade first; integer hundredths of a percent keep boundary rolls exact.
  let edge = 0;
  for (const tier of [...RARITIES].reverse()) {
    edge += Math.round(rules.rates[tier.id] * 100);
    if (guaranteed ? tier.id === guaranteed : roll < edge / 10000) { rarity = tier.id; break; }
  }
  const tier = cards.filter(card => card.rarity === rarity);
  return tier[Math.floor(unitRandom(random) * tier.length)]!;
}

/** Pure transaction preparation. The caller must persist next before showing the resulting cards. */
export function prepareDraw(
  current: GachaSnapshot, count: 1 | 10, cards: readonly CollectibleCard[], wallet: WalletBalance,
  random: () => number = Math.random, at = Date.now(), batchId = `${at}-${current.revision + 1}`,
  config?: GachaConfig,
): { next: GachaSnapshot; batch: DrawBatch } {
  if (count !== 1 && count !== 10) throw new Error('请选择单抽或十连。');
  const cost = count === 1 ? SINGLE_COST : TEN_COST;
  if (spendable(current, wallet) < cost) throw new Error('Pitcoins 不足，参与预测可获得更多。');
  const next = structuredClone(current);
  const localCost = Math.min(cost, Math.max(0, wallet.local + current.recycledCoins - current.localSpent));
  next.localSpent += localCost;
  if (wallet.account && localCost < cost) next.onlineSpent[wallet.account] = (next.onlineSpent[wallet.account] ?? 0) + cost - localCost;
  const drawn: DrawnCard[] = [];
  for (let i = 0; i < count; i++) {
    const card = pickCard(cards, random, next.collection, next.pity, config);
    const owned = next.collection[card.id];
    const recycledCoins = owned ? RECYCLE_COINS[card.rarity] : 0;
    drawn.push({ key: `${batchId}:${i}`, cardId: card.id, isNew: !owned, recycledCoins });
    if (owned) { next.recycledCount++; next.recycledCoins += recycledCoins; }
    next.collection[card.id] = { count: 1, firstAt: owned?.firstAt ?? at, lastAt: at };
    for (const tier of ['legendary', 'skin'] as const) next.pity[tier] = card.rarity === tier ? 0 : next.pity[tier] + 1;
  }
  const batch: DrawBatch = { id: batchId, at, count, cost, economy: 'fixed-v1', recycledCoins: drawn.reduce((sum, card) => sum + card.recycledCoins, 0), cards: drawn };
  if (config) batch.gachaConfig = parseGachaConfig(config);
  next.revision++;
  next.totalDraws += count;
  next.history = [batch, ...next.history].slice(0, HISTORY_LIMIT);
  return { next, batch };
}
