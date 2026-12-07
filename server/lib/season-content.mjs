import { imageUrl } from './admin-content.mjs';
import { teamIdentity } from './team-colors.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const kinds = ['driver', 'team-car', 'team-logo'];
const normal = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const nameKey = (kind, name) => kind === 'driver' ? ({ alexalbon: 'alexanderalbon', guanyuzhou: 'zhouguanyu' }[normal(name)] ?? normal(name)) : teamIdentity(name);
const field = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `${label}需为 1–${max} 字`);
  return value.trim();
};
const year = value => {
  if (!Number.isSafeInteger(value) || value < 1950 || value > 2100) fail(400, '赛季需为 1950–2100 年');
  return value;
};
const timestamp = (value, label) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail(400, `${label}需为有效 UTC 时间`);
  const normalized = new Date(value).toISOString();
  if (normalized !== (value.includes('.') ? value : value.replace('Z', '.000Z'))) fail(400, `${label}日期无效`);
  return normalized;
};

export function initializeSeasonContent(db) {
  if (db.seasonContent === undefined) db.seasonContent = { revision: 1, schedules: [], images: [] };
  const value = db.seasonContent;
  if (!object(value) || !Number.isSafeInteger(value.revision) || value.revision < 1 || !Array.isArray(value.schedules) || !Array.isArray(value.images)) throw new Error('日程与图片数据库格式错误，请恢复备份');
}

export function createSeasonContent({ getDb, commit }) {
  const read = () => structuredClone(getDb().seasonContent);
  const check = body => {
    if (!object(body) || !Number.isSafeInteger(body.revision)) fail(400, '请提交内容版本');
    if (body.revision !== getDb().seasonContent.revision) fail(409, '日程或图片已更新，请刷新后重试');
  };
  const scheduleKey = body => {
    const season = year(body.season), slug = field(body.slug, '比赛标识', 100);
    if (!/^[a-zA-Z0-9_-]+$/.test(slug)) fail(400, '比赛标识无效');
    return { season, slug };
  };
  const imageKey = body => {
    const season = year(body.season), name = field(body.name, '名称', 120), kind = body.kind;
    if (!kinds.includes(kind)) fail(400, '请选择车手照片、车队赛车或车队标志');
    const key = nameKey(kind, name);
    if (!key) fail(400, '请使用资料中的英文名称');
    return { season, kind, name, key };
  };
  function update(body, collection, matches, entry) {
    commit(db => {
      if (db.seasonContent.revision !== body.revision) fail(409, '日程或图片已更新，请刷新后重试');
      const items = db.seasonContent[collection].filter(item => !matches(item));
      if (entry) items.push(entry);
      if (items.length > 5000) fail(400, '自定义内容最多 5000 条');
      db.seasonContent[collection] = items;
      db.seasonContent.revision++;
    });
    return read();
  }
  function saveSchedule(body) {
    check(body);
    const key = scheduleKey(body), tz = field(body.tz, '赛道时区', 80);
    try { new Intl.DateTimeFormat('en', { timeZone: tz }).format(); } catch { fail(400, '赛道时区无效，请填写如 Asia/Shanghai'); }
    const startDate = timestamp(body.startDate, '开始日期'), endDate = timestamp(body.endDate, '结束日期');
    if (endDate < startDate || Date.parse(endDate) - Date.parse(startDate) > 31 * 86400000) fail(400, '比赛日期范围应为 1–31 天且结束不早于开始');
    if (!Array.isArray(body.sessions) || body.sessions.length > 24) fail(400, '场次最多 24 个');
    const seen = new Set();
    const sessions = body.sessions.map(value => {
      if (!object(value)) fail(400, '场次格式错误');
      const sessionKey = field(value.key, '场次标识', 40);
      if (!/^[a-zA-Z0-9_-]+$/.test(sessionKey) || seen.has(sessionKey)) fail(400, '场次标识无效或重复');
      seen.add(sessionKey);
      const startUtc = timestamp(value.startUtc, '场次开始时间'), endUtc = timestamp(value.endUtc, '场次结束时间');
      if (endUtc <= startUtc || Date.parse(endUtc) - Date.parse(startUtc) > 86400000) fail(400, '场次结束必须晚于开始，时长不能超过 24 小时');
      return { key: sessionKey, label: field(value.label, '场次名称', 60), name: field(value.name || value.label, '英文场次名称', 120), startUtc, endUtc };
    }).sort((a, b) => a.startUtc.localeCompare(b.startUtc)).map((value, i) => ({ ...value, order: i + 1 }));
    const entry = { ...key, tz, startDate, endDate, sessions };
    return update(body, 'schedules', item => item.season === key.season && item.slug === key.slug, entry);
  }
  function deleteSchedule(body) {
    check(body); const key = scheduleKey(body);
    return update(body, 'schedules', item => item.season === key.season && item.slug === key.slug);
  }
  function saveImage(body) {
    check(body); const key = imageKey(body), image = imageUrl(body.image, false);
    return update(body, 'images', item => item.season === key.season && item.kind === key.kind && item.key === key.key, { ...key, image });
  }
  function deleteImage(body) {
    check(body); const key = imageKey(body);
    return update(body, 'images', item => item.season === key.season && item.kind === key.kind && item.key === key.key);
  }
  return { read, saveSchedule, deleteSchedule, saveImage, deleteImage };
}
