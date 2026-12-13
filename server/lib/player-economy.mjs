import { createHash, randomInt } from 'node:crypto';
import { emptyGacha, parseGacha, parseGachaConfig, prepareDraw, SINGLE_COST } from './gacha-rules.mjs';

export const INITIAL_COINS = 10_000;
export const MAX_COINS = 1_000_000_000;
const RECEIPT_LIMIT = 100;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const cryptoRandom = () => randomInt(0, 2 ** 48 - 1) / (2 ** 48 - 1);
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** All mutations run through the server's synchronous, atomic commit transaction. */
export function createPlayerEconomy({ getDb, commit, clock = Date.now, cards, rewards = () => 0, rules }) {
  function rewardTotal(db, userId) {
    const total = rewards(db, userId);
    if (!integer(total)) fail(500, '账号奖励数据无效');
    return total;
  }
  function seed(db, userId) {
    const total = rewardTotal(db, userId);
    return { userId, revision: 0, coins: Math.min(MAX_COINS, INITIAL_COINS + total), rewardTotal: total,
      gacha: emptyGacha(), receipts: [], adjustments: [] };
  }
  function assertUser(db, userId) {
    if (!db.users.some(user => user.id === userId)) fail(404, '账号不存在或已被删除');
  }
  function validate(record) {
    if (!object(record) || !integer(record.revision) || !integer(record.coins) || record.coins > MAX_COINS
      || !integer(record.rewardTotal) || !Array.isArray(record.receipts) || record.receipts.length > RECEIPT_LIMIT
      || !Array.isArray(record.adjustments) || record.adjustments.length > RECEIPT_LIMIT) fail(500, '账号资产记录无效');
    // Never repair a broken spending record into an empty wallet.
    record.gacha = parseGacha(JSON.stringify(record.gacha));
    return record;
  }
  function synchronize(db, record) {
    validate(record);
    const total = rewardTotal(db, record.userId);
    if (total !== record.rewardTotal) {
      record.coins = Math.min(MAX_COINS, Math.max(0, record.coins + total - record.rewardTotal));
      record.rewardTotal = total;
      advance(record);
    }
    return record;
  }
  function advance(record) {
    if (!Number.isSafeInteger(record.revision + 1)) fail(409, '账号资产版本已达上限');
    record.revision++;
  }
  function read(db, userId) {
    assertUser(db, userId);
    const saved = db.playerEconomies.find(record => record.userId === userId);
    return saved ? synchronize(db, structuredClone(saved)) : seed(db, userId);
  }
  function publicState(record) {
    return { revision: record.revision, coins: record.coins, gacha: structuredClone(record.gacha), ...(rules ? { gachaConfig: parseGachaConfig(rules()) } : {}) };
  }
  function state(userId) { return publicState(read(getDb(), userId)); }
  /** Call once after a database mutation, before it is saved, to keep reward revisions monotonic. */
  function syncRewards(db, userId) {
    if (!Array.isArray(db.playerEconomies)) fail(500, '账号资产数据库无效');
    const selected = userId === undefined ? db.users : db.users.filter(user => user.id === userId);
    for (const user of selected) {
      const record = db.playerEconomies.find(item => item.userId === user.id);
      if (record) synchronize(db, record);
      else db.playerEconomies.push(seed(db, user.id));
    }
  }
  function request(input, fields) {
    if (!object(input) || Object.keys(input).some(key => !fields.includes(key))
      || !integer(input.revision) || typeof input.requestId !== 'string'
      || !/^[A-Za-z0-9_-]{8,100}$/.test(input.requestId)
      || ['__proto__', 'constructor', 'prototype'].includes(input.requestId)) fail(400, '请提供有效的资产版本与操作编号');
  }
  function receipt(record, input, digest) {
    const previous = record.receipts.find(item => item.requestId === input.requestId);
    if (previous && previous.fingerprint !== digest) fail(409, '操作编号已用于其他请求，请刷新后重试');
    return previous;
  }
  function persist(db, record, item) {
    record.receipts = [...record.receipts, item].slice(-RECEIPT_LIMIT);
    const index = db.playerEconomies.findIndex(entry => entry.userId === record.userId);
    if (index === -1) db.playerEconomies.push(record); else db.playerEconomies[index] = record;
  }
  function draw(userId, input) {
    request(input, ['revision', 'count', 'requestId', 'configRevision']);
    if (input.count !== 1 && input.count !== 10 && input.count !== 100) fail(400, '请选择购买一包或一盒');
    if (input.configRevision !== undefined && (!integer(input.configRevision) || input.configRevision < 1)) fail(400, '抽卡配置版本无效');
    const digest = fingerprint(input.configRevision === undefined ? ['draw', input.revision, input.count] : ['draw', input.revision, input.count, input.configRevision]);
    const existing = read(getDb(), userId);
    const repeated = receipt(existing, input, digest);
    if (repeated) return { economy: publicState(existing), cards: structuredClone(repeated.cards) };
    return commit(db => {
      const record = read(db, userId);
      const config = rules ? parseGachaConfig(rules()) : undefined;
      if (input.configRevision !== undefined && input.configRevision !== (config?.revision ?? 1)) fail(409, '抽卡概率已更新，请查看新规则后重新抽取');
      if (input.revision !== record.revision) fail(409, '账号资产已更新，请刷新后重试');
      if (record.coins < input.count * SINGLE_COST) fail(409, 'Pitcoins 不足，参与预测可获得更多');
      let prepared;
      try {
        // The shared rules expect a gross wallet. Keep their spending/refund invariants while
        // the account balance remains independently adjustable by an administrator.
        prepared = prepareDraw(record.gacha, input.count, cards(), {
          local: record.coins + record.gacha.localSpent - record.gacha.recycledCoins, online: 0, account: null,
        }, cryptoRandom, clock(), input.requestId, config);
      } catch (error) { fail(409, error instanceof Error ? error.message : '卡池暂不可用'); }
      const coins = record.coins - prepared.batch.cost + prepared.batch.recycledCoins;
      if (!integer(coins) || coins > MAX_COINS) fail(409, '抽卡后的余额超出允许范围');
      parseGacha(JSON.stringify(prepared.next));
      record.coins = coins;
      record.gacha = prepared.next;
      advance(record);
      persist(db, record, { requestId: input.requestId, fingerprint: digest, type: 'draw', at: clock(), cards: prepared.batch.cards });
      return { economy: publicState(record), cards: structuredClone(prepared.batch.cards) };
    });
  }
  function adjust(userId, input) {
    request(input, ['revision', 'mode', 'amount', 'reason', 'requestId']);
    if (!['add', 'subtract', 'set'].includes(input.mode) || !integer(input.amount) || input.amount > MAX_COINS
      || (input.mode !== 'set' && input.amount === 0) || typeof input.reason !== 'string'
      || !input.reason.trim() || input.reason.trim().length > 200) fail(400, '请填写有效的调整方式、整数金额和 1–200 字原因');
    const reason = input.reason.trim();
    const digest = fingerprint(['adjust', input.revision, input.mode, input.amount, reason]);
    const existing = read(getDb(), userId);
    if (receipt(existing, input, digest)) return publicState(existing);
    return commit(db => {
      const record = read(db, userId);
      if (input.revision !== record.revision) fail(409, '账号资产已更新，请刷新后重试');
      const before = record.coins;
      const coins = input.mode === 'set' ? input.amount : before + (input.mode === 'add' ? input.amount : -input.amount);
      if (!integer(coins) || coins > MAX_COINS) fail(400, '调整后 Pitcoins 必须为 0–1000000000 的整数');
      record.coins = coins;
      advance(record);
      record.adjustments = [...record.adjustments, { requestId: input.requestId, mode: input.mode, amount: input.amount,
        reason, before, after: coins, at: clock() }].slice(-RECEIPT_LIMIT);
      persist(db, record, { requestId: input.requestId, fingerprint: digest, type: 'adjust', at: clock() });
      return publicState(record);
    });
  }
  // Legacy databases gain account wallets in memory at startup; the normal transaction
  // writes them with the next successful change. Reads never create files or reset saves.
  syncRewards(getDb());
  return { state, draw, adjust, syncRewards };
}
