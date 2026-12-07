<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue';
import { hallOfFame, type HallChampion, type ChampionPhoto } from '../data/hall-of-fame';
import Icon from '../ui/Icon.vue';

const search = ref('');
const sort = ref('first');
const selected = ref<HallChampion>();
const zoomed = ref<ChampionPhoto>();
const detailDialog = ref<HTMLDialogElement>();
const photoDialog = ref<HTMLDialogElement>();
const failedImages = ref(new Set<string>());
const headingId = useId();
const photoHeadingId = useId();
const searchId = useId();
const sortId = useId();
const years = (champion: HallChampion) => champion.titleYears.join(' · ');
const shown = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  const result = hallOfFame.champions.filter(champion =>
    `${champion.name} ${champion.nameZh} ${champion.titleYears.join(' ')}`.toLocaleLowerCase().includes(query));
  return result.sort((a, b) => sort.value === 'titles'
    ? b.titleYears.length - a.titleYears.length || a.titleYears[0]! - b.titleYears[0]!
    : sort.value === 'latest'
      ? b.titleYears.at(-1)! - a.titleYears.at(-1)!
      : a.titleYears[0]! - b.titleYears[0]!);
});
const lastYear = Math.max(...hallOfFame.champions.flatMap(champion => champion.titleYears));

async function openChampion(champion: HallChampion) {
  selected.value = champion;
  await nextTick();
  if (!detailDialog.value?.open) detailDialog.value?.showModal();
}
async function openPhoto(photo: ChampionPhoto) {
  zoomed.value = photo;
  await nextTick();
  if (!photoDialog.value?.open) photoDialog.value?.showModal();
}
function backdrop(event: MouseEvent, dialog?: HTMLDialogElement) {
  if (!dialog || event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
}
</script>

<template>
  <section class="hall" aria-label="F1 名人堂">
    <div class="hall-intro">
      <div><h2>世界冠军名人堂</h2><p>1950–{{ lastYear }} · {{ hallOfFame.champions.length }} 位冠军，见证每一个传奇时代。</p></div>
    </div>
    <div class="hall-tools">
      <div class="hall-search"><label :for="searchId">查找冠军</label><input :id="searchId" v-model="search" type="search" placeholder="车手姓名或夺冠年份" /></div>
      <div class="hall-sort"><label :for="sortId">排序</label><select :id="sortId" v-model="sort"><option value="first">首次夺冠顺序</option><option value="latest">最近夺冠优先</option><option value="titles">冠军数量优先</option></select></div>
    </div>
    <div class="hall-scroll ui-scroll">
      <div v-if="shown.length" class="hall-grid">
        <button v-for="champion in shown" :key="champion.slug" type="button" class="champion-card" :data-champion="champion.slug" @click="openChampion(champion)">
          <span class="champion-cover">
            <img v-if="champion.images[0] && !failedImages.has(champion.images[0].path)" :src="champion.images[0].path" :alt="`${champion.name} · 名人堂照片`" loading="lazy" @error="failedImages.add(champion.images[0].path)" />
            <span v-else class="image-missing">{{ champion.name }}</span>
            <span class="champion-count">{{ champion.titleYears.length }} 次世界冠军</span>
          </span>
          <span class="champion-meta"><b>{{ champion.name }}</b><span>{{ champion.nameZh }}</span><small>{{ years(champion) }}</small></span>
        </button>
      </div>
      <p v-else class="hall-empty" role="status">没有找到匹配的冠军，试试其他姓名或年份。</p>
      <p class="hall-credit">资料整理自 F1 官方名人堂 · {{ hallOfFame.imageCredit }}</p>
    </div>

    <Teleport to="body">
      <dialog ref="detailDialog" class="champion-dialog" :aria-labelledby="headingId" @click="backdrop($event, detailDialog)">
        <template v-if="selected">
          <header class="dialog-header"><div><span class="ui-page-eyebrow">HALL OF FAME · WORLD CHAMPION</span><h2 :id="headingId">{{ selected.name }}</h2><p>{{ selected.nameZh }}</p></div><button type="button" class="ui-btn ghost small" aria-label="关闭名人堂详情" autofocus @click="detailDialog?.close()"><Icon name="close" :size="20" /></button></header>
          <div class="champion-details">
            <div class="title-record"><strong>{{ selected.titleYears.length }}<small>次世界冠军</small></strong><div><span>夺冠年份</span><p>{{ years(selected) }}</p></div></div>
            <div class="champion-biography">
              <p v-for="(paragraph, index) in selected.biography || [selected.summary]" :key="index">{{ paragraph }}</p>
            </div>
            <div class="champion-gallery">
              <button v-for="(photo, index) in selected.images" :key="photo.path" type="button" :class="{ hero: index === 0 }" :aria-label="`放大查看 ${selected.name} 照片 ${index + 1}`" @click="openPhoto(photo)">
                <img v-if="!failedImages.has(photo.path)" :src="photo.path" :alt="`${selected.name} · 照片 ${index + 1}`" loading="lazy" @error="failedImages.add(photo.path)" /><span v-else class="image-missing">图片暂时无法加载</span><span class="zoom-hint">点击放大 ↗</span>
              </button>
            </div>
            <div class="champion-source"><p>{{ hallOfFame.imageCredit }}</p></div>
          </div>
        </template>
      </dialog>
      <dialog ref="photoDialog" class="champion-photo-dialog" :aria-labelledby="photoHeadingId" @click="backdrop($event, photoDialog)">
        <template v-if="zoomed && selected"><header class="dialog-header"><h2 :id="photoHeadingId">{{ selected.name }}</h2><button type="button" class="ui-btn ghost small" aria-label="关闭名人堂图片" autofocus @click="photoDialog?.close()"><Icon name="close" :size="20" /></button></header><div class="full-photo"><img v-if="!failedImages.has(zoomed.path)" :src="zoomed.path" :alt="`${selected.name} · F1 官方名人堂照片`" @error="failedImages.add(zoomed.path)" /><p v-else>图片暂时无法加载。</p></div><p v-if="zoomed.credit" class="photo-caption">摄影署名：{{ zoomed.credit }}</p><p class="photo-caption">{{ hallOfFame.imageCredit }}</p></template>
      </dialog>
    </Teleport>
  </section>
</template>

<style scoped>
.hall { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.hall-intro { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 20px 12px; }
.hall-intro h2 { margin: 0 0 5px; font-size: 20px; }.hall-intro p { margin: 0; font-size: 12px; color: var(--ink-3); }
.champion-biography p { margin: 0 0 12px; }.champion-biography p:last-child { margin-bottom: 0; }
.hall-tools { display: flex; align-items: center; gap: 18px; padding: 0 20px 14px; }.hall-tools label { font-size: 12px; font-weight: 800; color: var(--ink-2); }.hall-search, .hall-sort { display: flex; align-items: center; gap: 8px; }.hall-search { flex: 1; }.hall-search input { width: min(100%, 320px); min-width: 0; }.hall-tools input, .hall-tools select { padding: 8px 10px; color: var(--ink); font: inherit; font-size: 12px; background: var(--surface); border: 1px solid var(--c-200); border-radius: 8px; }.hall-tools label { flex: none; }
.hall-scroll { min-height: 0; flex: 1; overflow: auto; padding: 2px 20px 18px; }.hall-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(225px, 1fr)); gap: 16px; }
.champion-card { padding: 0; min-width: 0; overflow: hidden; border: 1px solid var(--c-100); border-bottom: 3px solid #b99345; border-radius: 12px; background: var(--surface); color: var(--ink); cursor: pointer; text-align: left; font: inherit; box-shadow: var(--shadow-paper); transition: transform 150ms ease, border-color 150ms ease; }.champion-card:hover { transform: translateY(-2px); border-color: #b99345; }.champion-card:focus-visible { outline: 3px solid var(--c-500); outline-offset: 3px; }
.champion-cover { display: block; position: relative; aspect-ratio: 16 / 9; background: var(--c-100); overflow: hidden; }.champion-cover img { display: block; width: 100%; height: 100%; object-fit: cover; }.champion-count { position: absolute; left: 10px; bottom: 10px; padding: 4px 8px; border-radius: 5px; background: #171512e8; color: #f7d58a; font-size: 11px; font-weight: 800; }.champion-meta { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px 14px; }.champion-meta b { font-size: 15px; overflow-wrap: anywhere; }.champion-meta > span { color: var(--ink-2); font-size: 12px; }.champion-meta small { margin-top: 5px; color: var(--ink-3); font-size: 11px; line-height: 1.7; }.hall-credit { margin: 20px 0 0; font-size: 11px; color: var(--ink-3); line-height: 1.8; }.hall-empty { padding: 36px 0; text-align: center; color: var(--ink-3); }.image-missing { display: grid; width: 100%; height: 100%; min-height: 110px; place-items: center; color: var(--ink-3); font-size: 13px; }
.champion-dialog, .champion-photo-dialog { margin: auto; padding: 0; width: min(760px, calc(100vw - 32px)); max-height: calc(100vh - 32px); border: 1px solid var(--c-200); border-radius: 16px; color: var(--ink); background: var(--surface); box-shadow: 0 24px 100px #0007; overflow: auto; }.champion-dialog::backdrop, .champion-photo-dialog::backdrop { background: #080b16b8; backdrop-filter: blur(5px); }.dialog-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 20px 24px 14px; }.dialog-header h2 { margin: 5px 0 0; font-size: 24px; line-height: 1.3; overflow-wrap: anywhere; }.dialog-header p { margin: 6px 0 0; font-size: 13px; color: var(--ink-3); }.dialog-header button { flex: none; }.champion-details { padding: 0 24px 24px; }.title-record { display: flex; align-items: center; gap: 24px; padding: 16px; border-radius: 10px; background: var(--c-50); }.title-record strong { display: flex; align-items: center; gap: 9px; font-size: 36px; color: var(--c-700); }.title-record small, .title-record div > span { font-size: 12px; font-weight: 400; color: var(--ink-3); }.title-record small { width: 36px; line-height: 1.5; }.title-record p { margin: 5px 0 0; font-size: 13px; font-weight: 800; line-height: 1.7; }.champion-biography { margin: 18px 0; font-size: 14px; line-height: 1.9; color: var(--ink-2); }.champion-gallery { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }.champion-gallery button { position: relative; padding: 0; aspect-ratio: 16 / 9; border: 0; border-radius: 8px; overflow: hidden; cursor: zoom-in; background: var(--c-100); }.champion-gallery .hero { grid-column: 1 / -1; }.champion-gallery img { display: block; width: 100%; height: 100%; object-fit: cover; }.zoom-hint { position: absolute; bottom: 8px; right: 8px; background: #000a; padding: 4px 6px; border-radius: 4px; font: inherit; font-size: 10px; color: white; }.champion-source { margin-top: 20px; }.champion-source p, .photo-caption { font-size: 11px; line-height: 1.7; color: var(--ink-3); }.champion-source p { margin: 12px 0 0; }.champion-photo-dialog { width: min(1100px, calc(100vw - 32px)); }.champion-photo-dialog .dialog-header h2 { font-size: 20px; }.full-photo { display: grid; place-items: center; min-height: 180px; background: #151515; }.full-photo img { display: block; max-width: 100%; max-height: calc(100vh - 200px); object-fit: contain; }.photo-caption { margin: 12px 24px; }
@media (max-width: 650px) { .hall-intro { flex-wrap: wrap; padding: 14px; }.hall-tools { flex-wrap: wrap; gap: 10px; padding: 0 14px 14px; }.hall-search { flex-basis: 100%; }.hall-search input { flex: 1; width: auto; }.hall-scroll { padding: 2px 14px 16px; }.hall-grid { grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }.dialog-header { padding: 16px; }.dialog-header h2 { font-size: 20px; }.champion-details { padding: 0 16px 16px; }.title-record { gap: 14px; padding: 12px; }.champion-biography { font-size: 13px; }.champion-gallery { gap: 8px; } }
@media (prefers-reduced-motion: reduce) { .champion-card { transition: none; }.champion-card:hover { transform: none; } }
</style>
