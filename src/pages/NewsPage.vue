<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { newsCategory, newsDate, newsTime, requestNews } from '../data/news';
import type { NewsArticle, NewsFeed, NewsItem, NewsSource, NewsSources } from '../data/news';
import Icon from '../ui/Icon.vue';

const NEWS_URL = 'https://f1cosmos.com/zh/dashboard/news';
const sources = ref<NewsSource[]>([]);
const sourceError = ref(false);
const sourcesLoading = ref(false);
const filter = ref('latest');
const items = ref<NewsItem[]>([]);
const page = ref(0);
const hasMore = ref(false);
const loading = ref(false);
const loadingMore = ref(false);
const error = ref('');
const failedMore = ref(false);
const stale = ref(false);
const updatedAt = ref('');
const selected = ref<NewsItem | null>(null);
const article = ref<NewsArticle | null>(null);
const articleLoading = ref(false);
const articleError = ref('');
const brokenImages = ref(new Set<string>());
const listEl = ref<HTMLElement>();
const articleEl = ref<HTMLElement>();
const now = ref(Date.now());
let timer = 0;
let listRequest: AbortController | undefined;
let articleRequest: AbortController | undefined;
const sourceRequest = new AbortController();
const customSource = computed(() => !['latest', 'recommend'].includes(filter.value) ? filter.value : '');
const filterLabel = computed(() => filter.value === 'latest' ? '最新新闻' : filter.value === 'recommend' ? '推荐阅读' : sources.value.find(s => s.id === filter.value)?.name ?? filter.value);
const displayed = computed(() => article.value ?? selected.value);
const message = (e: unknown) => e instanceof Error && e.name !== 'TimeoutError' ? e.message : '连接耗时较长，请重试。';

async function loadSources() {
  sourceError.value = false;
  sourcesLoading.value = true;
  try {
    const data = await requestNews<NewsSources>('/sources', sourceRequest.signal);
    if (!sourceRequest.signal.aborted) sources.value = data.sources.filter(s => !['latest', 'recommend'].includes(s.id));
  } catch {
    if (!sourceRequest.signal.aborted) sourceError.value = true;
  } finally {
    if (!sourceRequest.signal.aborted) sourcesLoading.value = false;
  }
}

async function loadFeed(more = false) {
  if (more && (loading.value || loadingMore.value || !hasMore.value)) return;
  listRequest?.abort();
  const controller = new AbortController();
  listRequest = controller;
  loading.value = !more;
  loadingMore.value = more;
  error.value = '';
  failedMore.value = more;
  try {
    const query = new URLSearchParams({ source: filter.value, page: String(more ? page.value + 1 : 1) });
    const data = await requestNews<NewsFeed>(`?${query}`, controller.signal);
    if (controller.signal.aborted) return;
    const merged = more ? [...items.value, ...data.items] : data.items;
    items.value = [...new Map(merged.map(item => [item.slug, item])).values()];
    page.value = data.page;
    hasMore.value = data.hasMore;
    stale.value = !!data.stale;
    updatedAt.value = data.updatedAt;
    if (!more) listEl.value?.scrollTo({ top: 0 });
  } catch (e) {
    if (!controller.signal.aborted) error.value = message(e);
  } finally {
    if (!controller.signal.aborted) { loading.value = false; loadingMore.value = false; }
  }
}

async function openArticle(item: NewsItem) {
  articleRequest?.abort();
  const controller = new AbortController();
  articleRequest = controller;
  selected.value = item;
  article.value = null;
  articleError.value = '';
  articleLoading.value = true;
  await nextTick();
  if (controller.signal.aborted) return;
  articleEl.value?.scrollTo({ top: 0 });
  articleEl.value?.focus({ preventScroll: true });
  try {
    const data = await requestNews<NewsArticle>(`/article?${new URLSearchParams({ slug: item.slug })}`, controller.signal);
    if (!controller.signal.aborted) article.value = data;
  } catch (e) {
    if (!controller.signal.aborted) articleError.value = message(e);
  } finally {
    if (!controller.signal.aborted) articleLoading.value = false;
  }
}

function closeArticle() {
  const slug = selected.value?.slug;
  articleRequest?.abort();
  selected.value = null;
  article.value = null;
  articleLoading.value = false;
  void nextTick(() => {
    const button = Array.from(listEl.value?.querySelectorAll<HTMLButtonElement>('.news-item') ?? []).find(el => el.dataset.slug === slug);
    button?.focus({ preventScroll: true });
  });
}
function selectSource(event: Event) { filter.value = (event.target as HTMLSelectElement).value || 'latest'; }
function onEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && selected.value) { event.stopPropagation(); closeArticle(); }
}
watch(filter, () => {
  closeArticle();
  items.value = [];
  page.value = 0;
  hasMore.value = false;
  stale.value = false;
  updatedAt.value = '';
  void loadFeed();
});
onMounted(() => {
  void loadSources();
  void loadFeed();
  timer = window.setInterval(() => { now.value = Date.now(); }, 30000);
});
onBeforeUnmount(() => {
  listRequest?.abort(); articleRequest?.abort(); sourceRequest.abort();
  window.clearInterval(timer);
});
</script>

<template>
  <section class="news-page" @keydown="onEscape">
    <header class="news-header">
      <div class="heading"><span class="eyebrow">PADDOCK / NEWS</span><h1>新闻<span class="title-dot" aria-hidden="true"></span></h1><p>赛道内外，围场动态。</p></div>
      <div class="header-actions">
        <button class="ui-btn small" type="button" :disabled="loading" @click="loadFeed()"><Icon name="refresh" :size="15" :class="{ spinning: loading }" />刷新新闻</button>
        <a class="ui-btn ghost small" :href="NEWS_URL" target="_blank" rel="noopener noreferrer">新闻原站<Icon name="forward" :size="14" /></a>
      </div>
    </header>

    <div class="news-workspace" :class="{ 'has-article': selected }">
      <div class="filters" aria-label="新闻筛选">
        <div class="feed-tabs">
          <button type="button" :class="{ active: filter === 'latest' }" :aria-pressed="filter === 'latest'" @click="filter = 'latest'"><Icon name="clock" :size="16" />最新</button>
          <button type="button" :class="{ active: filter === 'recommend' }" :aria-pressed="filter === 'recommend'" @click="filter = 'recommend'"><Icon name="spark" :size="16" />推荐</button>
        </div>
        <label class="source-filter"><span>媒体来源</span><select aria-label="筛选媒体来源" :value="customSource" :disabled="sourcesLoading || !sources.length" @change="selectSource"><option value="">{{ sourcesLoading ? '加载中…' : '全部来源' }}</option><option v-for="source in sources" :key="source.id" :value="source.id">{{ source.name }}</option></select></label>
        <button v-if="sourceError" class="source-retry" type="button" @click="loadSources">重试加载来源</button>
        <span class="feed-label">{{ filterLabel }}</span>
      </div>

      <div class="news-columns">
        <section class="feed" aria-label="新闻列表" :aria-busy="loading || loadingMore">
          <div class="feed-caption"><span>{{ filterLabel }}</span><span>{{ items.length ? `${items.length} 篇` : 'F1 NEWS' }}</span></div>
          <div ref="listEl" class="feed-scroll ui-scroll">
            <div v-if="stale && items.length" class="notice" role="status">暂时无法更新，正在显示上次获取的新闻。</div>
            <div v-if="loading && !items.length" class="skeleton-list" role="status" aria-label="正在加载新闻"><div v-for="n in 6" :key="n" class="skeleton-row"><i></i><div><i></i><i></i><i></i></div></div><span class="sr-only">正在加载新闻…</span></div>
            <div v-else-if="!items.length" class="empty-feed" :role="error ? 'alert' : 'status'"><Icon :name="error ? 'info' : 'newspaper'" :size="32" /><h2>{{ error ? '新闻暂时未能抵达' : '这里还没有新闻' }}</h2><p>{{ error || '该来源暂无新闻，试试其他媒体或最新新闻。' }}</p><button v-if="error" class="ui-btn small" type="button" @click="loadFeed()">重新加载</button></div>
            <ul v-else class="news-list">
              <li v-for="item in items" :key="item.slug">
                <button class="news-item" :class="{ selected: selected?.slug === item.slug }" type="button" :data-slug="item.slug" :aria-pressed="selected?.slug === item.slug" @click="openArticle(item)">
                  <span class="thumbnail"><img v-if="item.image && !brokenImages.has(item.image)" :src="item.image" alt="" loading="lazy" referrerpolicy="no-referrer" @error="brokenImages.add(item.image)" /><Icon v-else name="newspaper" :size="26" /></span>
                  <span class="item-copy"><span class="item-title">{{ item.title }}</span><span class="item-meta"><span class="item-source">{{ item.source }}</span><time :datetime="item.publishedAt" :title="newsDate(item.publishedAt)">{{ newsTime(item.publishedAt, now) }}</time></span><span v-if="item.category" class="category">{{ newsCategory(item.category) }}</span></span>
                </button>
              </li>
            </ul>
            <div v-if="error && items.length" class="feed-error" role="alert"><p>{{ error }}</p><button class="ui-btn small" type="button" @click="loadFeed(failedMore)">重试</button></div>
            <div v-if="items.length" class="load-more"><button v-if="hasMore" class="ui-btn small" type="button" :disabled="loadingMore || loading" @click="loadFeed(true)"><Icon :name="loadingMore ? 'refresh' : 'down'" :size="14" :class="{ spinning: loadingMore }" />{{ loadingMore ? '正在加载…' : '加载更多' }}</button><span v-else>已浏览全部新闻</span></div>
          </div>
        </section>

        <section ref="articleEl" class="reader ui-scroll" aria-label="新闻详情" :aria-busy="articleLoading" tabindex="-1">
          <template v-if="displayed">
            <div class="reader-toolbar"><button class="back-button" type="button" @click="closeArticle"><Icon name="back" :size="14" />返回列表</button><a :href="displayed.url" target="_blank" rel="noopener noreferrer">F1 COSMOS<Icon name="forward" :size="13" /></a></div>
            <article class="article">
              <div class="article-kicker"><span>{{ displayed.source }}</span><span v-if="displayed.category" class="category">{{ newsCategory(displayed.category) }}</span></div>
              <h2>{{ displayed.title }}</h2>
              <time class="article-date" :datetime="displayed.publishedAt">{{ newsDate(displayed.publishedAt) }} · {{ newsTime(displayed.publishedAt, now) }}</time>
              <img v-if="displayed.image && !brokenImages.has(displayed.image)" class="article-image" :src="displayed.image" :alt="displayed.title" referrerpolicy="no-referrer" @error="brokenImages.add(displayed.image)" />
              <div v-if="displayed.summary" class="summary"><span><Icon name="spark" :size="14" />新闻摘要</span><p>{{ displayed.summary }}</p></div>
              <div v-if="articleLoading" class="article-loading" role="status"><Icon name="refresh" :size="18" class="spinning" />正在加载报道…</div>
              <div v-else-if="articleError" class="article-error" role="alert"><p>{{ articleError }}</p><button class="ui-btn small" type="button" @click="selected && openArticle(selected)">重试加载详情</button><a :href="displayed.url" target="_blank" rel="noopener noreferrer">在原站阅读</a></div>
              <template v-else-if="article">
                <p v-if="article.stale" class="notice" role="status">当前显示上次获取的报道。</p>
                <div class="article-content">
                  <template v-for="(block, index) in article.content" :key="index">
                    <h3 v-if="block.type === 'heading'">{{ block.text }}</h3>
                    <ul v-else-if="block.type === 'list'"><li v-for="(text, i) in block.items" :key="i">{{ text }}</li></ul>
                    <blockquote v-else-if="block.type === 'quote'">{{ block.text }}</blockquote>
                    <p v-else>{{ block.text }}</p>
                  </template>
                  <p v-if="!article.content.length">这篇报道暂无正文，可前往原站继续阅读。</p>
                </div>
                <div class="article-footer"><p>资讯整理 · F1 COSMOS<br />原始报道 · {{ article.source }}</p><a class="ui-btn primary small" :href="article.originalUrl || article.url" target="_blank" rel="noopener noreferrer">查看原文<Icon name="forward" :size="15" /></a></div>
              </template>
            </article>
          </template>
          <div v-else class="reader-empty"><div class="reader-art" aria-hidden="true"><Icon name="newspaper" :size="44" /><span>F1</span></div><span class="eyebrow">INSIDE THE PADDOCK</span><h2>围场的每一个新故事</h2><p>选择左侧新闻，开始阅读。<br />赛事快讯、深度分析与车队动态，尽在这里。</p><span class="reader-hint"><i></i>中文资讯 · 持续更新</span></div>
        </section>
      </div>
    </div>
    <footer class="news-footer"><span>内容来源 · <a :href="NEWS_URL" target="_blank" rel="noopener noreferrer">F1 COSMOS</a></span><span role="status">{{ loading ? '正在获取新闻…' : updatedAt ? `${stale ? '缓存于' : '更新于'} ${newsDate(updatedAt)}` : '了解赛道内外的最新动态' }}</span></footer>
  </section>
</template>

<style scoped>
.news-page { height: 100%; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 8px 24px 14px; }
.news-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex: none; }
.eyebrow { display: block; color: var(--ink-3); font: 700 9px/1.5 var(--font-latin); letter-spacing: .16em; }
.heading h1 { display: flex; align-items: center; gap: 10px; font-size: 28px; line-height: 1.5; }
.title-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--c-500); }
.heading p { font-size: 12px; color: var(--ink-3); margin-top: 2px; }
.header-actions { display: flex; align-items: center; gap: 8px; }
a { color: inherit; text-decoration: none; }
.news-workspace { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--c-100); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow-paper); }
.filters { flex: none; display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; padding: 12px 16px; border-bottom: 1px solid var(--c-100); }
.feed-tabs { display: flex; padding: 3px; gap: 4px; background: var(--c-50); border-radius: 8px; }
.feed-tabs button { border: 0; border-radius: 6px; padding: 7px 14px; background: transparent; color: var(--ink-3); display: flex; align-items: center; gap: 7px; cursor: pointer; font-size: 12px; font-weight: 800; }
.feed-tabs button.active { color: var(--on-accent); background: var(--c-500); }
.feed-tabs button:not(.active):hover { background: var(--c-100); color: var(--ink); }
.source-filter { display: flex; align-items: center; gap: 8px; color: var(--ink-3); font-size: 11px; }
.source-filter select { max-width: 170px; min-width: 120px; color: var(--ink); background: var(--surface); border: 1px solid var(--c-200); border-radius: 6px; padding: 7px 24px 7px 9px; font-size: 11px; cursor: pointer; }
.source-filter select:disabled { opacity: .6; cursor: wait; }
.source-retry { border: 0; background: none; padding: 4px 0; color: var(--c-700); text-decoration: underline; cursor: pointer; font-size: 11px; }
.feed-label { margin-left: auto; color: var(--ink-3); font-size: 11px; }
.news-columns { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(310px, 38%) minmax(0, 1fr); }
.feed { display: flex; flex-direction: column; min-height: 0; min-width: 0; border-right: 1px solid var(--c-100); }
.feed-caption { display: flex; align-items: center; justify-content: space-between; padding: 11px 16px; color: var(--ink-3); font-size: 10px; border-bottom: 1px solid var(--c-100); }
.feed-caption span:first-child { color: var(--ink-2); font-weight: 800; }
.feed-scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.news-list { padding: 0; margin: 0; list-style: none; }
.news-item { position: relative; width: 100%; display: flex; align-items: flex-start; gap: 12px; padding: 15px 14px; border: 0; border-bottom: 1px solid var(--c-100); background: transparent; text-align: left; color: var(--ink); cursor: pointer; }
.news-item:hover { background: var(--c-50); }
.news-item.selected { background: rgba(var(--c-500-rgb), .07); }
.news-item.selected::before { content: ''; position: absolute; left: 0; top: 12px; bottom: 12px; width: 3px; background: var(--c-500); border-radius: 0 3px 3px 0; }
.news-item:focus-visible { outline-offset: -3px; }
.thumbnail { display: grid; place-items: center; flex: none; width: 104px; height: 78px; overflow: hidden; border-radius: 6px; background: var(--c-100); color: var(--ink-3); }
.thumbnail img { width: 100%; height: 100%; object-fit: cover; }
.item-copy { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 7px; flex: 1; }
.item-title { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-size: 12px; line-height: 1.65; font-weight: 800; overflow-wrap: anywhere; }
.item-meta { width: 100%; display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 8px; color: var(--ink-3); font-size: 9px; line-height: 1.5; }
.item-source { font-family: system-ui, sans-serif; font-weight: 700; overflow-wrap: anywhere; }
.item-meta time { white-space: nowrap; margin-left: auto; }
.category { display: inline-block; max-width: 100%; padding: 2px 6px; border: 1px solid var(--c-200); border-radius: 4px; color: var(--ink-3); font-size: 9px; font-weight: 400; line-height: 1.4; overflow-wrap: anywhere; }
.load-more { display: flex; justify-content: center; padding: 20px 12px; color: var(--ink-3); font-size: 10px; }
.load-more .ui-btn { min-width: 140px; }
.reader { min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain; }
.reader-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 24px; border-bottom: 1px solid var(--c-100); font-size: 10px; color: var(--ink-3); }
.reader-toolbar a, .back-button { display: flex; align-items: center; gap: 5px; }
.back-button { padding: 3px 0; color: var(--ink-2); background: transparent; border: 0; cursor: pointer; font-size: 11px; }
.reader-toolbar a:hover, .back-button:hover { color: var(--c-700); }
.article { padding: 24px; max-width: 900px; margin: 0 auto; overflow-wrap: anywhere; }
.article-kicker { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; color: var(--c-700); font: 700 11px/1.4 system-ui, sans-serif; }
.article h2 { font-size: 23px; line-height: 1.6; letter-spacing: -.02em; }
.article-date { display: block; color: var(--ink-3); font-size: 10px; line-height: 1.7; margin-top: 12px; }
.article-image { display: block; width: 100%; max-height: 310px; object-fit: cover; border-radius: 8px; margin-top: 22px; aspect-ratio: 16 / 9; }
.summary { padding: 16px 18px; margin-top: 22px; background: rgba(var(--c-500-rgb), .05); border-left: 3px solid var(--c-500); border-radius: 0 8px 8px 0; }
.summary > span { display: flex; align-items: center; gap: 6px; color: var(--c-700); font-size: 11px; font-weight: 800; margin-bottom: 8px; }
.summary p { color: var(--ink-2); font-size: 13px; line-height: 1.9; }
.article-content { color: var(--ink-2); font-size: 13px; line-height: 2; }
.article-content p, .article-content ul, .article-content blockquote { margin: 20px 0 0; }
.article-content h3 { margin: 28px 0 0; color: var(--ink); font-size: 16px; font-weight: 800; }
.article-content ul { padding-left: 20px; }
.article-content li + li { margin-top: 8px; }
.article-content blockquote { padding: 8px 16px; border-left: 2px solid var(--c-300); color: var(--ink-3); }
.article-footer { margin-top: 32px; padding-top: 20px; border-top: 1px solid var(--c-100); display: flex; align-items: center; flex-wrap: wrap; gap: 15px; justify-content: space-between; }
.article-footer p { color: var(--ink-3); font-size: 10px; line-height: 1.9; }
.reader-empty { height: 100%; min-height: 320px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 20px; text-align: center; }
.reader-art { position: relative; width: 106px; height: 106px; display: grid; place-items: center; margin-bottom: 30px; border: 1px solid var(--c-200); border-radius: 26px; background: var(--c-50); color: var(--ink-3); transform: rotate(-5deg); }
.reader-art span { position: absolute; right: -10px; bottom: 8px; padding: 6px 8px; border: 4px solid var(--surface); border-radius: 9px; background: var(--c-500); color: var(--on-accent); font: 700 12px var(--font-latin); transform: rotate(5deg); }
.reader-empty h2 { font-size: 20px; margin-top: 14px; }
.reader-empty p { color: var(--ink-3); font-size: 12px; line-height: 1.9; margin-top: 14px; }
.reader-hint { margin-top: 28px; display: flex; align-items: center; gap: 7px; font-size: 10px; color: var(--ink-3); }
.reader-hint i { width: 5px; height: 5px; background: var(--c-500); border-radius: 50%; }
.empty-feed { padding: 45px 24px; display: flex; flex-direction: column; align-items: center; gap: 16px; text-align: center; color: var(--ink-3); }
.empty-feed h2 { color: var(--ink-2); font-size: 16px; }
.empty-feed p { font-size: 12px; line-height: 1.9; }
.notice { padding: 12px 16px; background: var(--c-50); color: var(--ink-3); font-size: 11px; line-height: 1.8; }
.feed-error { padding: 16px; text-align: center; font-size: 11px; line-height: 1.8; color: var(--bad); }
.feed-error .ui-btn { margin-top: 12px; }
.article-loading { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 32px 0; font-size: 12px; color: var(--ink-3); }
.article-error { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 24px 0; font-size: 12px; color: var(--ink-3); }
.article-error p { width: 100%; line-height: 1.8; }
.article-error a { text-decoration: underline; }
.news-footer { flex: none; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 5px 14px; color: var(--ink-3); font-size: 9px; }
.news-footer a:hover { text-decoration: underline; }
.skeleton-list { padding: 0 14px; }
.skeleton-row { display: flex; gap: 12px; padding: 18px 0; border-bottom: 1px solid var(--c-100); }
.skeleton-row > i { width: 104px; height: 78px; flex: none; }
.skeleton-row div { flex: 1; }
.skeleton-row i { display: block; background: var(--c-100); border-radius: 5px; animation: breathe 1.5s ease-in-out infinite alternate; }
.skeleton-row div i { height: 10px; margin: 4px 0 12px; }
.skeleton-row div i:last-child { width: 55%; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.spinning { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes breathe { to { opacity: .4; } }
@media (prefers-reduced-motion: reduce) { .spinning, .skeleton-row i { animation: none; } }
@container panel (max-width: 1100px) {
  .news-page { padding-inline: 16px; gap: 12px; }
  .article, .reader-toolbar { padding-inline: 20px; }
  .article h2 { font-size: 21px; }
  .news-columns { grid-template-columns: minmax(290px, 39%) minmax(0, 1fr); }
  .thumbnail { width: 90px; height: 72px; }
}
@container panel (max-width: 850px) {
  .news-columns { display: flex; }
  .feed { width: 100%; border-right: 0; }
  .reader { display: none; width: 100%; }
  .has-article .feed { display: none; }
  .has-article .reader { display: block; }
  .feed-label, .source-filter > span { display: none; }
  .filters { justify-content: space-between; padding-inline: 12px; gap: 8px; }
  .thumbnail { width: 110px; height: 78px; }
  .item-title { font-size: 13px; }
  .news-item { gap: 14px; }
  .source-filter select { min-width: 100px; max-width: 145px; }
  .news-header { align-items: flex-start; }
  .header-actions { gap: 5px; flex-wrap: wrap; justify-content: flex-end; }
  .header-actions .ghost { display: none; }
}
@container panel (max-height: 700px) {
  .heading > .eyebrow, .heading > p { display: none; }
  .heading h1 { font-size: 24px; }
  .news-page { gap: 10px; }
  .filters { padding-block: 8px; }
}
</style>
