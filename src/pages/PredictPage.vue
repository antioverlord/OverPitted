<script setup lang="ts">
import { ref } from 'vue';
import OfficialPredictPage from './OfficialPredictPage.vue';
const mode = ref<'hunao' | 'official'>('hunao');
</script>
<template>
  <div class="predict-container"><div class="modes" role="tablist" aria-label="预测类型"><button class="ui-btn small" role="tab" :aria-selected="mode === 'hunao'" :class="{ primary: mode === 'hunao' }" @click="mode = 'hunao'">胡闹预测</button><button class="ui-btn small" role="tab" :aria-selected="mode === 'official'" :class="{ primary: mode === 'official' }" @click="mode = 'official'">官方预测</button></div><div class="content"><OfficialPredictPage :key="mode" :mode="mode" /></div></div>
</template>
<style scoped>
.predict-container { height:100%; display:flex; flex-direction:column; } .modes { display:flex; gap:8px; align-items:center; padding:10px 20px 0; flex-wrap:wrap; } .modes small { color:var(--ink-3); font-size:12px; } .content { flex:1; min-height:0; }
</style>
