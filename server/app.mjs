import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve, sep, extname } from 'node:path';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { f1Rounds, f1Results } from './lib/f1-sync.mjs';
import { handleNewsRequest } from './lib/f1-news.mjs';
import { createAdminContent, imageUrl, questionImages } from './lib/admin-content.mjs';
import { createPlayerEconomy } from './lib/player-economy.mjs';
import { createGachaConfig } from './lib/gacha-config.mjs';
import { createSeasonContent, initializeSeasonContent } from './lib/season-content.mjs';
import { createHttpResponses } from './lib/http-response.mjs';
import { resolveCardAsset } from './lib/card-assets.mjs';
import { fetchPrediction } from './lib/f1-predict.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const hash = value => createHash('sha256').update(value).digest('hex');
const text = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const publicUser = u => ({ id: u.id, name: u.name });

export function createGameServer({ dataDir, distDir, cardAssetsDir = resolve(dataDir, 'cards'), adminKey, clock = Date.now, origins = [] }) {
  mkdirSync(dataDir, { recursive: true });
  const file = resolve(dataDir, 'game.json');
  const keyFile = resolve(dataDir, 'admin-key.txt');
  const key = adminKey || (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : randomBytes(32).toString('hex'));
  if (!adminKey && !existsSync(keyFile)) writeFileSync(keyFile, key + '\n', { mode: 0o600 });
  let db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: 1, users: [], sessions: [], rounds: [], entries: [] };
  if (db.version !== 1 || !['users', 'sessions', 'rounds', 'entries'].every(k => Array.isArray(db[k]))) throw new Error('比赛数据库格式错误，请恢复备份；不会覆盖原文件');
  for (const field of ['redeemCodes', 'redemptions', 'playerEconomies']) {
    if (db[field] === undefined) db[field] = [];
    if (!Array.isArray(db[field])) throw new Error('兑换数据库格式错误，请恢复备份；不会覆盖原文件');
  }
  if (db.cardCatalog === undefined) db.cardCatalog = { revision: 1, cards: [] };
  if (!Number.isSafeInteger(db.cardCatalog?.revision) || !Array.isArray(db.cardCatalog?.cards)) throw new Error('卡池数据库格式错误，请恢复备份');
  initializeSeasonContent(db);
  let economy;
  const commit = mutate => {
    const next = structuredClone(db);
    const result = mutate(next);
    economy?.syncRewards(next);
    writeFileSync(file + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 });
    if (existsSync(file)) writeFileSync(file + '.bak', readFileSync(file), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    db = next;
    return result;
  };
  const limits = new Map();
  function limit(req, kind, max, identity = req.socket.remoteAddress) {
    const id = `${identity}:${kind}`;
    const now = clock();
    for (const [k, v] of limits) if (v.until <= now) limits.delete(k);
    const bucket = limits.get(id) || { count: 0, until: now + 60000 };
    if (++bucket.count > max) fail(429, '操作太频繁，请一分钟后重试');
    limits.set(id, bucket);
  }
  const bearer = req => (req.headers.authorization || '').replace(/^Bearer /, '');
  function user(req, required = true) {
    const session = db.sessions.find(s => s.token === hash(bearer(req)) && s.expires > clock());
    const found = session && db.users.find(u => u.id === session.userId && !u.disabled);
    if (!found && required) fail(401, '请先登录，或重新登录已过期的账号');
    return found;
  }
  function admin(req) {
    limit(req, 'admin', 120);
    if (!equal(hash(bearer(req)), hash(key))) fail(401, '管理员密钥不正确');
  }
  async function body(req, maxBytes = 65536) {
    if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, '请求必须为 JSON');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) fail(413, '请求内容过大');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'JSON 格式错误'); }
  }
  const phase = r => r.result ? 'settled' : clock() >= Date.parse(r.deadline) ? 'locked' : r.published ? 'open' : 'draft';
  const list = v => (Array.isArray(v) ? v : v == null ? [] : [v]);
  const ranked = r => !r.source || r.source === 'hunao';
  const validAnswer = (q, value) => {
    const picked = list(value);
    return picked.length === (q.multi ?? 1) && new Set(picked).size === picked.length &&
      picked.every(v => typeof v === 'string' && q.options.includes(v));
  };
  /** 与官方题型一致：命中选项、领奖台名次奖励，以及每场一道双倍题。 */
  const score = (r, e) => {
    let points = 0;
    let correct = 0;
    let total = 0;
    for (const q of r.questions) {
      total += q.multi ?? 1;
      const picked = list(e.answers[q.id]).slice(0, q.multi ?? 1);
      const truth = list(r.result[q.id]);
      const seen = new Set();
      picked.forEach((value, position) => {
        if (seen.has(value) || !truth.includes(value)) return;
        seen.add(value);
        correct++;
        points += (q.optionPoints?.[value] ?? q.points ?? 0) *
          (q.ordered && truth[position] === value ? 2 : 1) * (e.boost === q.id ? 2 : 1) * (q.multiplier ?? 1) * (r.multiplier ?? 1);
      });
    }
    return { points, correct, total };
  };
  function board(rounds) {
    const roundById = new Map(rounds.filter(ranked).map(r => [r.id, r]));
    const userById = new Map(db.users.map(u => [u.id, u]));
    const rows = new Map();
    for (const e of db.entries) {
      const r = roundById.get(e.roundId);
      if (!r) continue;
      const u = userById.get(e.userId);
      if (!u || u.disabled) continue;
      if (!rows.has(u.id)) rows.set(u.id, { ...publicUser(u), points: 0, correct: 0, total: 0, played: 0, settled: 0 });
      const row = rows.get(u.id);
      row.played++;
      if (r.result) { const s = score(r, e); row.points += s.points; row.correct += s.correct; row.total += s.total; row.settled++; }
    }
    const sorted = [...rows.values()].sort((a, b) => b.points - a.points || b.correct - a.correct || a.name.localeCompare(b.name));
    return sorted.map(r => ({ ...r, rank: sorted.findIndex(x => x.points === r.points && x.correct === r.correct) + 1, rate: r.total ? Math.round(100 * r.correct / r.total) : null }));
  }
  function multiplier(value) {
    if (value === undefined) return 1;
    if (!Number.isInteger(value) || value < 1 || value > 100) fail(400, '积分倍数需为 1–100 的整数');
    return value;
  }
  function validateQuestions(input) {
    if (!Array.isArray(input) || input.length < 1 || input.length > 30) fail(400, '每场需要 1–30 道题');
    const ids = new Set();
    return input.map(q => {
      if (!q || !/^[a-zA-Z0-9_-]{1,64}$/.test(q.id) || ids.has(q.id) || !text(q.label, 1, 200) || !Number.isInteger(q.points) || q.points < 0 || q.points > 1000 || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 30 || !q.options.every(o => text(o, 1, 100) && !o.includes('|')) || new Set(q.options.map(o => o.trim())).size !== q.options.length) fail(400, '题目需有独立编号、标题、0–1000 积分和 2–30 个不重复选项；选项不能含 |');
      ids.add(q.id);
      const options = q.options.map(o => o.trim());
      const multi = q.multi ?? 1;
      if (!Number.isInteger(multi) || multi < 1 || multi > Math.min(10, options.length)) fail(400, '选择数量必须为 1–10 且不能超过选项数量');
      const kind = q.kind ?? (multi > 1 ? 'driver' : 'choice');
      const presentation = q.presentation ?? (kind === 'choice' ? 'choices' : 'picker');
      const ordered = q.ordered ?? presentation === 'podium';
      if (!['driver', 'team', 'choice'].includes(kind) || !['podium', 'picker', 'duel', 'range', 'choices'].includes(presentation) || typeof ordered !== 'boolean') fail(400, '题型或展示方式无效');
      if ((presentation === 'podium' && (kind !== 'driver' || multi !== 3 || !ordered)) ||
          (presentation !== 'podium' && ordered) ||
          (presentation === 'picker' && kind === 'choice') ||
          (['duel', 'range', 'choices'].includes(presentation) && multi !== 1) ||
          (presentation === 'duel' && options.length !== 2) ||
          (presentation === 'range' && kind !== 'choice')) fail(400, '题型、选项数量和选择数量不匹配');
      if (q.hint !== undefined && (typeof q.hint !== 'string' || q.hint.length > 500)) fail(400, '题目说明不能超过 500 字');
      const readMap = (field, fallback, valid) => {
        const map = q[field];
        if (map === undefined || map === null) return undefined;
        if (typeof map !== 'object' || Array.isArray(map) || Object.entries(map).some(([key, value]) => !q.options.includes(key) || !valid(value))) fail(400, '选项积分、机会或车队信息无效');
        return Object.fromEntries(options.map((value, i) => [value, Object.hasOwn(map, q.options[i]) ? map[q.options[i]] : fallback]));
      };
      const optionPoints = readMap('optionPoints', q.points, n => Number.isInteger(n) && n >= 0 && n <= 1000);
      const optionChances = readMap('optionChances', 0, n => Number.isFinite(n) && n >= 0 && n <= 100);
      const optionTeams = readMap('optionTeams', '', s => typeof s === 'string' && s.length <= 100);
      const image = imageUrl(q.image);
      const optionImages = questionImages(q.optionImages, q.options);
      return { id: q.id, label: q.label.trim(), points: q.points, multiplier: multiplier(q.multiplier), options, kind, presentation, multi, ordered,
        ...(image ? { image } : {}), ...(Object.keys(optionImages).length ? { optionImages: Object.fromEntries(q.options.map((value,i)=>[options[i],optionImages[value]]).filter(([, url])=>url)) } : {}),
        ...(q.hint ? { hint: q.hint.trim() } : {}), ...(optionPoints ? { optionPoints } : {}),
        ...(optionChances ? { optionChances } : {}), ...(optionTeams ? { optionTeams } : {}) };
    });
  }
  function validateRound(b) {
    if (!b || !text(b.title, 1, 100) || !Number.isInteger(b.season) || b.season < 1950 || b.season > 2200 || !Number.isFinite(Date.parse(b.deadline))) fail(400, '请填写比赛名称、赛季和有效的截止时间');
    const source = b.source ?? 'hunao';
    if (!['hunao', 'official'].includes(source)) fail(400, '预测来源无效');
    const image = imageUrl(b.image);
    return { title: b.title.trim(), season: b.season, deadline: new Date(b.deadline).toISOString(), source, multiplier: multiplier(b.multiplier), questions: validateQuestions(b.questions), ...(image ? { image } : {}) };
  }
  const hasEntries = r => !!r.hasEntries || db.entries.some(e => e.roundId === r.id);
  function managedUser(u) {
    const entries = db.entries.filter(e => e.userId === u.id);
    const rounds = new Map(db.rounds.filter(r => r.published && ranked(r) && r.result).map(r => [r.id, r]));
    const balance = economy.state(u.id);
    return { ...publicUser(u), disabled: !!u.disabled, revision: u.revision ?? 1, economy: { revision: balance.revision, coins: balance.coins },
      created: u.createdAt ?? null, lastLogin: u.lastLoginAt ?? null,
      entries: entries.length, activeSessions: db.sessions.filter(s => s.userId === u.id && s.expires > clock()).length,
      points: entries.reduce((sum, e) => sum + (rounds.has(e.roundId) ? score(rounds.get(e.roundId), e).points : 0), 0) };
  }
  function normalizedCode(value) {
    if (typeof value !== 'string' || value.length > 96 || !/^[A-Za-z0-9 -]+$/.test(value.trim())) fail(400, '兑换码需为 8–48 位英文字母、数字或连字符');
    const normalized = value.trim().replace(/[ -]/g, '').toUpperCase();
    if (normalized.length < 8 || normalized.length > 48) fail(400, '兑换码需为 8–48 位英文字母、数字或连字符');
    return normalized;
  }
  function redemptionBalance(data, userId) {
    return data.redemptions.filter(r => r.userId === userId).reduce((sum, r) => sum + r.amount, 0);
  }
  const content = createAdminContent({ getDb: () => db, commit, dataDir });
  const gachaConfig = createGachaConfig({ getDb: () => db, commit });
  const seasonContent = createSeasonContent({ getDb: () => db, commit });
  economy = createPlayerEconomy({ getDb: () => db, commit, clock, cards: content.activeCards,
    rules: () => gachaConfig.state(),
    rewards(data, userId) {
      const rounds = new Map(data.rounds.filter(r => r.published && ranked(r) && r.result).map(r => [r.id, r]));
      return redemptionBalance(data, userId) + data.entries.filter(e => e.userId === userId && rounds.has(e.roundId)).reduce((sum,e)=>sum + score(rounds.get(e.roundId),e).points,0);
    },
  });
  const publicRedemption = r => ({ id: r.id, codeId: r.codeId, label: r.label, amount: r.amount, at: r.at });
  function managedCode(code, data = db) {
    return { id: code.id, label: code.label, amount: code.amount, enabled: code.enabled, revision: code.revision,
      createdAt: code.createdAt, expiresAt: code.expiresAt, maxUses: code.maxUses, codeHint: code.codeHint,
      usedCount: data.redemptions.filter(r => r.codeId === code.id).length };
  }
  const responses = createHttpResponses();
  const json = responses.json;
  const catalogJson = res => responses.cachedJson(res, 200, db.cardCatalog.revision, () => content.catalog());
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = req.headers.origin;
    const ownOrigin = `http://${req.headers.host}`;
    if (origin && origin !== ownOrigin) {
      const allowed = typeof origins === 'function' ? origins() : origins;
      if (!['ovp://app', ...allowed].includes(origin)) return json(res, 403, { error: '此网站未获准连接服务器' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Expose-Headers', 'ETag');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, If-None-Match' }); res.end(); return;
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      if (content.serveMedia(path, method, res)) return;
      if (path === '/f1/predict' && method === 'GET') {
        limit(req, 'predict', 90);
        const id = url.searchParams.get('gameday');
        if (id !== null && !/^\d{1,6}$/.test(id)) return json(res, 400, { error: '无效的预测赛站' });
        try { return json(res, 200, await fetchPrediction(id)); }
        catch { return json(res, 502, { error: '官网题库暂不可用' }); }
      }
      if (path === '/f1/news' || path.startsWith('/f1/news/')) {
        limit(req, 'news', 120);
        if (await handleNewsRequest(req, res)) return;
      }
      if (path.startsWith('/api/')) {
        limit(req, 'all', 300);
        if (path === '/api/health' && method === 'GET') return json(res, 200, { ok: true, now: clock() });
        if (path === '/api/cards' && ['GET', 'HEAD'].includes(method)) return catalogJson(res);
        if (path === '/api/gacha/config' && method === 'GET') return json(res, 200, gachaConfig.state());
        if (path === '/api/season-content' && method === 'GET') return json(res, 200, seasonContent.read());
        if (path === '/api/economy' && method === 'GET') return json(res, 200, economy.state(user(req).id));
        if (path === '/api/gacha/draw' && method === 'POST') {
          const b = await body(req), u = user(req);
          limit(req, 'draw', 60, u.id);
          return json(res, 200, economy.draw(u.id, b));
        }
        if (['/api/register', '/api/login'].includes(path) && method === 'POST') {
          limit(req, 'auth', 15);
          const b = await body(req);
          if (!b || !text(b.name, 2, 24) || typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 128) fail(400, '昵称需 2–24 个字符，密码需 8–128 个字符');
          const name = b.name.trim();
          let u = db.users.find(u => u.name.toLowerCase() === name.toLowerCase());
          const registering = path === '/api/register';
          if (registering && u) fail(409, '此昵称已经注册，请登录或换一个');
          const salt = u?.salt || randomBytes(16).toString('hex');
          const password = scryptSync(b.password, salt, 64).toString('hex');
          if (!registering && (!u || !equal(password, u.password))) fail(401, '昵称或密码不正确');
          if (!registering && u.disabled) fail(403, '账号已被封禁，请联系管理员');
          if (registering) u = { id: randomUUID(), name, salt, password, createdAt: clock(), revision: 1, disabled: false };
          const token = randomBytes(32).toString('hex');
          commit(d => {
            if (registering) d.users.push(u);
            d.users.find(x => x.id === u.id).lastLoginAt = clock();
            d.sessions = d.sessions.filter(s => s.expires > clock());
            d.sessions.push({ token: hash(token), userId: u.id, expires: clock() + 30 * 86400000 });
          });
          return json(res, 200, { token, user: publicUser(u) });
        }
        if (path === '/api/logout' && method === 'POST') {
          commit(d => { d.sessions = d.sessions.filter(s => s.token !== hash(bearer(req))); });
          return json(res, 200, { ok: true });
        }
        if (path === '/api/redeem' && method === 'POST') {
          const u = user(req);
          limit(req, 'redeem', 20);
          limit(req, 'redeem-account', 10, u.id);
          const b = await body(req);
          if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => k !== 'code')) fail(400, '请提交兑换码');
          user(req); // A logout or ban during body upload revokes redemption too.
          const codeHash = hash(normalizedCode(b.code));
          // Validation, once-per-account checks and the credit all use the same synchronous transaction.
          const receipt = commit(d => {
            const code = d.redeemCodes.find(c => c.codeHash === codeHash);
            if (!code || !code.enabled) fail(400, '兑换码无效或已停用');
            if (code.expiresAt !== null && code.expiresAt <= clock()) fail(410, '兑换码已过期');
            if (d.redemptions.some(r => r.userId === u.id && r.codeId === code.id)) fail(409, '此账号已经使用过该兑换码');
            if (code.maxUses !== null && d.redemptions.filter(r => r.codeId === code.id).length >= code.maxUses) fail(409, '兑换码已领完');
            if (!Number.isSafeInteger(redemptionBalance(d, u.id) + code.amount)) fail(409, '账号兑换余额已达上限');
            const redemption = { id: randomUUID(), codeId: code.id, userId: u.id, label: code.label, amount: code.amount, at: clock() };
            d.redemptions.push(redemption);
            return { ok: true, redemption: publicRedemption(redemption), redemptionCoins: redemptionBalance(d, u.id) };
          });
          return json(res, 200, { ...receipt, economy: economy.state(u.id) });
        }
        if (path === '/api/state' && method === 'GET') {
          const u = user(req, false);
          const rounds = db.rounds.filter(r => r.published);
          const season = Number(url.searchParams.get('season')) || Math.max(new Date(clock()).getFullYear(), ...rounds.map(r => r.season));
          const selected = rounds.filter(r => r.season === season);
          const scoredRounds = new Map(rounds.filter(r => ranked(r) && r.result).map(r => [r.id, r]));
          const points = u ? db.entries.filter(e => e.userId === u.id && scoredRounds.has(e.roundId))
            .reduce((sum, e) => sum + score(scoredRounds.get(e.roundId), e).points, 0) : 0;
          return json(res, 200, {
            now: clock(), user: u ? publicUser(u) : null, season, points, economy: u ? economy.state(u.id) : null,
            redemptionCoins: u ? redemptionBalance(db, u.id) : 0,
            redemptions: u ? db.redemptions.filter(r => r.userId === u.id).slice(-20).reverse().map(publicRedemption) : [],
            seasons: [...new Set([season, ...rounds.map(r => r.season)])].sort((a, b) => b - a),
            rounds: selected.map(r => {
              const mine = u ? db.entries.find(e => e.roundId === r.id && e.userId === u.id) : null;
              return { ...r, hasEntries: hasEntries(r), phase: phase(r), participants: db.entries.filter(e => e.roundId === r.id).length,
                mine: mine ? { ...mine, ...(r.result ? { score: score(r, mine) } : {}) } : null,
                leaderboard: board([r]) };
            }), leaderboard: board(selected),
          });
        }
        const submit = /^\/api\/rounds\/([\w-]+)\/entry$/.exec(path);
        if (submit && method === 'PUT') {
          const b = await body(req);
          const u = user(req);
          const r = db.rounds.find(r => r.id === submit[1] && r.published);
          if (!r) fail(404, '比赛不存在');
          if (phase(r) !== 'open') fail(409, '预测已截止或已结算');
          if (b?.revision !== r.revision) fail(409, '题目已更新，请刷新后重新作答');
          if (!r.questions.every(q => validAnswer(q, b?.answers?.[q.id]))) fail(400, '请完成所有题目并选择有效选项');
          const boost = b.boost ?? '';
          if (typeof boost !== 'string' || (boost && !r.questions.some(q => q.id === boost))) fail(400, '每场只能为一道有效题目使用双倍卡');
          const entry = {
            userId: u.id,
            roundId: r.id,
            answers: Object.fromEntries(r.questions.map(q => [q.id, (q.multi ?? 1) > 1 ? list(b.answers[q.id]) : list(b.answers[q.id])[0]])),
            boost,
            at: clock(),
          };
          commit(d => {
            d.entries = d.entries.filter(e => !(e.userId === u.id && e.roundId === r.id)); d.entries.push(entry);
            d.rounds.find(x => x.id === r.id).hasEntries = true;
          });
          return json(res, 200, entry);
        }
        if (path.startsWith('/api/admin/')) {
          admin(req);
          if (path === '/api/admin/gacha/config' && method === 'GET') return json(res, 200, gachaConfig.state());
          if (path === '/api/admin/gacha/config' && method === 'PUT') return json(res, 200, gachaConfig.save(await body(req)));
          if (path === '/api/admin/season-content' && method === 'GET') return json(res, 200, seasonContent.read());
          if (path === '/api/admin/season-content/schedule' && method === 'PUT') return json(res, 200, seasonContent.saveSchedule(await body(req)));
          if (path === '/api/admin/season-content/schedule' && method === 'DELETE') return json(res, 200, seasonContent.deleteSchedule(await body(req)));
          if (path === '/api/admin/season-content/image' && method === 'PUT') return json(res, 200, seasonContent.saveImage(await body(req)));
          if (path === '/api/admin/season-content/image' && method === 'DELETE') return json(res, 200, seasonContent.deleteImage(await body(req)));
          if (path === '/api/admin/media' && method === 'POST') {
            limit(req, 'media-upload', 30);
            return json(res, 201, content.upload(await body(req, 3 * 1024 * 1024)));
          }
          if (path === '/api/admin/cards' && ['GET', 'HEAD'].includes(method)) return catalogJson(res);
          if (path === '/api/admin/cards' && method === 'POST') return json(res, 201, content.saveCard(null, await body(req)));
          const cardEdit = /^\/api\/admin\/cards\/([\w-]+)$/.exec(path);
          if (cardEdit && method === 'PUT') return json(res, 200, content.saveCard(cardEdit[1], await body(req)));
          const balanceEdit = /^\/api\/admin\/users\/([\w-]+)\/pitcoins$/.exec(path);
          if (balanceEdit && method === 'POST') {
            const b = await body(req);
            if (!db.users.some(u => u.id === balanceEdit[1])) fail(404, '账号不存在或已被删除');
            return json(res, 200, economy.adjust(balanceEdit[1], b));
          }
          if (path === '/api/admin/redeem-codes' && method === 'GET') return json(res, 200, db.redeemCodes.slice().reverse().map(c => managedCode(c)));
          if (path === '/api/admin/redeem-codes' && method === 'POST') {
            const b = await body(req);
            if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['label', 'amount', 'code', 'maxUses', 'expiresAt'].includes(k))
              || !text(b.label, 1, 80) || !Number.isSafeInteger(b.amount) || b.amount < 1 || b.amount > 1000000) fail(400, '请填写 1–80 字名称和 1–1000000 Pitcoins 奖励');
            const maxUses = b.maxUses ?? null;
            if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000000)) fail(400, '总领取次数需为 1–1000000，留空表示不限');
            const expiresAt = b.expiresAt == null ? null : typeof b.expiresAt === 'string' ? Date.parse(b.expiresAt) : NaN;
            if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= clock())) fail(400, '有效期必须为未来的日期和时间');
            const candidate = b.code === undefined ? randomBytes(12).toString('hex').toUpperCase().match(/.{4}/g).join('-') : b.code;
            const normalized = normalizedCode(candidate);
            const code = candidate.trim().toUpperCase();
            const entry = { id: randomUUID(), label: b.label.trim(), amount: b.amount, codeHash: hash(normalized),
              codeHint: '••••-' + normalized.slice(-4), enabled: true, revision: 1, createdAt: clock(), expiresAt, maxUses };
            commit(d => {
              if (d.redeemCodes.some(c => c.codeHash === entry.codeHash)) fail(409, '此兑换码已存在，请使用其他兑换码');
              d.redeemCodes.push(entry);
            });
            return json(res, 201, { ...managedCode(entry), code });
          }
          const redeemMatch = /^\/api\/admin\/redeem-codes\/([\w-]+)$/.exec(path);
          if (redeemMatch) {
            if (method !== 'PUT') fail(405, '不支持的操作');
            const b = await body(req);
            if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['revision', 'enabled'].includes(k)) || typeof b.enabled !== 'boolean' || !Number.isSafeInteger(b.revision)) fail(400, '请提交当前版本和启用状态');
            const updated = commit(d => {
              const code = d.redeemCodes.find(c => c.id === redeemMatch[1]);
              if (!code) fail(404, '兑换码不存在');
              if (b.revision !== code.revision) fail(409, '兑换码已更新，请刷新列表后重试');
              code.enabled = b.enabled;
              code.revision++;
              return managedCode(code, d);
            });
            return json(res, 200, updated);
          }
          if (path === '/api/admin/f1/sync' && method === 'POST') {
            const b = await body(req);
            const season = Number(b?.season) || new Date(clock()).getFullYear();
            const rounds = await f1Rounds(season, { log: (m) => console.log(`[f1] ${m}`) });
            const created = [];
            let updated = 0;
            commit(d => {
              for (const r of rounds) {
                const exist = d.rounds.find(x => x.source === 'f1' && x.season === season && x.slug === r.slug);
                if (exist) {
                  const lockedByEntry = exist.hasEntries || d.entries.some(e => e.roundId === exist.id);
                  if (!lockedByEntry && !exist.result) {
                    Object.assign(exist, { title: r.title, deadline: r.deadline, questions: r.questions, revision: exist.revision + 1 });
                    updated++;
                  }
                  continue;
                }
                d.rounds.push({
                  id: randomUUID(), season, slug: r.slug, round: r.round,
                  title: r.title, city: r.city, country: r.country,
                  deadline: r.deadline, questions: r.questions,
                  published: b?.publish === true, revision: 1, result: null, source: 'f1',
                });
                created.push(r.slug);
              }
            });
            return json(res, 200, { season, total: rounds.length, created, updated });
          }
          if (path === '/api/admin/f1/settle' && method === 'POST') {
            const b = await body(req);
            const season = Number(b?.season) || new Date(clock()).getFullYear();
            const results = await f1Results(season, { log: (m) => console.log(`[f1] ${m}`) });
            const settled = [];
            commit(d => {
              for (const r of d.rounds) {
                if (r.source !== 'f1' || r.season !== season || !r.slug || r.result) continue;
                const ans = results[r.slug];
                if (!ans || Date.parse(r.deadline) > clock()) continue;
                Object.assign(r, { result: ans, revision: r.revision + 1 });
                settled.push(r.slug);
              }
            });
            return json(res, 200, { season, settled });
          }
          if (path === '/api/admin/users' && method === 'GET') {
            return json(res, 200, db.users.map(managedUser));
          }
          const userMatch = /^\/api\/admin\/users\/([\w-]+)(?:\/(password))?$/.exec(path);
          if (userMatch) {
            if ((!userMatch[2] && !['PUT', 'DELETE'].includes(method)) || (userMatch[2] && method !== 'POST')) fail(405, '不支持的操作');
            const b = await body(req);
            const target = db.users.find(u => u.id === userMatch[1]);
            if (!target) fail(404, '账号不存在或已被删除');
            if (!Number.isInteger(b?.revision) || b.revision !== (target.revision ?? 1)) fail(409, '用户资料已更新，请刷新用户列表后重试');
            const revision = (target.revision ?? 1) + 1;
            if (method === 'DELETE') {
              if (b.confirmName !== target.name) fail(400, '请输入当前完整昵称确认删除');
              const entries = db.entries.filter(e => e.userId === target.id);
              const affected = new Set(entries.map(e => e.roundId));
              commit(d => {
                for (const r of d.rounds) if (affected.has(r.id)) r.hasEntries = true;
                d.entries = d.entries.filter(e => e.userId !== target.id);
                d.sessions = d.sessions.filter(s => s.userId !== target.id);
                d.users = d.users.filter(u => u.id !== target.id);
                d.playerEconomies = d.playerEconomies.filter(u => u.userId !== target.id);
              });
              return json(res, 200, { ok: true, deleted: publicUser(target), removedEntries: entries.length });
            }
            if (userMatch[2] === 'password') {
              if (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 128) fail(400, '密码需 8–128 个字符');
              const salt = randomBytes(16).toString('hex');
              const password = scryptSync(b.password, salt, 64).toString('hex');
              commit(d => {
                Object.assign(d.users.find(u => u.id === target.id), { salt, password, revision });
                d.sessions = d.sessions.filter(s => s.userId !== target.id);
              });
            } else {
              if (Object.keys(b).some(k => !['revision', 'name', 'disabled'].includes(k)) || (!Object.hasOwn(b, 'name') && !Object.hasOwn(b, 'disabled'))) fail(400, '请提交昵称或封禁状态');
              const changes = { revision };
              if (Object.hasOwn(b, 'name')) {
                if (!text(b.name, 2, 24)) fail(400, '昵称需 2–24 个字符');
                const name = b.name.trim();
                if (db.users.some(u => u.id !== target.id && u.name.toLowerCase() === name.toLowerCase())) fail(409, '此昵称已经被使用');
                changes.name = name;
              }
              if (Object.hasOwn(b, 'disabled')) {
                if (typeof b.disabled !== 'boolean') fail(400, '封禁状态无效');
                changes.disabled = b.disabled;
              }
              commit(d => {
                Object.assign(d.users.find(u => u.id === target.id), changes);
                if (changes.disabled === true) d.sessions = d.sessions.filter(s => s.userId !== target.id);
              });
            }
            return json(res, 200, managedUser(db.users.find(u => u.id === target.id)));
          }
          if (path === '/api/admin/rounds' && method === 'GET') return json(res, 200, db.rounds.map(r => ({ ...r, hasEntries: hasEntries(r), phase: phase(r), participants: db.entries.filter(e => e.roundId === r.id).length })));
          if (path === '/api/admin/rounds' && method === 'POST') {
            const b = validateRound(await body(req));
            const r = { ...b, id: randomUUID(), published: false, revision: 1, result: null };
            commit(d => d.rounds.push(r));
            return json(res, 201, r);
          }
          const match = /^\/api\/admin\/rounds\/([\w-]+)(?:\/(publish|settle|images|multipliers))?$/.exec(path);
          if (match) {
            const b = await body(req);
            const r = db.rounds.find(r => r.id === match[1]);
            if (!r) fail(404, '比赛不存在');
            if (b?.revision !== r.revision) fail(409, '其他管理员已更新，请重新载入比赛');
            if (match[2] === 'multipliers' && method === 'PUT') {
              if (r.result) fail(409, '已结算比赛的积分倍数已锁定');
              if (Object.keys(b).some(key => !['revision', 'multiplier', 'questions'].includes(key)) || b.multiplier === undefined) fail(400, '请提供整场与单题积分倍数');
              const roundMultiplier = multiplier(b.multiplier);
              if (!Array.isArray(b.questions) || b.questions.length !== r.questions.length || new Set(b.questions.map(q => q?.id)).size !== r.questions.length) fail(400, '倍数题目列表与比赛不匹配');
              const multiples = new Map(b.questions.map(q => {
                if (!q || !r.questions.some(item => item.id === q.id) || q.multiplier === undefined || Object.keys(q).some(key => !['id', 'multiplier'].includes(key))) fail(400, '单题倍数无效');
                return [q.id, multiplier(q.multiplier)];
              }));
              commit(d => Object.assign(d.rounds.find(item => item.id === r.id), { multiplier: roundMultiplier,
                questions: r.questions.map(q => ({ ...q, multiplier: multiples.get(q.id) })), revision: r.revision + 1 }));
            } else if (match[2] === 'images' && method === 'PUT') {
              if (Object.keys(b).some(key => !['revision', 'title', 'image', 'questions'].includes(key))) fail(400, '此接口仅支持修改图片');
              const title = b.title === undefined ? r.title : b.title;
              if (!text(title, 1, 100) || (r.result && title.trim() !== r.title)) fail(400, '已结算比赛不能改名，名称需为 1–100 字');
              if (!Array.isArray(b.questions) || b.questions.length !== r.questions.length || new Set(b.questions.map(q=>q?.id)).size !== r.questions.length) fail(400, '图片题目列表与比赛不匹配');
              const images = new Map(b.questions.map(q => {
                const original = r.questions.find(item => item.id === q?.id);
                if (!original || Object.keys(q).some(key=>!['id','image','optionImages'].includes(key))) fail(400, '图片题目无效');
                return [q.id, { image: imageUrl(q.image), optionImages: questionImages(q.optionImages, original.options) }];
              }));
              const image = imageUrl(b.image);
              commit(d => Object.assign(d.rounds.find(item=>item.id===r.id), { title:title.trim(),image,
                questions:r.questions.map(q=>({...q,...images.get(q.id)})),revision:r.revision+1 }));
            } else if (!match[2] && method === 'PUT') {
              const next = validateRound({ ...b, source: b?.source ?? r.source ?? 'hunao' });
              if (r.result) fail(409, '已结算比赛不能修改题目');
              if (hasEntries(r) && (JSON.stringify(next.questions) !== JSON.stringify(validateQuestions(r.questions)) || next.multiplier !== (r.multiplier ?? 1) || next.source !== (r.source ?? 'hunao') || next.season !== r.season || next.deadline !== r.deadline)) fail(409, '已有玩家提交，题目、基础积分、来源、赛季和截止时间已锁定；活动倍数请单独保存');
              if (r.published && Date.parse(next.deadline) <= clock() && next.deadline !== r.deadline) fail(400, '新的截止时间必须在未来');
              commit(d => Object.assign(d.rounds.find(x => x.id === r.id), next, { image: next.image || '', revision: r.revision + 1 }));
            } else if (match[2] === 'publish' && method === 'POST') {
              if (r.published) fail(409, '这场比赛已发布');
              if (Date.parse(r.deadline) <= clock()) fail(400, '截止时间必须在未来');
              commit(d => Object.assign(d.rounds.find(x => x.id === r.id), { published: true, revision: r.revision + 1 }));
            } else if (match[2] === 'settle' && method === 'POST') {
              if (!r.published || Date.parse(r.deadline) > clock()) fail(409, '比赛截止后才能公布答案');
              if (!r.questions.every(q => validAnswer(q, b?.answers?.[q.id]))) fail(400, '请填写每道题完整且不重复的正确答案');
              commit(d => Object.assign(d.rounds.find(x => x.id === r.id), {
                result: Object.fromEntries(r.questions.map(q => [q.id, (q.multi ?? 1) > 1 ? list(b.answers[q.id]) : list(b.answers[q.id])[0]])),
                revision: r.revision + 1,
              }));
            } else fail(405, '不支持的操作');
            return json(res, 200, db.rounds.find(x => x.id === r.id));
          }
        }
        fail(404, '接口不存在');
      }
      if (!['GET', 'HEAD'].includes(method)) fail(405, '不支持的操作');
      if (['/admin', '/admin/', '/admin.html'].includes(path)) {
        res.writeHead(302, { Location: '/?page=admin', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      let decoded;
      try { decoded = decodeURIComponent(path); } catch { fail(404, '文件不存在'); }
      if (decoded === '/cards' || decoded.startsWith('/cards/')) {
        let cardFile;
        try { cardFile = resolveCardAsset(decoded.slice('/cards/'.length), [cardAssetsDir, resolve(distDir, 'cards')]); }
        catch { fail(404, '卡图不存在'); }
        if (!cardFile) fail(404, '卡图不存在');
        const cardMime = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif', '.md': 'text/plain; charset=utf-8' };
        await responses.file(req, res, cardFile, statSync(cardFile), cardMime[extname(cardFile).toLowerCase()] || 'application/octet-stream');
        return;
      }
      const root = resolve(distDir);
      const target = resolve(root, '.' + (decoded === '/' ? '/index.html' : decoded));
      const stats = target.startsWith(root + sep) && statSync(target, { throwIfNoEntry: false });
      if (!stats || !stats.isFile()) fail(404, '文件不存在');
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wav': 'audio/wav' };
      await responses.file(req, res, target, stats, mime[extname(target)] || 'application/octet-stream');
    } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : '服务器保存失败，请检查磁盘或服务日志' }); else res.destroy(); if (!e.status) console.error(e); }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}
