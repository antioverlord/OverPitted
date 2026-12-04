import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createNewsService, handleNewsRequest, mapNewsItem, newsBlocks } from '../plugins/f1-news.mjs';

const item = {
  slug: 'abu-dhabi-fp2-261204', title: '诺里斯领跑阿布扎比 FP2', summary: '练习赛摘要',
  cover_url: 'https://media.formula1.com/news.webp', published_at: '2026-12-04T14:11:55.201Z',
  news_source: { name: 'F1', logo_url: 'https://example.com/logo.png' },
  news_types: [{ name: 'Practice report' }], link_url: 'https://www.formula1.com/en/latest/article/fp2',
  content: '开场段落。\n\n### 核心细节\n* **圈速**：最快。\n* 第二项。\n\n> 车手发言。',
};
const sourceBody = { data: [{ id: 3, name: 'F1', logo_url: 'https://example.com/logo.png' }] };
const pageBody = page => ({ currentPage: page, hasNextPage: true, data: [item] });
const response = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

test('public upstream fields map to stable, safe article data', () => {
  const result = mapNewsItem(item);
  assert.equal(result.id, item.slug);
  assert.equal(result.source, 'F1');
  assert.equal(result.category, 'Practice report');
  assert.equal(result.url, `https://f1cosmos.com/zh/dashboard/news/${item.slug}`);
  assert.equal(result.publishedAt, item.published_at);
  const dirty = mapNewsItem({ ...item, title: '<img onerror="alert(1)">标题<script>alert(2)</script>',
    cover_url: 'javascript:alert(1)', news_source: { name: '<b>F1</b>', logo_url: 'data:text/html,payload' } });
  assert.equal(dirty.title, '标题');
  assert.equal(dirty.image, undefined);
  assert.equal(dirty.sourceLogo, undefined);
  assert.equal(dirty.source, 'F1');
  assert.equal(mapNewsItem({ ...item, slug: '../source' }), null);
});

test('Markdown and HTML become inert paragraphs, headings, lists and quotes', () => {
  assert.deepEqual(newsBlocks(item.content), [
    { type: 'paragraph', text: '开场段落。' }, { type: 'heading', text: '核心细节' },
    { type: 'list', items: ['圈速：最快。', '第二项。'] }, { type: 'quote', text: '车手发言。' },
  ]);
  const result = newsBlocks('<h2 onclick="bad()">标题</h2><p>文字 <a href="javascript:bad()">链接</a></p><script>hidden()</script><ul><li>一</li><li>二</li></ul><blockquote>引用</blockquote><iframe src="bad">private</iframe>');
  assert.deepEqual(result, [
    { type: 'heading', text: '标题' }, { type: 'paragraph', text: '文字 链接' },
    { type: 'list', items: ['一', '二'] }, { type: 'quote', text: '引用' },
  ]);
  assert.equal(newsBlocks('[原文](javascript:bad())')[0].text.includes('javascript:'), false);
  assert.ok(newsBlocks('## 标题\n\n'.repeat(200)).length <= 160);
});

test('sources, recommended, pagination and article use the public fixed HTTPS endpoints', async () => {
  const calls = [];
  const service = createNewsService({ fetchImpl: async (url, options) => {
    calls.push(new URL(url));
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    const u = new URL(url);
    if (u.pathname === '/news/source') return response(sourceBody);
    if (u.pathname === `/news/${item.slug}`) return response({ data: item });
    return response(pageBody(Number(u.searchParams.get('page'))));
  } });
  assert.deepEqual((await service.sources()).sources, [{ id: 'F1', name: 'F1', logo: 'https://example.com/logo.png' }]);
  assert.equal((await service.list(new URLSearchParams({ source: 'F1', page: '2' }))).page, 2);
  assert.equal((await service.list(new URLSearchParams({ source: 'recommend' }))).hasMore, true);
  const article = await service.article(new URLSearchParams({ slug: item.slug }));
  assert.equal(article.originalUrl, item.link_url);
  assert.equal(article.content[1].type, 'heading');
  assert.ok(calls.every(u => u.origin === 'https://api.f1cosmos.com'));
  assert.equal(calls[1].searchParams.get('limit'), '35');
  assert.equal(calls[1].searchParams.get('lang'), 'zh');
  assert.equal(calls[2].searchParams.get('source'), 'recommend');
});

test('invalid pages, duplicate parameters, source names and slugs fail before unsafe requests', async () => {
  let calls = 0;
  const service = createNewsService({ fetchImpl: async () => { calls++; return response(sourceBody); } });
  for (const page of ['0', '-1', '1.5', 'Infinity', '10001', '1e2', '01', '']) {
    await assert.rejects(service.list(new URLSearchParams({ page })), { status: 400 });
  }
  for (const params of ['page=1&page=2', 'url=https://evil.test', 'source=']) {
    await assert.rejects(service.list(new URLSearchParams(params)), { status: 400 });
  }
  for (const slug of ['', '../source', 'https://evil.test', 'x?lang=en', 'x'.repeat(301)]) {
    assert.throws(() => service.article(new URLSearchParams({ slug })), { status: 400 });
  }
  assert.equal(calls, 0);
  await assert.rejects(service.list(new URLSearchParams({ source: 'invented' })), { status: 400 });
  assert.equal(calls, 1);
});

test('concurrent requests coalesce, cached data expires, and outages retain labelled stale data', async () => {
  let calls = 0, time = 0, fail = false;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const service = createNewsService({ now: () => time, ttl: 100, maxStale: 1000,
    fetchImpl: async () => { calls++; await gate; if (fail) throw new Error('offline'); return response(pageBody(1)); } });
  const first = service.list();
  const second = service.list();
  release();
  assert.deepEqual(await first, await second);
  assert.equal(calls, 1);
  await service.list();
  assert.equal(calls, 1);
  time = 101; fail = true;
  const stale = await service.list();
  assert.equal(stale.stale, true);
  assert.equal(stale.items[0].title, item.title);
  assert.equal(stale.updatedAt, new Date(0).toISOString());
  time = 1001;
  await assert.rejects(service.list(), { status: 502 });
});

test('cache size is bounded and failed results do not replace valid entries', async () => {
  let calls = 0, time = 0, broken = false;
  const service = createNewsService({ maxEntries: 2, now: () => time, ttl: 100,
    fetchImpl: async url => { calls++; return response(broken ? { data: 'invalid' } : pageBody(Number(new URL(url).searchParams.get('page')))); } });
  for (const page of [1, 2, 3, 1]) await service.list(new URLSearchParams({ page: String(page) }));
  assert.equal(calls, 4);
  time = 101; broken = true;
  assert.equal((await service.list()).stale, true);
  broken = false;
  assert.equal((await service.list()).stale, undefined);
});

test('missing article returns 404 and upstream authentication errors are not exposed', async () => {
  let status = 404;
  const service = createNewsService({ fetchImpl: async () => new Response('private upstream diagnostics', { status }) });
  await assert.rejects(service.article(new URLSearchParams({ slug: item.slug })), { status: 404 });
  status = 403;
  await assert.rejects(service.list(), e => e.status === 502 && !e.message.includes('private'));
});

test('HTTP adapter exposes all three routes, preserves errors and rejects writes', async t => {
  const service = createNewsService({ fetchImpl: async url => response(new URL(url).pathname === '/news/source' ? sourceBody : pageBody(1)) });
  const server = createServer(async (req, res) => {
    if (!await handleNewsRequest(req, res, service)) { res.statusCode = 404; res.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const list = await fetch(`${url}/f1/news`);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.equal((await list.json()).items.length, 1);
  assert.equal((await fetch(`${url}/f1/news/sources`)).status, 200);
  assert.equal((await fetch(`${url}/f1/news/article`)).status, 400);
  assert.equal((await fetch(`${url}/f1/news?page=0`)).status, 400);
  assert.equal((await fetch(`${url}/f1/news/sources?page=1`)).status, 400);
  const post = await fetch(`${url}/f1/news`, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET');
  assert.equal((await fetch(`${url}/other`)).status, 404);
});
