import { load } from 'cheerio';

const API = 'https://api.f1cosmos.com';
const SITE = 'https://f1cosmos.com/zh/dashboard/news';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const error = (status, message) => Object.assign(new Error(message), { status });
const safeUrl = value => {
  if (typeof value !== 'string' || value.length > 3000) return undefined;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
};

/** Only text reaches the renderer; neither upstream HTML nor Markdown can execute. */
function plain(value, max = 12000) {
  if (typeof value !== 'string') return '';
  const $ = load(value.slice(0, max * 2), {}, false);
  $('script,style,iframe,object,embed,svg,math,template,form').remove();
  return $.root().text().replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`/g, (_m, a, b, c) => a || b || c)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim().slice(0, max);
}

export function newsBlocks(value) {
  if (typeof value !== 'string') return [];
  let source = value.slice(0, 150000).replace(/\r\n?/g, '\n');
  if (/<(?:p|h[1-6]|ul|ol|li|div|blockquote|br)\b/i.test(source)) {
    const $ = load(source, {}, false);
    $('script,style,iframe,object,embed,svg,math,template,form').remove();
    $('br').replaceWith('\n');
    $('h1,h2,h3,h4,h5,h6').each((_i, el) => $(el).replaceWith(`\n\n### ${$(el).text()}\n\n`));
    $('li').each((_i, el) => $(el).replaceWith(`\n* ${$(el).text()}\n`));
    $('blockquote').each((_i, el) => $(el).replaceWith(`\n\n> ${$(el).text()}\n\n`));
    $('p,div,ul,ol').each((_i, el) => { $(el).prepend('\n\n'); $(el).append('\n\n'); });
    source = $.root().text();
  } else {
    // Remove complete active elements before splitting so script contents cannot become prose.
    source = source.replace(/<(script|style|iframe|object|embed|svg|math|template|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  }
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    const text = plain(paragraph.join(' '));
    if (text) blocks.push({ type: 'paragraph', text });
    paragraph = [];
  };
  for (const line of source.split('\n')) {
    if (blocks.length >= 160) break;
    const trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    const heading = /^#{1,6}\s+(.+)$/.exec(trimmed);
    const item = /^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(trimmed);
    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (heading || item || quote) {
      flush();
      const text = plain((heading || item || quote)[1]);
      if (!text) continue;
      if (item) {
        const last = blocks.at(-1);
        if (last?.type === 'list' && last.items.length < 60) last.items.push(text);
        else blocks.push({ type: 'list', items: [text] });
      } else blocks.push({ type: heading ? 'heading' : 'quote', text });
    } else paragraph.push(trimmed);
  }
  flush();
  return blocks.slice(0, 160);
}

export function mapNewsItem(raw) {
  if (!raw || typeof raw.slug !== 'string' || raw.slug.length > 300 || !SLUG.test(raw.slug)) return null;
  const title = plain(raw.title, 500);
  if (!title) return null;
  const date = typeof raw.published_at === 'string' ? Date.parse(raw.published_at) : NaN;
  return {
    id: raw.slug, slug: raw.slug, title,
    summary: plain(raw.summary, 2500),
    image: safeUrl(raw.cover_url),
    source: plain(raw.news_source?.name, 80) || 'F1 COSMOS',
    sourceLogo: safeUrl(raw.news_source?.logo_url),
    publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : '',
    category: plain(raw.news_types?.[0]?.name, 80),
    url: `${SITE}/${raw.slug}`,
  };
}

function query(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) throw error(400, '新闻查询参数无效');
  }
}

export function createNewsService({ fetchImpl = (...args) => fetch(...args), now = Date.now,
  ttl = 60000, sourceTtl = 1800000, articleTtl = 1800000, maxStale = 86400000,
  maxEntries = 160, timeoutMs = 15000 } = {}) {
  const cache = new Map();
  const pending = new Map();

  async function request(path, params = {}) {
    const url = new URL(path, API);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    const response = await fetchImpl(url.href, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    });
    if (!response.ok) throw error(response.status === 404 ? 404 : 502,
      response.status === 404 ? '这篇新闻暂时无法找到' : '新闻来源暂时无法连接，请稍后重试');
    if (!response.body) throw error(502, '新闻来源返回了空响应');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4 * 1024 * 1024) throw error(502, '新闻数据过大，请稍后重试');
        chunks.push(value);
      }
    } catch (e) { await reader.cancel().catch(() => {}); throw e; }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw error(502, '新闻来源数据格式异常，请稍后重试'); }
  }

  async function cached(key, lifetime, get) {
    const existing = cache.get(key);
    const age = existing ? now() - existing.at : Infinity;
    if (existing && age < lifetime) return existing.data;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 32) {
      if (existing && age <= maxStale) return { ...existing.data, stale: true };
      throw error(503, '新闻请求较多，请稍后重试');
    }
    const promise = (async () => {
      try {
        const result = await get();
        const at = now();
        const data = { ...result, updatedAt: new Date(at).toISOString() };
        cache.delete(key);
        cache.set(key, { at, data });
        while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
        return data;
      } catch (e) {
        if (existing && now() - existing.at <= maxStale && e?.status !== 404) return { ...existing.data, stale: true };
        if (e?.status) throw e;
        throw error(502, '新闻来源连接超时或不可用，请稍后重试');
      } finally { pending.delete(key); }
    })();
    pending.set(key, promise);
    return promise;
  }

  function sources() {
    return cached('sources', sourceTtl, async () => {
      const body = await request('/news/source');
      if (!Array.isArray(body?.data)) throw error(502, '新闻来源列表格式异常');
      const seen = new Set();
      const result = body.data.slice(0, 100).flatMap(raw => {
        const name = plain(raw?.name, 80);
        if (!name || seen.has(name) || ['latest', 'recommend'].includes(name)) return [];
        seen.add(name);
        return [{ id: name, name, logo: safeUrl(raw.logo_url) }];
      });
      if (!result.length) throw error(502, '新闻来源列表为空');
      return { sources: result };
    });
  }

  async function list(params = new URLSearchParams()) {
    query(params, ['source', 'page']);
    const source = params.get('source') ?? 'latest';
    const pageValue = params.get('page') ?? '1';
    if (!/^[1-9]\d{0,4}$/.test(pageValue) || Number(pageValue) > 10000) throw error(400, '新闻页码必须在 1–10000 之间');
    if (!source || source.length > 80 || /[\u0000-\u001f]/.test(source)) throw error(400, '新闻来源无效');
    if (!['latest', 'recommend'].includes(source) && !(await sources()).sources.some(s => s.id === source)) throw error(400, '未知新闻来源');
    const page = Number(pageValue);
    return cached(`list:${source}:${page}`, ttl, async () => {
      const body = await request('/news', { lang: 'zh', source, page, limit: 35 });
      if (!Array.isArray(body?.data) || Number(body.currentPage) !== page || typeof body.hasNextPage !== 'boolean') throw error(502, '新闻列表格式异常');
      const items = body.data.slice(0, 35).map(mapNewsItem).filter(Boolean);
      if (body.data.length && !items.length) throw error(502, '新闻列表内容异常');
      return { items: [...new Map(items.map(item => [item.id, item])).values()], page, hasMore: body.hasNextPage };
    });
  }

  function article(params) {
    query(params, ['slug']);
    const slug = params.get('slug');
    if (!slug || slug.length > 300 || !SLUG.test(slug)) throw error(400, '新闻地址无效');
    return cached(`article:${slug}`, articleTtl, async () => {
      const body = await request(`/news/${slug}`, { lang: 'zh' });
      if (!body?.data) throw error(404, '这篇新闻暂时无法找到');
      const item = mapNewsItem(body.data);
      if (!item || item.slug !== slug) throw error(502, '新闻详情格式异常');
      return { ...item, originalUrl: safeUrl(body.data.link_url), content: newsBlocks(body.data.content) };
    });
  }
  return { sources, list, article };
}

const service = createNewsService();

/** Shared by Vite, Electron and the standalone deployment. */
export async function handleNewsRequest(req, res, news = service) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!['/f1/news', '/f1/news/sources', '/f1/news/article'].includes(url.pathname)) return false;
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      throw error(405, '新闻接口仅支持 GET');
    }
    let data;
    if (url.pathname === '/f1/news/sources') { query(url.searchParams, []); data = await news.sources(); }
    else if (url.pathname === '/f1/news/article') data = await news.article(url.searchParams);
    else data = await news.list(url.searchParams);
    send(200, data);
  } catch (e) { send(e?.status || 502, { error: e?.message || '新闻暂时无法加载，请重试' }); }
  return true;
}
