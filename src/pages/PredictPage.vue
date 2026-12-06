<script setup lang="ts">
import { ref } from 'vue';
import OfficialPredictPage from './OfficialPredictPage.vue';
const mode = ref<'hunao' | 'official'>('hunao');
</script>
<template>
  <div class="predict-container">
    <div class="content">
      <OfficialPredictPage :key="mode" :mode="mode">
        <template #modes>
          <div class="modes" role="tablist" aria-label="预测类型">
            <button type="button" class="ui-btn small" role="tab" :aria-selected="mode === 'hunao'" :class="{ primary: mode === 'hunao' }" @click="mode = 'hunao'">胡闹预测</button>
            <button type="button" class="ui-btn small" role="tab" :aria-selected="mode === 'official'" :class="{ primary: mode === 'official' }" @click="mode = 'official'">官方预测</button>
          </div>
        </template>
      </OfficialPredictPage>
    </div>
  </div>
</template>
<style scoped>
.predict-container { height:100%; display:flex; flex-direction:column; }
.modes { display:flex; gap:8px; align-items:center; padding:0 20px 12px 16px; flex:none; flex-wrap:wrap; }
.content { flex:1; min-height:0; }
</style>
