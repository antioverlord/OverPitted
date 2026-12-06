<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from '../ui/Icon.vue';
import CardFace from '../ui/CardFace.vue';
import PackOpening from '../ui/PackOpening.vue';
import names from '../data/names-zh.json';
import { CARDS, LOCAL_CARDS, RARITIES, RECYCLE_COINS, PITY_LIMITS, SINGLE_COST, TEN_COST, availableCoins, busy, drawCards, gacha, storageError, cloudMode, cloudReady, cloudAccount, economyMessage, refreshGacha, pendingDrawCount, type DrawnCard } from '../stores/gacha';
import { go } from '../stores/ui';
import { reducedMotion } from '../stores/env';
import { soundSettings, setCardSound } from '../stores/sound';
import { preloadGachaSounds, wakeGachaAudio, playGachaPackOpen, playGachaFlip, playGachaSlide, stopGachaSounds } from '../ui/gacha-sound';

type Card = (typeof CARDS)[number];
type Drawn = DrawnCard;
const poolCards = computed(() => cloudMode.value ? CARDS : LOCAL_CARDS);
const tab = ref<'draw' | 'collection' | 'history'>('draw');
const query = ref('');
const rarityFilter = ref('all');
const seasonFilter = ref('all');
const ownership = ref('all');
const message = ref('');
const dialog = ref<HTMLDialogElement>();
const modal = ref<'results' | 'detail' | 'rules'>('rules');
const selected = ref<Card>();
const results = ref<Drawn[]>([]);
const revealed = ref<string[]>([]);
const settled = ref<string[]>([]);
const quiet = ref<string[]>([]);
const phase = ref<'idle' | 'pack' | 'tear' | 'burst' | 'deal' | 'ready' | 'closing'>('idle');
const openingCount = ref<1 | 10>(1);
const dealOffsets = ref<Record<string, { x: number; y: number; rotate: number }>>({});
const flippingAll = ref(false);
const spotlight = ref<string | null>(null);
const sceneBusy = computed(() => busy.value || phase.value !== 'idle');
const pityRows = [{ id: 'skin' as const, label: '珍藏', hard: PITY_LIMITS.skin }, { id: 'legendary' as const, label: '传奇', hard: PITY_LIMITS.legendary }];
const failedImages = ref(new Set<string>());
watch(() => poolCards.value.map(card => [card.id, card.image] as const), (next, previous) => {
  const images = new Map(next), before = new Map(previous ?? []);
  for (const id of failedImages.value) if (!images.has(id) || images.get(id) !== before.get(id)) failedImages.value.delete(id);
});
const byId = computed(() => new Map(poolCards.value.map(c => [c.id, c])));
watch(byId, cards => { if (selected.value) selected.value = cards.get(selected.value.id) ?? selected.value; });
const seasons = computed(() => [...new Set(['2024', '2025', '2026', ...poolCards.value.map(c => seasonOf(c)).filter(Boolean)])].sort());
const seasonOf = (c: Card) => /^20\d{2}/.exec(c.series)?.[0] ?? '';
const seasonEmpty = computed(() => seasonFilter.value !== 'all' && !poolCards.value.some(c => seasonOf(c) === seasonFilter.value));
const spotlightCard = computed(() => card(results.value.find(c => c.key === spotlight.value)?.cardId ?? ''));
const searchKey = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const searchIndex = computed(() => new Map(poolCards.value.map(c => {
  const original = searchKey(`${c.driver} ${c.name} ${c.team} ${c.number} ${c.series}`);
  const aliases = Object.entries(names).filter(([name]) => original.includes(searchKey(name))).map(([, zh]) => zh);
  return [c.id, `${original} ${aliases.join(' ')}`];
})));
const ownedCount = computed(() => poolCards.value.filter(c => (gacha.collection[c.id]?.count ?? 0) > 0).length);
const progress = computed(() => poolCards.value.length ? Math.round(ownedCount.value / poolCards.value.length * 100) : 0);
const newCount = computed(() => results.value.filter(c => settled.value.includes(c.key) && c.isNew).length);
const recycledCoins = computed(() => results.value.reduce((total, c) => total + (settled.value.includes(c.key) ? c.recycledCoins : 0), 0));
const allRevealed = computed(() => results.value.length > 0 && results.value.every(c => settled.value.includes(c.key)));
const preview = computed(() => {
  const picks = [...poolCards.value].sort((a, b) => rarity(b.rarity).weight - rarity(a.rarity).weight);
  return [picks.find(c => c.rarity === 'rare') ?? picks[0], picks.find(c => c.rarity === 'legendary') ?? picks[1], picks.find(c => c.rarity === 'epic') ?? picks[2]].filter((c): c is Card => !!c);
});
const filtered = computed(() => poolCards.value.filter(c => {
  const needle = searchKey(query.value.trim());
  return (!needle || searchIndex.value.get(c.id)?.includes(needle))
    && (rarityFilter.value === 'all' || c.rarity === rarityFilter.value)
    && (seasonFilter.value === 'all' || seasonOf(c) === seasonFilter.value)
    && (ownership.value === 'all'
      || (ownership.value === 'owned' && !!gacha.collection[c.id]?.count)
      || (ownership.value === 'missing' && !gacha.collection[c.id]?.count));
}).sort((a, b) => Number(a.orientation === 'landscape') - Number(b.orientation === 'landscape')));
function clearFilters() { query.value = ''; rarityFilter.value = 'all'; seasonFilter.value = 'all'; ownership.value = 'all'; }
function rarity(id: string) { return RARITIES.find(r => r.id === id) ?? RARITIES[0]!; }
function card(id: string) { return byId.value.get(id); }
function broken(id: string) { failedImages.value.add(id); }
async function openModal(kind: typeof modal.value, item?: Card) {
  modal.value = kind;
  selected.value = item;
  await nextTick();
  if (dialog.value && !dialog.value.open) dialog.value.showModal();
}
let scene = 0;
let closedAt = 0;
const jobs = new Map<ReturnType<typeof setTimeout>, () => void>();
function pause(ms: number) {
  if (reducedMotion.value) return Promise.resolve();
  return new Promise<void>(resolve => {
    const id = setTimeout(() => { jobs.delete(id); resolve(); }, ms);
    jobs.set(id, resolve);
  });
}
function cancelJobs() { for (const [id, done] of jobs) { clearTimeout(id); done(); } jobs.clear(); }
async function closeModal() {
  if (modal.value !== 'results') { dialog.value?.close(); return; }
  if (phase.value === 'closing') return;
  const token = ++scene;
  cancelJobs(); stopGachaSounds(); spotlight.value = null; flippingAll.value = false;
  phase.value = 'closing';
  await pause(460 + Math.max(0, results.value.length - 1) * 18);
  if (token !== scene) return;
  dialog.value?.close(); phase.value = 'idle'; closedAt = performance.now();
}
function resetScene() { results.value = []; revealed.value = []; settled.value = []; quiet.value = []; spotlight.value = null; flippingAll.value = false; dealOffsets.value = {}; }
async function positionDeal() {
  await nextTick();
  const slots = dialog.value?.querySelectorAll<HTMLElement>('.reveal-card') ?? [];
  const offsets: typeof dealOffsets.value = {};
  slots.forEach((slot, index) => {
    const box = slot.getBoundingClientRect();
    const item = results.value[index];
    if (item) offsets[item.key] = { x: window.innerWidth / 2 - box.left - box.width / 2, y: window.innerHeight * .46 - box.top - box.width * .7, rotate: (index - (results.value.length - 1) / 2) * 4 };
  });
  dealOffsets.value = offsets;
}
async function draw(count: 1 | 10) {
  if (sceneBusy.value) return;
  const token = ++scene;
  wakeGachaAudio(); resetScene(); openingCount.value = count; phase.value = 'pack';
  message.value = '';
  await openModal('results');
  const holding = pause(520);
  const outcome = await drawCards(count);
  await holding;
  if (token !== scene) return;
  if (!outcome.ok) { message.value = outcome.error || '抽取失败，请重试。'; dialog.value?.close(); phase.value = 'idle'; return; }
  results.value = outcome.cards;
  phase.value = 'tear'; playGachaPackOpen();
  await pause(650);
  if (token !== scene) return;
  phase.value = 'burst'; playGachaSlide();
  await positionDeal();
  await pause(650);
  if (token !== scene) return;
  phase.value = 'deal';
  await pause(520 + (count - 1) * 45);
  if (token === scene) phase.value = 'ready';
}
function guardDrawKey(e: KeyboardEvent) { if (e.repeat || ((e.key === ' ' || e.key === 'Enter') && performance.now() - closedAt < 450)) e.preventDefault(); }
function guardDrawKeyUp(e: KeyboardEvent) { if (e.key === ' ' && performance.now() - closedAt < 450) e.preventDefault(); }
async function flip(key: string, soft = false) {
  if (phase.value !== 'ready' || revealed.value.includes(key)) return;
  const token = scene;
  wakeGachaAudio();
  if (soft) quiet.value.push(key);
  revealed.value.push(key); playGachaFlip(soft);
  await pause(flipDuration(key, soft));
  if (token !== scene || phase.value !== 'ready') return;
  settled.value.push(key);
}
function flipDuration(key: string, soft = false) {
  const item = results.value.find(c => c.key === key);
  const grade = card(item?.cardId ?? '')?.rarity ?? 'common';
  const duration = { common: 640, rare: 900, epic: 1200, uncommon: 1500, skin: 1700, legendary: 2000 }[grade];
  return soft && grade === 'common' ? 520 : duration;
}
async function revealAll() {
  if (phase.value !== 'ready' || flippingAll.value) return;
  flippingAll.value = true;
  const token = scene;
  const flips: Promise<void>[] = [];
  for (const item of results.value) {
    if (token !== scene || phase.value !== 'ready') return;
    flips.push(flip(item.key, true));
    await pause(70);
  }
  await Promise.all(flips);
  if (token === scene) flippingAll.value = false;
}
function inspectReveal(key: string) {
  if (phase.value !== 'ready' || !settled.value.includes(key)) return;
  spotlight.value = spotlight.value === key ? null : key;
  if (spotlight.value) playGachaSlide();
}
function showBatch(batch: { cards: Drawn[] }) {
  ++scene; cancelJobs(); resetScene(); phase.value = 'ready';
  results.value = batch.cards;
  revealed.value = batch.cards.map(c => c.key);
  settled.value = [...revealed.value];
  void openModal('results');
}
const date = (at: number) => new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(at);
const refreshing = ref(false);
let refreshTimer: ReturnType<typeof setInterval> | undefined;
async function refreshCollection() {
  if (refreshing.value || sceneBusy.value || document.hidden) return;
  refreshing.value = true;
  try { await refreshGacha(); } catch (error) { message.value = error instanceof Error ? error.message : '同步失败，请稍后重试。'; }
  finally { refreshing.value = false; }
}
watch(cloudAccount, () => { ++scene; cancelJobs(); stopGachaSounds(); dialog.value?.close(); resetScene(); failedImages.value.clear(); phase.value = 'idle'; message.value = ''; });
onMounted(() => { preloadGachaSounds(); void refreshCollection(); window.addEventListener('focus', refreshCollection); refreshTimer = setInterval(refreshCollection, 15_000); });
onBeforeUnmount(() => { ++scene; cancelJobs(); stopGachaSounds(); dialog.value?.close(); window.removeEventListener('focus', refreshCollection); clearInterval(refreshTimer); });
</script>

<template>
  <div class="gacha-page">
    <header class="head ui-page-header">
      <div><span class="ui-page-eyebrow">PADDOCK · COLLECTION</span><div class="ui-page-title-row"><h1 class="ui-page-title">抽卡</h1></div><p class="ui-page-description">把围场，收入收藏。</p></div>
      <button class="ui-btn ghost small" data-testid="gacha-rules" @click="openModal('rules')"><Icon name="info" :size="16" />卡池与概率</button>
    </header>

    <div class="gacha-content">
    <div class="page-tabs" role="tablist" aria-label="卡片功能">
      <button class="ui-tab" :class="{ on: tab === 'draw' }" role="tab" :aria-selected="tab === 'draw'" @click="tab = 'draw'"><Icon name="spark" :size="16" />抽取卡片</button>
      <button class="ui-tab" data-testid="gacha-collection" :class="{ on: tab === 'collection' }" role="tab" :aria-selected="tab === 'collection'" @click="tab = 'collection'"><Icon name="backpack" :size="16" />我的图鉴 <span class="tab-count">{{ ownedCount }}/{{ poolCards.length }}</span></button>
      <button class="ui-tab" :class="{ on: tab === 'history' }" role="tab" :aria-selected="tab === 'history'" @click="tab = 'history'"><Icon name="clock" :size="16" />抽取记录</button>
    </div>

    <div class="collection-status"><span>{{ economyMessage }}<small v-if="cloudMode">本机收藏在退出登录后可见</small></span><button class="ui-btn ghost small" :disabled="refreshing || sceneBusy" @click="refreshCollection">{{ refreshing ? '同步中…' : '刷新收藏' }}</button></div>
    <p v-if="message || (!cloudMode && storageError)" class="notice" role="alert">{{ message || storageError }}</p>

    <div v-if="tab === 'draw'" class="draw-content ui-scroll" role="tabpanel" aria-label="抽取卡片">
      <section class="pool">
        <div class="pool-copy">
          <span class="pool-kicker"><i></i>F1 TOPPS · DIGITAL COLLECTION</span>
          <h2>发车收藏池</h2>
          <p>从车手卡到特别插卡，<br />下一张惊喜，等你揭晓。</p>
          <div class="pool-tags"><span>{{ poolCards.length }} 张卡面</span><span>{{ cloudMode ? '在线收藏' : '本机收藏' }}</span></div>
          <button class="pool-link" @click="tab = 'collection'">查看完整卡池 <Icon name="forward" :size="15" /></button>
        </div>
        <div class="card-fan" aria-label="卡池精选卡面">
          <div v-for="(c, i) in preview" :key="c.id" class="fan-card" :class="`fan-${i}`" :style="{ '--rarity': rarity(c.rarity).color }">
            <CardFace v-if="!failedImages.has(c.id)" :card="c" presentation="portrait" :alt="`${c.driver} · ${c.name}`" @error="broken(c.id)" />
            <span v-else class="image-fallback"><Icon name="card" :size="32" />卡面暂不可用</span>
          </div>
          <span class="fan-label">LIGHTS OUT. CARDS IN.</span>
        </div>
        <span class="pool-number" aria-hidden="true">01</span>
      </section>

      <section class="draw-dock" aria-label="抽卡操作">
        <div class="pity-gauges"><div v-for="row in pityRows" :key="row.id" class="pity-gauge" :data-pity="row.id"><span>{{ row.label }}保底 <b>{{ gacha.pity[row.id] }} / {{ row.hard }}</b></span><div role="progressbar" :aria-label="`${row.label}保底进度`" :aria-valuenow="Math.min(gacha.pity[row.id], row.hard)" :aria-valuemin="0" :aria-valuemax="row.hard"><i :style="{ width: `${Math.min(100, gacha.pity[row.id] / row.hard * 100)}%` }"></i></div><small>最多还需 {{ Math.max(1, row.hard - gacha.pity[row.id]) }} 抽</small></div><span v-if="!pityRows.length" class="pity-done">珍藏与传奇已集齐</span></div>
        <div class="balance"><span>可用 Pitcoins</span><b><Icon name="coin" :size="22" />{{ availableCoins.toLocaleString('en-US') }}</b><small>可抽 {{ Math.floor(availableCoins / SINGLE_COST) }} 次</small></div>
        <div class="draw-actions">
          <button class="ui-btn draw-button" data-testid="gacha-draw-one" :disabled="sceneBusy || (cloudMode && !cloudReady) || (pendingDrawCount !== 1 && availableCoins < SINGLE_COST)" @keydown="guardDrawKey" @keyup="guardDrawKeyUp" @click="draw(1)"><span>{{ pendingDrawCount === 1 ? '确认上次单抽' : '抽取 1 张' }}</span><small><Icon name="coin" :size="14" />{{ SINGLE_COST }}</small></button>
          <button class="ui-btn primary draw-button ten" data-testid="gacha-draw-ten" :disabled="sceneBusy || (cloudMode && !cloudReady) || (pendingDrawCount !== 10 && availableCoins < TEN_COST)" @keydown="guardDrawKey" @keyup="guardDrawKeyUp" @click="draw(10)"><span>{{ sceneBusy ? '正在开包…' : pendingDrawCount === 10 ? '确认上次十连' : '抽取 10 张' }}</span><small><Icon name="coin" :size="14" />{{ TEN_COST }}</small></button>
        </div>
        <div v-if="(!cloudMode || cloudReady) && availableCoins < SINGLE_COST" class="low-balance" role="status">Pitcoins 不足，参与预测可获得奖励。<button @click="go('predict')">去预测 →</button></div>
      </section>

      <div class="collection-strip">
        <div><span class="ui-eyebrow">YOUR GARAGE</span><strong>收藏进度 <b>{{ ownedCount }}<small> / {{ poolCards.length }}</small></b></strong><div class="progress" role="progressbar" :aria-valuenow="ownedCount" :aria-valuemin="0" :aria-valuemax="poolCards.length" aria-label="图鉴收集进度"><i :style="{ width: `${progress}%` }"></i></div></div>
        <div class="draw-total"><b>{{ gacha.totalDraws }}</b><span>累计抽取</span></div>
        <button class="ui-btn small" @click="tab = 'collection'">打开图鉴<Icon name="forward" :size="14" /></button>
      </div>
    </div>

    <div v-else-if="tab === 'collection'" class="collection-content" role="tabpanel" aria-label="我的图鉴">
      <div class="filters">
        <label class="search"><Icon name="search" :size="16" /><input v-model="query" class="ui-input" type="search" placeholder="搜索车手、车队或卡名" aria-label="搜索卡片" /></label>
        <select v-model="rarityFilter" class="ui-input" aria-label="筛选稀有度"><option value="all">全部稀有度</option><option v-for="r in RARITIES" :key="r.id" :value="r.id">{{ r.label }}</option></select>
        <select v-model="seasonFilter" class="ui-input series-filter season-filter" aria-label="筛选赛季"><option value="all">全部赛季</option><option v-for="season in seasons" :key="season" :value="season">{{ season }} 赛季</option></select>
        <select v-model="ownership" class="ui-input" aria-label="筛选收藏状态"><option value="all">完整卡池</option><option value="owned">已拥有</option><option value="missing">未收集</option></select>
      </div>
      <div class="collection-heading"><span aria-live="polite">显示 {{ filtered.length }} 种 · 已收集 {{ ownedCount }} / {{ poolCards.length }} 种</span><small>点击卡片查看详情与来源</small></div>
      <div class="album ui-scroll">
        <button v-for="(c, index) in filtered" :key="c.id" class="album-card" :class="{ unowned: !gacha.collection[c.id]?.count, landscape: c.orientation === 'landscape', 'landscape-start': c.orientation === 'landscape' && (index === 0 || filtered[index - 1]?.orientation !== 'landscape') }" :data-card-id="c.id" :style="{ '--rarity': rarity(c.rarity).color }" :aria-label="`${c.driver}，${c.name}，${gacha.collection[c.id]?.count ? '已收集' : '未收集'}`" @click="openModal('detail', c)">
          <span class="album-art"><CardFace v-if="!failedImages.has(c.id)" :card="c" :alt="c.name" loading="lazy" :subdued="!gacha.collection[c.id]?.count" @error="broken(c.id)" /><span v-else class="image-fallback"><Icon name="card" :size="28" />卡面暂不可用</span><span v-if="!gacha.collection[c.id]?.count" class="locked"><Icon name="lock" :size="13" />待收集</span><span v-else class="quantity"><Icon name="check" :size="13" />已收集</span></span>
          <span class="rarity-label">{{ rarity(c.rarity).label }}</span><b>{{ c.driver }}</b><small>{{ c.name }}</small><small class="album-meta">{{ c.number ? `#${c.number} · ` : '' }}{{ seasonOf(c) }} 赛季</small>
        </button>
        <div v-if="!filtered.length" class="empty"><Icon name="search" :size="30" /><b>{{ seasonEmpty ? `${seasonFilter} 赛季卡片尚未收录` : '还没有符合条件的卡片' }}</b><p>{{ seasonEmpty ? '先看看其他赛季的收藏吧。' : '换个搜索词或筛选条件试试。' }}</p><button class="ui-btn small" @click="clearFilters">查看完整卡池</button></div>
      </div>
    </div>

    <div v-else class="history-content ui-scroll" role="tabpanel" aria-label="抽取记录">
      <p class="history-note">最近 {{ gacha.history.length }} 次开包</p>
      <button v-for="batch in gacha.history" :key="batch.id" class="history-row" @click="showBatch(batch)"><span class="history-icon"><Icon name="card" :size="22" /></span><span><b>{{ batch.count === 10 ? '十连开包' : '单张抽取' }}</b><small>{{ date(batch.at) }} · {{ batch.cards.filter(c => c.isNew).length }} 张新卡</small><small v-if="batch.recycledCoins" class="recycle-summary">分解返还 +{{ batch.recycledCoins }} Pitcoins</small></span><span class="mini-cards"><img v-for="drawn in batch.cards.slice(0, 3)" :key="drawn.key" :src="card(drawn.cardId)?.image" alt="" loading="lazy" /></span><span class="history-cost">−{{ batch.cost }}<small>Pitcoins</small></span><Icon name="forward" :size="16" /></button>
      <div v-if="!gacha.history.length" class="empty"><Icon name="card" :size="36" /><b>第一张收藏，从这里开始</b><p>开包后，可以在这里重温每一次惊喜。</p><button class="ui-btn primary" @click="tab = 'draw'">去抽卡</button></div>
    </div>

    </div>
    <dialog ref="dialog" class="gacha-dialog" :class="`modal-${modal}`" :data-phase="phase" aria-labelledby="gacha-modal-title" @click="e => { if (e.target === dialog) closeModal(); }" @keydown.esc.stop @cancel.prevent.stop="closeModal">
      <div class="modal-shell">
        <header class="modal-head"><div><span class="ui-eyebrow">{{ modal === 'results' ? 'PADDOCK · REVEAL' : modal === 'detail' ? 'CARD DETAILS' : 'COLLECTION GUIDE' }}</span><h2 id="gacha-modal-title">{{ modal === 'results' ? '你的围场新收藏' : modal === 'detail' ? selected?.driver : '卡池与抽取规则' }}</h2></div><div class="scene-tools"><button v-if="modal === 'results'" class="ui-btn ghost small" data-testid="gacha-sound-toggle" :aria-pressed="soundSettings.cardEnabled" @click="setCardSound(!soundSettings.cardEnabled)">{{ soundSettings.cardEnabled ? '卡面音效开' : '卡面音效关' }}</button><button class="ui-btn ghost modal-close" :data-testid="modal === 'results' ? 'gacha-results-close' : undefined" aria-label="关闭弹窗" @click="closeModal"><Icon name="close" :size="20" /></button></div></header>

        <template v-if="modal === 'results'">
          <p class="reveal-hint" aria-live="polite">{{ phase !== 'ready' ? (phase === 'closing' ? '收藏已保存' : '') : allRevealed ? `${newCount} 张新卡${recycledCoins ? ` · 分解 +${recycledCoins} Pitcoins` : ''}` : `点击翻开 · ${settled.length} / ${results.length}` }}</p>
          <div v-if="results.length" class="reveal-grid ui-scroll" :class="{ single: results.length === 1 }">
            <button v-for="(drawn, index) in results" :key="drawn.key" class="reveal-card" :class="{ flipped: revealed.includes(drawn.key), settled: settled.includes(drawn.key), quiet: quiet.includes(drawn.key) }" :data-card-id="drawn.cardId" :style="{ '--rarity': settled.includes(drawn.key) ? rarity(card(drawn.cardId)?.rarity ?? 'common').color : 'transparent', '--index': index, '--flip-ms': `${revealed.includes(drawn.key) ? flipDuration(drawn.key, quiet.includes(drawn.key)) : 640}ms`, '--deal-x': `${dealOffsets[drawn.key]?.x ?? 0}px`, '--deal-y': `${dealOffsets[drawn.key]?.y ?? 0}px`, '--deal-rotate': `${dealOffsets[drawn.key]?.rotate ?? 0}deg` }" :disabled="phase !== 'ready' || flippingAll" :aria-label="settled.includes(drawn.key) ? `${card(drawn.cardId)?.driver}，${card(drawn.cardId)?.name}` : '翻开卡片'" :aria-pressed="revealed.includes(drawn.key)" @click="settled.includes(drawn.key) ? inspectReveal(drawn.key) : flip(drawn.key)">
              <span class="flip-space"><span class="flip-inner"><span class="card-back"><span class="back-mark">OP<span>PADDOCK<br />COLLECTION</span></span><Icon name="spark" :size="28" /><small>点击揭晓</small></span><span class="card-front" :aria-hidden="!settled.includes(drawn.key)"><CardFace v-if="card(drawn.cardId) && !failedImages.has(drawn.cardId)" :card="card(drawn.cardId)!" presentation="portrait" :effects-active="settled.includes(drawn.key)" :alt="settled.includes(drawn.key) ? card(drawn.cardId)!.name : ''" @error="broken(drawn.cardId)" /><span v-else class="image-fallback">卡面暂不可用</span><i v-if="drawn.isNew && settled.includes(drawn.key)" class="new-tag">NEW</i><i v-else-if="settled.includes(drawn.key)" class="duplicate-stamp">重复 · 已分解</i></span></span><span v-if="settled.includes(drawn.key)" class="reveal-ring" aria-hidden="true"></span></span>
              <span class="reveal-caption" :class="{ visible: settled.includes(drawn.key) }" :aria-hidden="!settled.includes(drawn.key)"><template v-if="settled.includes(drawn.key)"><span class="rarity-label">{{ rarity(card(drawn.cardId)?.rarity ?? 'common').label }}</span><b>{{ card(drawn.cardId)?.driver }}</b><small v-if="drawn.recycledCoins" class="recycle-label">已分解 +{{ drawn.recycledCoins }} Pitcoins</small><small v-else>{{ card(drawn.cardId)?.number }}</small></template></span>
            </button>
          </div>
          <footer class="modal-foot"><span>{{ allRevealed ? (recycledCoins ? `分解返还 +${recycledCoins} Pitcoins` : '新卡已收入图鉴') : '' }}</span><button v-if="!allRevealed" class="ui-btn primary" data-testid="gacha-reveal-all" :disabled="phase !== 'ready' || flippingAll" @click="revealAll"><Icon name="spark" :size="16" />{{ flippingAll ? '正在揭晓…' : '全部揭晓' }}</button><button v-else class="ui-btn primary" @click="closeModal">完成<Icon name="check" :size="16" /></button></footer>
          <PackOpening v-if="phase !== 'idle'" :phase="phase" :count="openingCount" :reduced="reducedMotion" />
          <div v-if="spotlight && spotlightCard" class="reveal-spotlight" @click="spotlight = null"><button aria-label="返回翻卡结果" @click.stop="spotlight = null"><Icon name="close" :size="22" /></button><div class="spotlight-face" :class="{ landscape: spotlightCard.orientation === 'landscape' }"><CardFace :card="spotlightCard" :alt="spotlightCard.name" /></div><small>点击空白处返回</small></div>
        </template>

        <div v-if="modal === 'detail' && selected" class="detail-body ui-scroll" :class="{ landscape: selected.orientation === 'landscape' }">
          <div class="detail-image" :style="{ '--rarity': rarity(selected.rarity).color }"><CardFace v-if="!failedImages.has(selected.id)" :card="selected" :alt="`${selected.driver} ${selected.name}`" @error="broken(selected.id)" /><span v-else class="image-fallback">卡面暂不可用</span></div>
          <div class="detail-info"><span class="rarity-label" :style="{ '--rarity': rarity(selected.rarity).color }">{{ rarity(selected.rarity).label }}</span><h3>{{ selected.name }}</h3><p>{{ selected.series }}</p><dl><div><dt>车手</dt><dd>{{ selected.driver }}</dd></div><div><dt>车队</dt><dd>{{ selected.team }}</dd></div><div><dt>卡号</dt><dd>{{ selected.number || '未标注' }}</dd></div><div><dt>收藏状态</dt><dd>{{ gacha.collection[selected.id]?.count ? '已收集' : '未收集' }}</dd></div></dl><a v-if="selected.sourceUrl" class="source-link" :href="selected.sourceUrl" target="_blank" rel="noopener noreferrer">查看卡面来源 ↗</a></div>
        </div>

        <div v-else-if="modal === 'rules'" class="rules-body ui-scroll">
          <table><thead><tr><th>品质</th><th>卡片种数</th><th>固定概率</th><th>重复分解</th></tr></thead><tbody><tr v-for="r in RARITIES" :key="r.id"><td><span class="rarity-dot" :style="{ background: r.color }"></span>{{ r.label }}</td><td>{{ poolCards.filter(c => c.rarity === r.id).length }}</td><td>{{ r.weight }}%</td><td>+{{ RECYCLE_COINS[r.id] }}</td></tr></tbody></table>
          <ul><li>单抽 {{ SINGLE_COST }} Pitcoins，十连 {{ TEN_COST }} Pitcoins。</li><li>基础概率固定，同品质卡片等概率，重复卡自动分解。</li><li>珍藏 {{ PITY_LIMITS.skin }} 抽、传奇 {{ PITY_LIMITS.legendary }} 抽独立保底，命中对应品质后归零；保底抽取优先于基础概率，同时触发时优先传奇。</li></ul>
          <button class="ui-btn primary" @click="closeModal">知道了</button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.collection-status { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:4px 0 10px; color:var(--ink-2); font-size:12px; flex:none; }
.collection-status small { display:block; margin-top:3px; color:var(--ink-3); font-size:11px; }
.gacha-page { height: 100%; min-height: 0; display: flex; flex-direction: column; box-sizing: border-box; }
.gacha-content { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 19px; padding: 0 20px 18px 16px; }
.head, .modal-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex: none; }
.head { flex-wrap: wrap; }
h2, h3, .gacha-content p, .gacha-dialog p { margin: 0; }
.page-tabs { display: flex; gap: 9px; flex: none; }
.tab-count { font: 700 10px var(--font-latin); opacity: .75; }
.notice { color: var(--bad); background: var(--bad-soft); border-radius: 8px; padding: 10px 14px; font-size: 12px; flex: none; }
.draw-content, .history-content { min-height: 0; overflow: auto; padding: 0 2px 6px; }
.pool { position: relative; isolation: isolate; min-height: 286px; overflow: hidden; border-radius: 15px; background: radial-gradient(ellipse at 74% 15%, #3d4150, #191b24 60%); color: #fff; display: grid; grid-template-columns: 1fr 1.1fr; }
.pool::before { content: ''; position: absolute; inset: 0; z-index: -1; background: repeating-linear-gradient(125deg, transparent 0 50px, #ffffff04 51px 52px); }
.pool::after { content: ''; position: absolute; height: 4px; bottom: 0; left: 0; width: 100%; background: linear-gradient(90deg, var(--c-500), #eacb8b, #949ba7); }
.pool-copy { z-index: 2; padding: 30px 0 24px 30px; }
.pool-kicker { display: flex; align-items: center; gap: 7px; color: #c9cbd3; font: 700 8px/1.8 var(--font-latin); letter-spacing: .8px; }
.pool-kicker i { display: block; width: 6px; height: 6px; background: var(--c-400); border-radius: 50%; }
.pool h2 { font-size: 33px; font-weight: 900; letter-spacing: 1px; margin: 14px 0 10px; }
.pool p { color: #b8bbc7; font-size: 12px; line-height: 1.9; }
.pool-tags { display: flex; gap: 7px; margin-top: 18px; font-size: 10px; color: #dddfe6; }
.pool-tags span { padding: 4px 8px; border-radius: 4px; background: #ffffff10; }
.pool-link { margin-top: 18px; display: flex; align-items: center; gap: 6px; color: #e9cf9a; padding: 0; background: none; border: 0; font: 700 11px var(--font); cursor: pointer; }
.pool-number { position: absolute; right: -12px; bottom: -16px; font: 900 200px/1 var(--font-latin); color: #ffffff03; z-index: -1; }
.card-fan { position: relative; height: 100%; min-height: 286px; }
.fan-card { position: absolute; top: 34px; left: calc(50% - 72px); width: 145px; aspect-ratio: 5/7; background: #11131b; box-shadow: 0 12px 30px #0009, 0 0 0 1px #ffffff25; border-radius: 6px; overflow: hidden; transform-origin: 50% 100%; }
.fan-card img { width: 100%; height: 100%; object-fit: contain; display: block; }
.fan-0 { transform: translateX(-65px) rotate(-13deg) scale(.91); z-index: 0; }
.fan-1 { transform: translateY(-4px) rotate(4deg); z-index: 2; box-shadow: 0 14px 30px #000b, 0 0 0 1px #ebcc8955; }
.fan-2 { transform: translateX(66px) rotate(18deg) scale(.91); z-index: 1; }
.fan-label { position: absolute; bottom: 13px; width: 100%; text-align: center; color: #a5a7b4; font: 400 7px var(--font-latin); letter-spacing: 2px; }
.draw-dock { display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap; padding: 23px 4px; }
.draw-dock { position: sticky; bottom: 0; z-index: 3; padding: 18px; border: 1px solid var(--c-100); border-radius: 12px; background: var(--surface); }
.pity-gauges { display: flex; gap: 15px; flex: 1; min-width: 185px; }
.pity-gauge { flex: 1; max-width: 150px; }
.pity-gauge > span { display: flex; gap: 8px; justify-content: space-between; font-size: 10px; }
.pity-gauge b { font: 700 8px var(--font-latin); }
.pity-gauge [role=progressbar] { height: 4px; background: var(--c-100); border-radius: 3px; margin: 8px 0 5px; overflow: hidden; }
.pity-gauge i { display: block; height: 100%; background: var(--c-500); }
.pity-gauge small, .pity-done { color: var(--ink-3); font-size: 9px; }
.balance > span, .balance > small { display: block; color: var(--ink-3); font-size: 11px; }
.balance > b { display: flex; gap: 8px; align-items: center; font: 700 25px var(--font-latin); margin: 7px 0; }
.balance > b .icon { color: var(--gold); }
.balance > small { font-size: 10px; }
.draw-actions { display: flex; gap: 12px; }
.draw-button { flex-direction: column; width: 152px; height: 68px; gap: 6px; padding: 0 14px; }
.draw-button > span { display: flex; align-items: center; gap: 7px; font-size: 14px; }
.draw-button > small { display: flex; gap: 5px; align-items: center; font: 700 12px var(--font-latin); }
.draw-button i { font: 800 9px var(--font); background: #ffffff30; padding: 2px 4px; border-radius: 3px; }
.draw-button s { font-size: 9px; opacity: .6; margin-left: 3px; }
.low-balance { width: 100%; color: var(--ink-3); font-size: 11px; display: flex; align-items: center; gap: 10px; }
.low-balance button { background: none; border: 0; color: var(--c-700); font: 700 11px var(--font); padding: 0; cursor: pointer; }
.collection-strip { background: var(--c-50); border-radius: 12px; padding: 17px 19px; display: flex; align-items: center; gap: 24px; }
.collection-strip > div:first-child { flex: 1; }
.collection-strip .ui-eyebrow { font-size: 8px; }
.collection-strip strong { display: flex; align-items: baseline; justify-content: space-between; font-size: 12px; margin: 7px 0 9px; }
.collection-strip strong b { font: 700 14px var(--font-latin); }
.collection-strip strong small { font-size: 10px; font-weight: 400; color: var(--ink-3); }
.progress { height: 4px; background: var(--c-100); border-radius: 4px; overflow: hidden; }
.progress i { display: block; height: 100%; background: var(--c-500); border-radius: 4px; transition: width .3s; }
.draw-total { display: grid; gap: 7px; text-align: center; padding-left: 8px; }
.draw-total b { font: 700 20px var(--font-latin); }
.draw-total span { font-size: 10px; color: var(--ink-3); }
.collection-content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.filters { display: flex; gap: 9px; flex: none; }
.search { flex: 1; position: relative; min-width: 130px; }
.search > .icon { position: absolute; left: 12px; top: 11px; color: var(--ink-3); }
.search input { width: 100%; padding-left: 35px; box-sizing: border-box; }
.filters select { width: 125px; font-size: 11px; }
.filters .series-filter { width: 170px; }
.collection-heading { display: flex; justify-content: space-between; gap: 10px; padding: 16px 2px 12px; font-size: 11px; color: var(--ink-2); }
.collection-heading small { font-size: 10px; color: var(--ink-3); }
.album { overflow: auto; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 23px 16px; padding: 2px 4px 18px; align-content: start; }
.album-card { display: flex; flex-direction: column; min-width: 0; text-align: left; background: none; border: 0; color: var(--ink); padding: 0; cursor: pointer; font: inherit; }
.album-card.landscape { grid-column: span 2; }
.album-card.landscape-start { grid-column: 1 / span 2; }
.album-art { position: relative; display: block; width: 100%; aspect-ratio: 5/7; border-radius: 7px; overflow: hidden; background: #191b24; box-shadow: 0 3px 12px #0002; transition: transform .2s; }
.album-card.landscape .album-art { aspect-ratio: 7/5; }
.album-card:hover .album-art { transform: translateY(-4px) rotate(-1deg); }
.album-art img { display: block; width: 100%; height: 100%; object-fit: contain; }
.locked, .quantity { position: absolute; bottom: 7px; right: 7px; display: flex; gap: 4px; align-items: center; background: #151722dc; color: #fff; border-radius: 4px; padding: 4px 6px; font-size: 9px; }
.quantity { font: 700 11px var(--font-latin); }
.rarity-label { display: block; color: var(--rarity, var(--ink-3)); font-size: 10px; font-weight: 800; }
.album-card > .rarity-label { margin-top: 10px; }
.album-card > b { margin-top: 4px; font: 700 10px/1.5 var(--font-latin); }
.album-card > small { margin-top: 3px; color: var(--ink-3); font-size: 10px; line-height: 1.5; }
.album-card > .album-meta { font-size: 9px; opacity: .8; }
.empty { grid-column: 1 / -1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 15px; min-height: 235px; color: var(--ink-3); font-size: 12px; text-align: center; }
.empty > b { color: var(--ink-2); font-size: 15px; }
.history-note { margin: 1px 0 17px; color: var(--ink-3); font-size: 11px; }
.history-row { display: flex; align-items: center; gap: 15px; width: 100%; background: var(--c-50); border: 0; border-radius: 10px; padding: 14px; margin: 0 0 10px; color: var(--ink); text-align: left; cursor: pointer; font: inherit; }
.history-row:hover { background: var(--c-100); }
.history-icon { padding: 12px; background: var(--surface); border-radius: 10px; color: var(--c-700); }
.history-row b { display: block; font-size: 12px; }
.history-row small { display: block; color: var(--ink-3); font-size: 10px; margin-top: 7px; }
.history-row .recycle-summary, .reveal-caption .recycle-label { color: var(--c-700); font-weight: 700; }
.mini-cards { flex: 1; display: flex; justify-content: flex-end; gap: 4px; padding-right: 12px; }
.mini-cards img { width: 32px; height: 44px; object-fit: contain; border-radius: 2px; background: #191b24; }
.history-cost { font: 700 13px var(--font-latin); text-align: right; }
.history-cost small { font: 400 8px var(--font-latin); }
.gacha-dialog { color: var(--ink); background: var(--surface); border: 0; border-radius: 16px; padding: 0; max-width: calc(100vw - 40px); max-height: calc(100vh - 50px); width: 880px; box-shadow: 0 24px 100px #0006; }
.gacha-dialog::backdrop { background: #080b16bd; backdrop-filter: blur(6px); }
.modal-shell { display: flex; flex-direction: column; max-height: calc(100vh - 50px); }
.modal-head { padding: 24px 26px 16px; }
.modal-head h2 { font-size: 21px; margin-top: 6px; }
.modal-close { width: 34px; height: 34px; padding: 0; flex: none; }
.scene-tools { display: flex; gap: 12px; align-items: center; }
.reveal-hint { font-size: 11px; color: var(--ink-3); padding: 0 26px 19px; }
.reveal-grid { overflow: auto; min-height: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 184px)); gap: 20px 16px; padding: 24px 32px; justify-content: center; }
.reveal-grid.single { display: flex; justify-content: center; }
.reveal-grid.single .reveal-card { width: 184px; }
.reveal-card { background: none; color: var(--ink); border: 0; padding: 0; font: inherit; min-width: 0; cursor: pointer; text-align: center; }
.flip-space { display: block; position: relative; width: 100%; aspect-ratio: .7; perspective: 900px; }
.flip-inner { display: block; width: 100%; height: 100%; position: relative; transform-style: preserve-3d; transform: rotateY(180deg); }
.flipped .flip-inner { transform: rotateY(0deg); animation: card-turn var(--flip-ms, 640ms) both; }
.reveal-card:disabled { opacity: 1; cursor: default; }
.reveal-card:focus-visible { outline: 2px solid var(--c-500); outline-offset: 6px; border-radius: 8px; }
.reveal-card.settled .flip-space { filter: drop-shadow(0 3px 8px color-mix(in srgb, var(--rarity) 24%, transparent)); }
.card-back, .card-front { display: flex; position: absolute; inset: 0; border-radius: 7px; backface-visibility: hidden; overflow: hidden; }
.card-back { transform: rotateY(180deg); background: repeating-linear-gradient(135deg, #ffffff04 0 1px, transparent 1px 9px), linear-gradient(145deg, #343948, #141721); color: #e8d5ad; box-shadow: inset 0 0 0 1px #f2d6a557, inset 0 0 0 6px #141721, inset 0 0 0 7px #f2d6a52b; flex-direction: column; align-items: center; justify-content: space-around; padding: 18px 8px; box-sizing: border-box; }
.back-mark { font: 900 26px var(--font-latin); }
.back-mark > span { display: block; font: 400 6px/1.7 var(--font-latin); letter-spacing: 1px; margin-top: 7px; }
.card-back > small { font-size: 9px; color: #b4b6c0; }
.card-front { background: #191b24; box-shadow: 0 2px 12px color-mix(in srgb, var(--rarity) 25%, transparent); }
.settled .card-front::after { content: ''; position: absolute; inset: -30%; background: linear-gradient(115deg, transparent 35%, #fff5 49%, transparent 62%); animation: card-foil 900ms 300ms both; pointer-events: none; }
.duplicate-stamp { position: absolute; bottom: 12px; right: 8px; border: 1px solid #ffffff70; padding: 4px 6px; border-radius: 3px; background: #151722d9; color: #fff; font: 700 9px var(--font); transform: rotate(-8deg); animation: duplicate-mark 220ms both; }
.reveal-ring { position: absolute; pointer-events: none; inset: -5px; border: 1px solid var(--rarity); border-radius: 9px; animation: card-ring 620ms both; }
.card-front img { width: 100%; height: 100%; object-fit: contain; }
.new-tag { position: absolute; top: 5px; left: 5px; border-radius: 3px; background: #f6d8a1; color: #402e13; font: 700 8px var(--font-latin); padding: 4px 5px; }
.reveal-caption { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; min-height: 42px; visibility: hidden; }
.reveal-caption.visible { visibility: visible; }
.reveal-caption > b { font: 700 9px/1.5 var(--font-latin); }
.reveal-caption > small { font-size: 9px; color: var(--ink-3); line-height: 1.5; }
.modal-foot { display: flex; align-items: center; justify-content: space-between; padding: 17px 26px 23px; gap: 12px; flex: none; }
.modal-foot > span { font-size: 11px; color: var(--ink-3); }
.modal-detail { width: 710px; }
.detail-body { min-height: 0; overflow: auto; display: grid; grid-template-columns: 1fr 1fr; gap: 26px; padding: 6px 26px 26px; }
.detail-image { position: relative; display: block; width: 100%; min-width: 0; aspect-ratio: 5/7; border-radius: 8px; background: #191b24; overflow: hidden; align-self: start; }
.detail-body.landscape .detail-image { aspect-ratio: 7/5; }
.detail-image img { display: block; width: 100%; height: 100%; object-fit: contain; }
.detail-info { padding: 10px 0; }
.detail-info h3 { margin: 10px 0; font-size: 20px; line-height: 1.4; }
.detail-info > p { color: var(--ink-3); font-size: 11px; line-height: 1.8; }
dl { margin: 20px 0; }
dl > div { display: flex; justify-content: space-between; gap: 16px; font-size: 11px; padding: 9px 0; border-bottom: 1px solid var(--c-100); }
dt { color: var(--ink-3); flex: none; }
dd { margin: 0; text-align: right; }
.source-link { display: block; width: fit-content; color: var(--c-700); font-size: 11px; margin-top: 21px; }
.modal-rules { width: 640px; }
.rules-body { min-height: 0; overflow: auto; padding: 3px 26px 26px; font-size: 12px; line-height: 1.9; }
.rules-body table { width: 100%; border-collapse: collapse; margin: 18px 0 9px; font-size: 12px; }
.rules-body th { color: var(--ink-3); font-weight: 500; font-size: 10px; text-align: left; background: var(--c-50); }
.rules-body td, .rules-body th { padding: 11px 14px; border-bottom: 1px solid var(--c-100); }
.rules-body td:last-child { font: 700 12px var(--font-latin); }
.rarity-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 8px; }
.rules-body ul { padding-left: 18px; margin: 19px 0; }
.rules-body li { margin-bottom: 8px; }
.rules-body h3 { font-size: 14px; margin-bottom: 7px; }
.rules-body > .ui-btn { margin-top: 22px; }
.image-fallback { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 10px; color: #a3a7b4; font-size: 10px; }
.modal-results { position: fixed; inset: 0; margin: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; border-radius: 0; overflow: hidden; background: radial-gradient(ellipse at 50% 35%, var(--c-50), var(--surface) 70%); }
.modal-results .modal-shell { height: 100%; max-height: none; }
.modal-results .modal-head { padding: 25px 36px 12px; }
.modal-results .reveal-hint { text-align: center; padding: 6px 20px 0; min-height: 18px; }
.modal-results .reveal-grid { flex: 1; align-content: center; grid-template-columns: repeat(5, minmax(0, min(184px, calc((100vh - 300px) * .28)))); }
.modal-results .modal-foot { width: min(100%, 1016px); box-sizing: border-box; margin: auto; padding: 16px 32px 24px; }
.modal-results .modal-head { position: relative; z-index: 20; }
.modal-results[data-phase=pack] .modal-head, .modal-results[data-phase=tear] .modal-head, .modal-results[data-phase=burst] .modal-head { color: #fff; }
.modal-results[data-phase=pack] .modal-head .ui-btn, .modal-results[data-phase=tear] .modal-head .ui-btn, .modal-results[data-phase=burst] .modal-head .ui-btn { color: #fff; background: #ffffff15; }
[data-phase=pack] .reveal-grid, [data-phase=tear] .reveal-grid, [data-phase=burst] .reveal-grid { visibility: hidden; }
[data-phase=pack] .modal-foot, [data-phase=tear] .modal-foot, [data-phase=burst] .modal-foot { visibility: hidden; }
[data-phase=deal] .reveal-card { animation: card-deal 520ms calc(var(--index) * 45ms) both; }
[data-phase=closing] .reveal-card { animation: card-leave 460ms calc(var(--index) * 18ms) both; }
.reveal-spotlight { position: absolute; inset: 0; z-index: 8; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 16px; background: #080b16d9; backdrop-filter: blur(10px); }
.spotlight-face { width: min(52vh, 80vw); aspect-ratio: 5/7; border-radius: 10px; box-shadow: 0 20px 80px #0008; overflow: hidden; animation: spotlight-in 300ms both; }
.spotlight-face.landscape { width: min(100vh, 80vw); aspect-ratio: 7/5; }
.reveal-spotlight button { position: absolute; right: 32px; top: 25px; background: transparent; border: 0; color: #fff; cursor: pointer; }
.reveal-spotlight small { color: #ddd; font-size: 11px; }
@keyframes card-deal { 0% { opacity: 0; transform: translate(var(--deal-x, 0px), var(--deal-y, 0px)) rotate(var(--deal-rotate, 0deg)) scale(.34); } 30% { opacity: 1; } 82% { transform: translateY(-7px) scale(1.025); } 100% { opacity: 1; transform: none; } }
@keyframes card-leave { to { opacity: 0; transform: translateY(90px) rotate(5deg) scale(.92); } }
@keyframes card-turn { 0% { transform: translateZ(0) rotateY(180deg) scale(1); animation-timing-function: cubic-bezier(.45,0,.9,.55); } 40% { transform: translateZ(60px) rotateY(90deg) scale(1.12); animation-timing-function: cubic-bezier(.15,.6,.35,1); } 72% { transform: translateZ(12px) rotateY(-14deg) scale(1.04); animation-timing-function: cubic-bezier(.45,0,.55,1); } 88% { transform: translateZ(0) rotateY(5deg) scale(1); } 100% { transform: translateZ(0) rotateY(0) scale(1); } }
@keyframes card-foil { from { transform: translateX(-110%); } to { transform: translateX(110%); } }
@keyframes card-ring { from { opacity: .7; transform: scale(1); } to { opacity: 0; transform: scale(1.14); } }
@keyframes duplicate-mark { from { opacity: 0; transform: scale(1.3) rotate(-8deg); } to { opacity: 1; transform: scale(1) rotate(-8deg); } }
@keyframes spotlight-in { from { opacity: 0; transform: scale(.86) translateY(20px); } to { opacity: 1; transform: none; } }
@container panel (min-width: 1400px) { .pool { min-height: 350px; } .pool-copy { padding: 45px; } .pool h2 { font-size: 42px; } .fan-card { width: 185px; left: calc(50% - 92px); top: 38px; } .fan-0 { transform: translateX(-83px) rotate(-13deg) scale(.91); } .fan-2 { transform: translateX(83px) rotate(18deg) scale(.91); } .album { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
@container panel (max-width: 1000px) { .gacha-content { gap: 16px; } .pool-copy { padding-left: 23px; } .pool h2 { font-size: 28px; } .pool-kicker { font-size: 7px; } .draw-button { width: 130px; } .album { gap: 20px 12px; } }
@container panel (max-width: 780px) { .pool { grid-template-columns: 1fr; } .card-fan { display: none; } .pool { min-height: 250px; } .pool-copy { padding: 24px; } .draw-dock { gap: 20px; } .draw-actions { flex: 1; } .draw-button { flex: 1; width: auto; } .balance { width: 100%; } .collection-strip { gap: 15px; padding: 16px 12px; } .draw-total { display: none; } .album { grid-template-columns: repeat(3, minmax(0, 1fr)); } .filters { flex-wrap: wrap; } .search { flex-basis: 100%; } .page-tabs { gap: 5px; } .page-tabs .ui-tab { padding: 0 9px; font-size: 11px; } .tab-count { display: none; } }
@media (max-width: 680px) { .reveal-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 17px 10px; padding: 5px 16px 16px; } .modal-head { padding: 20px 16px 16px; } .modal-head h2 { font-size: 18px; } .reveal-hint { padding-left: 16px; padding-right: 16px; } .detail-body { grid-template-columns: 1fr; padding: 5px 20px 25px; } .detail-image { width: 210px; justify-self: center; } .modal-foot { padding: 15px 16px 20px; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }
</style>
