import { readFileSync, mkdirSync, writeFileSync, existsSync, createReadStream } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const builtin = JSON.parse(readFileSync(new URL('./builtin-cards.json', import.meta.url), 'utf8'));
const rarities = ['common', 'rare', 'epic', 'uncommon', 'skin', 'legendary'];
const MAX_CATALOG_CARDS = 100_000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const mediaPath = /^\/media\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/;
const builtinImage = /^\/cards\/topps\/[a-zA-Z0-9_-]+\.webp$/;
const hasCardImage = card => card.imageStatus !== 'missing' && typeof card.image === 'string' && !!card.image.trim();
const catalogCard = card => hasCardImage(card)
  ? { ...card, enabled: card.enabled !== false }
  : { ...card, image: '', imageUrl: '', imageStatus: 'missing', enabled: false };

export function imageUrl(value, optional = true) {
  if ((value === undefined || value === '') && optional) return '';
  if (typeof value !== 'string' || value.length > 2048) fail(400, '图片地址无效');
  const clean = value.trim();
  if (!clean && optional) return '';
  if (mediaPath.test(clean) || builtinImage.test(clean)) return clean;
  try {
    const url = new URL(clean);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Only HTTPS or our fixed media paths are accepted. */ }
  fail(400, '请上传图片或填写 HTTPS 图片地址');
}

export function questionImages(value, options) {
  if (value === undefined || value === null) return {};
  if (!object(value) || Object.keys(value).some(key => !options.includes(key))) fail(400, '选项图片与题目选项不匹配');
  return Object.fromEntries(Object.entries(value).map(([key, url]) => [key, imageUrl(url)]).filter(([, url]) => url));
}

export function createAdminContent({ getDb, commit, dataDir }) {
  const mediaDir = join(dataDir, 'media');
  const catalog = (db = getDb()) => {
    const merged = new Map(builtin.map(card => [card.id, catalogCard(card)]));
    for (const card of db.cardCatalog.cards) merged.set(card.id, catalogCard(card));
    return { revision: db.cardCatalog.revision, cards: [...merged.values()] };
  };
  let drawPool;
  function activeCards() {
    const db = getDb();
    if (drawPool?.revision !== db.cardCatalog.revision) {
      const { revision, cards } = catalog(db);
      drawPool = { revision, cards: cards.filter(card => card.enabled && hasCardImage(card)) };
    }
    return drawPool.cards;
  }
  const field = (value, label, max = 120, required = true) => {
    if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(400, `${label}需为${required ? '1' : '0'}–${max}字`);
    return value.trim();
  };
  function saveCard(id, body) {
    if (!object(body) || !Number.isSafeInteger(body.revision)) fail(400, '请提交卡池版本');
    const current = catalog();
    if (body.revision !== current.revision) fail(409, '卡池已更新，请刷新后重试');
    const previous = id ? current.cards.find(card => card.id === id) : null;
    if (id && !previous) fail(404, '卡片不存在');
    if (!rarities.includes(body.rarity) || typeof body.enabled !== 'boolean' || !['portrait', 'landscape'].includes(body.orientation)) fail(400, '请选择有效品质、方向和启用状态');
    // A rarity determines duplicate refunds; changing it after distribution breaks historical records.
    if (previous && body.rarity !== previous.rarity) fail(400, '已有卡片的品质不能修改，请新增卡片');
    const setName = field(body.setName ?? previous?.setName ?? '', '系列名', 160, false);
    const setSlug = field(body.setSlug ?? previous?.setSlug ?? '', '系列标识', 160, false);
    const image = imageUrl(body.image);
    if (body.enabled && !image) fail(400, '卡图待补，上传有效图片后才能启用抽取');
    const card = { ...previous, id: id || `custom-${randomUUID()}`, name: field(body.name, '卡片名称', 500), driver: field(body.driver, '车手', 500),
      team: field(body.team, '车队', 120, false), series: field(body.series, '系列'), number: field(body.number, '编号', 40, false),
      rarity: body.rarity, image, imageStatus: image ? 'available' : 'missing', sourceUrl: body.sourceUrl ? imageUrl(body.sourceUrl) : '', imageUrl: image === previous?.image ? previous.imageUrl : '',
      orientation: body.orientation, enabled: body.enabled, ...(setName ? { setName } : {}), ...(setSlug ? { setSlug } : {}) };
    const after = current.cards.filter(item => item.id !== card.id).concat(card);
    if (after.length > MAX_CATALOG_CARDS) fail(400, `卡池最多支持 ${MAX_CATALOG_CARDS} 张卡片`);
    if (rarities.some(rarity => !after.some(item => item.enabled && hasCardImage(item) && item.rarity === rarity))) fail(400, '每种品质至少保留一张启用卡片');
    commit(db => {
      if (db.cardCatalog.revision !== body.revision) fail(409, '卡池已更新，请刷新后重试');
      db.cardCatalog.cards = db.cardCatalog.cards.filter(item => item.id !== card.id).concat(card);
      db.cardCatalog.revision++;
    });
    return { revision: getDb().cardCatalog.revision, card };
  }
  function upload(body) {
    if (!object(body) || typeof body.dataUrl !== 'string') fail(400, '请选择图片');
    const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.dataUrl);
    if (!match) fail(400, '仅支持 PNG、JPEG、WebP 和 GIF 图片');
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length >= 1_000_000 || bytes.length < 12 || bytes.toString('base64') !== match[2]) fail(400, '图片需为有效文件且小于 1 MB（1,000,000 字节）');
    const format = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'png'
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'jpeg'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp'
      : ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) ? 'gif' : '';
    if (format !== match[1]) fail(400, '图片内容与文件类型不匹配');
    const name = createHash('sha256').update(bytes).digest('hex') + '.' + (format === 'jpeg' ? 'jpg' : format);
    mkdirSync(mediaDir, { recursive: true });
    const path = join(mediaDir, name);
    if (!existsSync(path)) writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
    return { url: `/media/${name}` };
  }
  function serveMedia(path, method, res) {
    if (!mediaPath.test(path) || !['GET', 'HEAD'].includes(method)) return false;
    const file = join(mediaDir, path.slice('/media/'.length));
    if (!existsSync(file)) fail(404, '图片不存在');
    const extension = path.split('.').at(-1);
    res.writeHead(200, { 'Content-Type': `image/${extension === 'jpg' ? 'jpeg' : extension}`, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
    if (method === 'HEAD') res.end(); else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return true;
  }
  return { catalog, activeCards, saveCard, upload, serveMedia };
}
