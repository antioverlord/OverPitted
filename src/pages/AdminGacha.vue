<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '../stores/multiplayer';
import { defaultGachaConfig, parseGachaConfig, RARITIES, type GachaConfig } from '../data/gacha';
import { refreshGacha } from '../stores/gacha';

const props = defineProps<{ adminKey: string }>();
const emit = defineEmits<{ unauthorized: []; busy: [value: boolean] }>();
const draft = ref<GachaConfig>(defaultGachaConfig()), loaded = ref(false), busy = ref(false);
const error = ref(''), message = ref('');
let alive = true;
const total = computed(() => RARITIES.reduce((sum, tier) => sum + Number(draft.value.rates[tier.id] || 0), 0));
const valid = computed(() => { try { parseGachaConfig(draft.value); return true; } catch { return false; } });
function report(reason: unknown) {
  error.value = reason instanceof Error ? reason.message : '操作失败';
  if ((reason as { status?: number })?.status === 401) emit('unauthorized');
}
async function reload() {
  if (busy.value) return;
  busy.value = true; emit('busy', true); error.value = ''; message.value = '';
  try {
    const result = parseGachaConfig(await api('/admin/gacha/config', 'GET', undefined, props.adminKey));
    if (alive) { draft.value = result; loaded.value = true; }
  } catch (reason) { if (alive) report(reason); }
  finally { if (alive) busy.value = false; emit('busy', false); }
}
function reset() {
  const revision = draft.value.revision;
  draft.value = { ...defaultGachaConfig(), revision };
  message.value = '已填入默认值，点击保存后生效。';
}
async function save() {
  if (busy.value || !loaded.value || !valid.value) return;
  busy.value = true; emit('busy', true); error.value = ''; message.value = '';
  try {
    const result = parseGachaConfig(await api('/admin/gacha/config', 'PUT', parseGachaConfig(draft.value), props.adminKey));
    if (!alive) return;
    draft.value = result; message.value = '抽卡配置已保存，下一次抽取生效。玩家累计保底进度已保留。';
    await refreshGacha().catch(() => {});
  } catch (reason) { if (alive) report(reason); }
  finally { if (alive) busy.value = false; emit('busy', false); }
}
onMounted(reload);
onBeforeUnmount(() => { alive = false; emit('busy', false); });
</script>

<template>
  <section class="gacha-settings" aria-label="抽卡概率与保底设置">
    <div class="settings-head"><div><h2>抽卡概率与保底</h2><p>配置应用于在线卡池。每种品质内的卡片等概率抽取。</p></div><button class="ui-btn small" :disabled="busy" @click="reload">刷新配置</button></div>
    <form @submit.prevent="save">
      <fieldset :disabled="busy || !loaded">
        <legend>品质概率</legend>
        <div class="rates-grid"><label v-for="tier in RARITIES" :key="tier.id"><span><i :style="{ background: tier.color }"></i>{{ tier.label }}</span><div class="input-unit"><input v-model.number="draft.rates[tier.id]" class="ui-input" type="number" min="0" max="100" step="0.01" required /><b>%</b></div></label></div>
        <p class="total" :class="{ invalid: Math.abs(total - 100) > .000001 }">概率合计 <b>{{ total.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) }}%</b><span>需恰好为 100%，支持两位小数。</span></p>
      </fieldset>
      <fieldset :disabled="busy || !loaded">
        <legend>独立保底</legend>
        <div class="pity-grid"><label>珍藏保底（抽）<input v-model.number="draft.pity.skin" class="ui-input" type="number" min="0" max="100000" step="1" required /></label><label>传奇保底（抽）<input v-model.number="draft.pity.legendary" class="ui-input" type="number" min="0" max="100000" step="1" required /></label></div>
        <p class="note">填 0 可关闭该品质保底。达到保底时必得对应品质；两种同时达到时优先传奇，珍藏进度继续保留。命中对应品质后，该品质计数归零。</p>
        <p class="note">修改或暂时关闭保底会保留玩家已有计数。下调阈值后，已达条件的玩家下一抽触发保底；上调阈值后按新阈值计算。</p>
      </fieldset>
      <p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="message" class="message" role="status">{{ message }}</p>
      <footer><small v-if="loaded">当前配置版本 {{ draft.revision }}</small><button type="button" class="ui-btn" :disabled="busy || !loaded" @click="reset">填入默认值</button><button class="ui-btn primary" :disabled="busy || !loaded || !valid">{{ busy ? '处理中…' : '保存配置' }}</button></footer>
    </form>
  </section>
</template>

<style scoped>
.gacha-settings { max-width: 820px; padding: 20px 0; }.settings-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }.settings-head h2 { margin: 0; font-size: 18px; }.settings-head p,.note { color: var(--ink-3); font-size: 12px; line-height: 1.8; }.settings-head p { margin: 8px 0; }fieldset { margin: 20px 0; padding: 18px; border: 1px solid var(--c-100); border-radius: 12px; min-width: 0; }legend { padding: 0 8px; font-size: 13px; font-weight: 700; }.rates-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 18px; }.pity-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 18px; }label { display: grid; gap: 8px; font-size: 12px; }label span { display: flex; align-items: center; gap: 7px; }label i { width: 8px; height: 8px; border-radius: 50%; }.input-unit { position: relative; }.input-unit input { width: 100%; padding-right: 35px; }.input-unit b { position: absolute; right: 25px; top: 50%; transform: translateY(-50%); font-weight: 400; color: var(--ink-3); }.total { display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; margin: 20px 0 0; }.total span { color: var(--ink-3); }.invalid,.error { color: var(--bad); }.error,.message { font-size: 12px; line-height: 1.8; }footer { display: flex; align-items: center; gap: 12px; justify-content: flex-end; }footer small { margin-right: auto; color: var(--ink-3); }@media(max-width:600px) { .rates-grid { grid-template-columns: repeat(2,minmax(0,1fr)); }.settings-head { align-items: flex-start; }.pity-grid { grid-template-columns: 1fr; } }
</style>
