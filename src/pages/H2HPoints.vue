<script setup lang="ts">
import { computed, ref, watch } from "vue";
type Point = { round: number; title: string; left: number; right: number; gap: number; cumulativeLeft: number; cumulativeRight: number; cumulativeGap: number };
const props = defineProps<{ points: Point[]; left: string; right: string }>();
const mode = ref<"cumulativeGap" | "gap">("cumulativeGap");
const selected = ref(0);
watch(() => props.points, (p) => { selected.value = Math.max(0, p.length - 1); }, { immediate: true });
const current = computed(() => props.points[selected.value]);
const limit = computed(() => Math.max(1, ...props.points.map((p) => Math.abs(p[mode.value]))));
const x = (i: number) => 48 + i * 704 / Math.max(1, props.points.length - 1);
const y = (value: number) => 128 - value / limit.value * 96;
const line = computed(() => props.points.map((p, i) => `${x(i)},${y(p[mode.value])}`).join(" "));
const signed = (n: number) => `${n > 0 ? '+' : ''}${Number(n.toFixed(2))}`;
</script>

<template>
  <section class="trend">
    <header><h2>积分差走势</h2><div class="modes">
      <button class="ui-chip" :class="{ on: mode === 'cumulativeGap' }" @click="mode = 'cumulativeGap'">累计积分差</button>
      <button class="ui-chip" :class="{ on: mode === 'gap' }" @click="mode = 'gap'">每站积分差</button>
    </div></header>
    <p class="legend"><span class="a">● {{ left }}</span><span class="b">● {{ right }}</span><span>正值：A 领先 · 负值：B 领先</span></p>
    <template v-if="points.length">
      <svg viewBox="0 0 800 260" role="img" :aria-label="`${left} 与 ${right} 的${mode === 'gap' ? '每站' : '累计'}积分差`">
        <g v-for="v in [limit, 0, -limit]" :key="v"><line x1="48" :y1="y(v)" x2="752" :y2="y(v)" :class="{ zero: v === 0 }"/><text x="38" :y="y(v) + 4" text-anchor="end">{{ signed(v) }}</text></g>
        <polyline v-if="mode === 'cumulativeGap'" :points="line" fill="none" stroke="var(--ink-2)" stroke-width="2.5" />
        <g v-for="(p, i) in points" :key="p.round" class="point" tabindex="0" role="button" :aria-label="`R${p.round} ${p.title} 积分差 ${signed(p[mode])}`" @mouseenter="selected = i" @focus="selected = i" @click="selected = i" @keydown.enter="selected = i" @keydown.space.prevent="selected = i">
          <rect :x="x(i) - 12" y="24" width="24" height="208" fill="transparent" />
          <rect v-if="mode === 'gap'" :x="x(i) - 6" :y="Math.min(128, y(p.gap))" width="12" :height="Math.max(2, Math.abs(y(p.gap) - 128))" :fill="p.gap >= 0 ? '#087f8c' : '#b65a12'" rx="3" />
          <circle v-else :cx="x(i)" :cy="y(p.cumulativeGap)" :r="selected === i ? 6 : 4" :fill="p.cumulativeGap >= 0 ? '#087f8c' : '#b65a12'" />
          <text v-if="points.length <= 12 || i % 2 === 0 || i === points.length - 1" :x="x(i)" y="249" text-anchor="middle">R{{ p.round }}</text>
        </g>
      </svg>
      <div v-if="current" class="readout"><b>R{{ current.round }} · {{ current.title }}</b><span>A {{ current.left }} / B {{ current.right }} 分</span><span>累计 A {{ current.cumulativeLeft }} / B {{ current.cumulativeRight }}</span><strong>差 {{ signed(current[mode]) }}</strong></div>
    </template>
    <p v-else class="ui-muted">暂无可绘制的正赛或冲刺积分。</p>
    <p class="footnote">逐站积分包含正赛与冲刺；累计值按已载入结果相加，历史赛季的弃分规则及赛后扣分可能使它与积分榜不同。</p>
  </section>
</template>

<style scoped>
.trend { margin: 22px 0; padding: 20px; border: 1px solid var(--c-100); border-radius: 16px; background: var(--surface); }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
h2 { margin: 0; font-size: 17px; }.modes { display: flex; gap: 6px; }
.legend { display: flex; gap: 18px; flex-wrap: wrap; margin: 16px 0 4px; font-size: 12px; color: var(--ink-3); }
.a { color: #087f8c; }.b { color: #b65a12; }
svg { display: block; width: 100%; max-height: 320px; overflow: visible; }line { stroke: var(--c-200); stroke-dasharray: 4; }line.zero { stroke: var(--ink-3); stroke-dasharray: none; }
text { fill: var(--ink-3); font: 12px system-ui; }.point { cursor: pointer; }.point:focus { outline: none; }.point:focus circle { stroke: var(--ink); stroke-width: 2; }
.readout { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; background: var(--c-50); padding: 14px; border-radius: 10px; font-size: 12px; }
.footnote { margin: 12px 0 0; font-size: 11px; color: var(--ink-3); line-height: 1.7; }
</style>
