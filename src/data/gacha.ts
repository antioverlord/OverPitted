/** Digital odds calibrated to 2024 Chrome Hobby; see docs/gacha-realism.md.
 * Saved receipts retain their original prices; administrator probability configurations remain authoritative. */
import realism from './gacha-realism.json';
import legacyCardRefunds from './gacha-legacy-refunds.json';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'skin' | 'legendary';
export interface CollectibleCard {
  id: string;
  name: string;
  driver: string;
  team: string;
  series: string;
  setName?: string;
  setSlug?: string;
  subset?: string | null;
  parallel?: string | null;
  printRun?: number | null;
  serial?: string | null;
  sourceSlug?: string | null;
  rarityReason?: string;
  checklistUrl?: string;
  number: string;
  rarity: Rarity;
  image: string;
  sourceUrl: string;
  imageUrl: string;
  imageStatus?: 'available' | 'missing';
  orientation?: 'portrait' | 'landscape';
}

export const SINGLE_COST = 30;
const PREVIOUS_SINGLE_COST = 160;
export const TEN_COST = SINGLE_COST * 10;
export const PACK_SIZE = 10;
export const BOX_PACKS = 10;
export const PACK_COST = SINGLE_COST * PACK_SIZE;
export const BOX_COST = PACK_COST * BOX_PACKS;
export type DrawCount = 1 | 10 | 100;
export const GACHA_KEY = 'overpitted.gacha.v1';
export const HISTORY_LIMIT = 50;
export const RECYCLE_COINS: Readonly<Record<Rarity, number>> = { common: 20, uncommon: 180, rare: 360, epic: 720, skin: 1440, legendary: 3000 };
const refunds = Object.values(RECYCLE_COINS);
const LEGACY_REFUNDS: Readonly<Record<Rarity, number>> = { common: 10, uncommon: 20, rare: 20, epic: 30, skin: 40, legendary: 40 };
export const RARITIES: ReadonlyArray<{ id: Rarity; label: string; color: string; weight: number }> = [
  { id: 'common', label: '普通', color: '#778798', weight: realism.rates.common },
  { id: 'uncommon', label: '闪卡', color: '#a8b4c2', weight: realism.rates.uncommon },
  { id: 'rare', label: '稀有', color: '#438cde', weight: realism.rates.rare },
  { id: 'epic', label: '史诗', color: '#a668d8', weight: realism.rates.epic },
  { id: 'skin', label: '珍藏', color: '#da729d', weight: realism.rates.skin },
  { id: 'legendary', label: '传奇', color: '#d7a444', weight: realism.rates.legendary },
];
export interface GachaRules { rates: Record<Rarity, number> }
export interface GachaConfig extends GachaRules { revision: number }
export const defaultGachaConfig = (): GachaConfig => ({ revision: 1, rates: baseRates() });

/** Percentages use hundredths of one percent. Legacy pity settings are accepted but discarded. */
export function parseGachaConfig(value: unknown): GachaConfig {
  const bad = () => new Error('抽卡配置无效：概率需为 0–100 的数字（最多两位小数），合计 100%。');
  if (!record(value) || Object.keys(value).some(key => !['revision', 'rates', 'pity'].includes(key))
    || !integer(value.revision) || value.revision < 1 || !record(value.rates)
    || Object.keys(value.rates).length !== RARITIES.length) throw bad();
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
  return { revision: value.revision, rates };
}

export interface CollectionEntry { count: number; firstAt: number; lastAt: number }
export interface DrawnCard { key: string; cardId: string; isNew: boolean; recycledCoins: number }
export interface DrawBatch { id: string; at: number; count: DrawCount; cost: number; recycledCoins: number; cards: DrawnCard[]; economy?: 'resonance-v1' | 'fixed-v1' | 'fixed-v2'; gachaConfig?: GachaConfig }
export interface GachaSnapshot {
  version: 3;
  revision: number;
  collection: Record<string, CollectionEntry>;
  totalDraws: number;
  history: DrawBatch[];
  /** Lifetime duplicate count and credits, saved atomically with the collection and spending. */
  recycledCount: number;
  recycledCoins: number;
  /** Cumulative gross rewards stay in their original wallets; this ledger records spending. */
  localSpent: number;
  onlineSpent: Record<string, number>;
}
export interface WalletBalance { local: number; online: number; account: string | null }

export const emptyGacha = (): GachaSnapshot => ({
  version: 3, revision: 0, collection: {}, totalDraws: 0, history: [], recycledCount: 0, recycledCoins: 0, localSpent: 0, onlineSpent: {},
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
  if (!legacy && (!integer(value.recycledCount) || !integer(value.recycledCoins)
    || value.recycledCoins < value.recycledCount * 10 || value.recycledCoins > value.recycledCount * (resonance ? Math.max(...refunds) : 40)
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
  // Mixed old/new receipts keep their original spending; only new draws use the lower price.
  if (!Number.isSafeInteger(spent) || spent < value.totalDraws * (resonance ? SINGLE_COST : 45) || spent > value.totalDraws * (resonance ? PREVIOUS_SINGLE_COST : 50)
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
    if (!record(batch) || !safeId(batch.id) || batchIds.has(batch.id) || !integer(batch.at) || (batch.count !== 1 && batch.count !== 10 && batch.count !== 100)
      || (batch.economy !== undefined && !['resonance-v1', 'fixed-v1', 'fixed-v2'].includes(String(batch.economy)))
      || (!resonance && batch.economy !== undefined)
      || (batch.count === 100 && batch.economy !== 'fixed-v1' && batch.economy !== 'fixed-v2')
      || batch.cost !== (batch.economy === 'fixed-v2' ? batch.count * SINGLE_COST : batch.economy !== undefined ? batch.count * PREVIOUS_SINGLE_COST : batch.count === 1 ? 50 : 450) || !Array.isArray(batch.cards)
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
          : !(batch.economy === 'fixed-v2' ? refunds : batch.economy ? [20, 180, 360] : [10, 20, 30, 40]).includes(card.recycledCoins))) throw corrupt();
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
      // Reclassifying the catalog must not change refunds owed by a historical v1 save.
      if (Object.hasOwn(legacyCardRefunds, id)) return legacyCardRefunds[id as keyof typeof legacyCardRefunds];
      const card = byId.get(id);
      if (!card || !Object.hasOwn(LEGACY_REFUNDS, card.rarity)) throw new Error(`旧版重复卡 ${id} 缺少卡池资料，请保留存档后重试。`);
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
    const migrated = { ...value, version: 3, revision: value.revision + 1 };
    return parseGacha(JSON.stringify(migrated));
  }
  // Retire counters without changing saved collection, spending or historical receipts.
  delete value.pity;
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

/** 每批只分组一次，保留同品质卡片的目录顺序和每张两次随机取值。 */
function createPicker(cards: readonly CollectibleCard[], rules: GachaConfig) {
  const groups = new Map(RARITIES.map(({ id }) => [id, [] as CollectibleCard[]]));
  for (const card of cards) {
    if (card.imageStatus !== 'missing') groups.get(card.rarity)?.push(card);
  }
  let edge = 0;
  const tiers = [...RARITIES].reverse().map(({ id }) => {
    const pool = groups.get(id)!;
    if (!pool.length) throw new Error('卡池尚未准备好，请稍后重试。');
    edge += Math.round(rules.rates[id] * 100);
    return { pool, limit: edge / 10000 };
  });
  return (random: () => number) => {
    const roll = unitRandom(random);
    const { pool } = tiers.find(tier => roll < tier.limit)!;
    return pool[Math.floor(unitRandom(random) * pool.length)]!;
  };
}

export function pickCard(cards: readonly CollectibleCard[], random: () => number = Math.random,
  _collection: GachaSnapshot['collection'] = {}, config?: GachaConfig): CollectibleCard {
  return createPicker(cards, config ? parseGachaConfig(config) : defaultGachaConfig())(random);
}

/** Pure transaction preparation. The caller must persist next before showing the resulting cards. */
export function prepareDraw(
  current: GachaSnapshot, count: DrawCount, cards: readonly CollectibleCard[], wallet: WalletBalance,
  random: () => number = Math.random, at = Date.now(), batchId = `${at}-${current.revision + 1}`,
  config?: GachaConfig,
): { next: GachaSnapshot; batch: DrawBatch } {
  if (count !== 1 && count !== 10 && count !== 100) throw new Error('请选择购买一包或一盒。');
  const cost = count * SINGLE_COST;
  if (spendable(current, wallet) < cost) throw new Error('Pitcoins 不足，参与预测可获得更多。');
  const next = structuredClone(current);
  delete (next as GachaSnapshot & { pity?: unknown }).pity;
  const localCost = Math.min(cost, Math.max(0, wallet.local + current.recycledCoins - current.localSpent));
  next.localSpent += localCost;
  if (wallet.account && localCost < cost) next.onlineSpent[wallet.account] = (next.onlineSpent[wallet.account] ?? 0) + cost - localCost;
  const drawn: DrawnCard[] = [];
  const rules = config ? parseGachaConfig(config) : defaultGachaConfig();
  const pick = createPicker(cards, rules);
  for (let i = 0; i < count; i++) {
    const card = pick(random);
    const owned = next.collection[card.id];
    const recycledCoins = owned ? RECYCLE_COINS[card.rarity] : 0;
    drawn.push({ key: `${batchId}:${i}`, cardId: card.id, isNew: !owned, recycledCoins });
    if (owned) { next.recycledCount++; next.recycledCoins += recycledCoins; }
    next.collection[card.id] = { count: 1, firstAt: owned?.firstAt ?? at, lastAt: at };
  }
  const batch: DrawBatch = { id: batchId, at, count, cost, economy: 'fixed-v2', recycledCoins: drawn.reduce((sum, card) => sum + card.recycledCoins, 0), cards: drawn };
  batch.gachaConfig = rules;
  next.revision++;
  next.totalDraws += count;
  next.history = [batch, ...next.history].slice(0, HISTORY_LIMIT);
  return { next, batch };
}
