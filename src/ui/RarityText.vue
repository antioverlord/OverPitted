<script setup lang="ts">
import { computed } from 'vue';
import { RARITIES } from '../data/gacha';

const props = defineProps<{ rarity: string }>();
const tier = computed(() => props.rarity === 'all'
  ? { id: 'all', label: '全部稀有度', color: 'var(--ink-2)' }
  : RARITIES.find(item => item.id === props.rarity) ?? RARITIES[0]!);
</script>

<template>
  <span class="rarity-text" :data-rarity="tier.id" :style="{ '--rarity-color': tier.color }">{{ tier.label }}</span>
</template>

<style scoped>
.rarity-text { display: inline-block; color: var(--rarity-color); font-weight: 800; white-space: nowrap; }
.rarity-text[data-rarity="all"] { font-weight: 600; }
.rarity-text[data-rarity="uncommon"] {
  color: #788694;
  background-image: linear-gradient(115deg, #566573 0%, #9aabba 25%, #e8eff5 39%, #788a9b 50%, #52616e 70%, #b6c4d0 88%, #647585 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 0 3px #cbd9eae6) drop-shadow(0 0 1px #8e9ba780);
}
.rarity-text[data-rarity="legendary"] {
  color: #9953ba;
  background-image: linear-gradient(90deg, #c23e5c 0%, #b86a21 8.33%, #688523 16.67%, #168477 25%, #397bc3 33.33%, #8950bc 41.67%, #c23e5c 50%, #b86a21 58.33%, #688523 66.67%, #168477 75%, #397bc3 83.33%, #8950bc 91.67%, #c23e5c 100%);
  background-size: 200% 100%;
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: rarity-rainbow 4s linear infinite;
}
@keyframes rarity-rainbow { from { background-position: 0% 50%; } to { background-position: 100% 50%; } }
@media (prefers-reduced-motion: reduce) { .rarity-text { animation: none !important; } }
@media (forced-colors: active) { .rarity-text[data-rarity] { background: none; -webkit-text-fill-color: currentColor; filter: none; animation: none; } }
</style>
