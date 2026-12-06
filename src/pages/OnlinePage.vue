<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import OnlineAccount from './OnlineAccount.vue';
import { online, refreshOnline, type BoardRow } from '../stores/multiplayer';
const scope = ref(''), season = ref<number>();
const rounds = computed(() => (online.state?.rounds || []).filter(r => !r.source || r.source === 'hunao'));
const rows = computed<BoardRow[]>(() => scope.value ? rounds.value.find(r => r.id === scope.value)?.leaderboard || [] : online.state?.leaderboard || []);
const average = computed(() => { const total = rows.value.reduce((n, r) => n + r.total, 0); return total ? Math.round(100 * rows.value.reduce((n, r) => n + r.correct, 0) / total) + '%' : '待结算'; });
const mine = computed(() => rows.value.find(r => r.id === online.user?.id));
async function refresh() {
  try { await refreshOnline(season.value); season.value = online.state?.season; if (!rounds.value.some(r => r.id === scope.value)) scope.value = ''; }
  catch { /* Connection error is displayed by the account card. */ }
}
let poll = 0;
onMounted(() => { void refresh(); poll = window.setInterval(refresh, 10000); });
onBeforeUnmount(() => { clearInterval(poll); });
</script>
<template>
  <section class="online-page ui-scroll">
    <header class="ui-page-header">
      <span class="ui-page-eyebrow">HUNAO · RANKING</span>
      <div class="ui-page-title-row">
        <h1 class="ui-page-title">胡闹预测排行榜</h1>
        <div class="heading-actions"><label>赛季 <select v-model="season" class="ui-input" @change="refresh"><option v-for="s in online.state?.seasons" :key="s" :value="s">{{ s }}</option></select></label><button class="ui-btn small" @click="refresh">刷新</button></div>
      </div>
    </header>
    <div class="online-content">
    <OnlineAccount @changed="refresh" />
    <p v-if="!online.connected" class="ui-empty">暂时无法获取排名。</p>
    <template v-else>
      <div class="toolbar"><label>查看 <select v-model="scope" class="ui-input"><option value="">赛季总榜</option><option v-for="r in rounds" :key="r.id" :value="r.id">{{ r.title }}</option></select></label></div>
      <div class="stats"><div><small>参与玩家</small><b>{{ rows.length }}</b></div><div><small>真人平均准确率</small><b>{{ average }}</b></div><div><small>胡闹 Pitcoins</small><b>{{ mine?.points ?? '—' }}</b></div><div><small>我的名次</small><b>{{ mine?.rank ?? '—' }}</b></div></div>
      <div class="table-wrap"><table v-if="rows.length"><thead><tr><th>排名</th><th>玩家</th><th>Pitcoins</th><th>准确率</th><th>已结算 / 参与</th></tr></thead><tbody><tr v-for="r in rows" :key="r.id" :class="{ me: r.id === online.user?.id }"><td>{{ r.rank }}</td><td>{{ r.name }} {{ r.id === online.user?.id ? '（我）' : '' }}</td><td>{{ r.points }}</td><td>{{ r.rate === null ? '待结算' : `${r.rate}%` }}</td><td>{{ r.settled }} / {{ r.played }}</td></tr></tbody></table><p v-else class="ui-empty">还没有玩家提交预测。</p></div>
    </template>
    </div>
  </section>
</template>
<style scoped>
.online-page { height:100%; overflow:auto; } .online-content { padding:0 20px 32px 16px; } .heading-actions { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-left:auto; font-size:12px; } .heading-actions label { display:flex; align-items:center; gap:6px; } .quiz>p,.note { font-size:13px; color:var(--ink-3); line-height:1.7; } .toolbar { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin:12px 0; font-size:12px; } select { max-width:300px; } .play-grid { display:grid; grid-template-columns:210px minmax(0,1fr); gap:18px; } .rounds { display:flex; flex-direction:column; gap:8px; } .round-card { display:grid; gap:8px; text-align:left; background:var(--surface); color:var(--ink); border:1px solid var(--c-200); padding:14px; border-radius:10px; cursor:pointer; } .round-card.active { border-color:var(--c-600); background:var(--c-100); } .round-card span,.round-card small { font-size:12px; } .quiz { min-width:0; background:var(--surface); padding:20px; border-radius:12px; } fieldset { margin:20px 0; border:1px solid var(--c-200); padding:14px; border-radius:10px; } legend { font-weight:700; } legend small { color:var(--c-700); } .option { display:inline-flex; align-items:center; gap:8px; border:1px solid var(--c-200); padding:10px 14px; margin:4px; border-radius:8px; cursor:pointer; } .option.chosen { border-color:var(--c-600); background:var(--c-100); } .result,.notice { margin-top:10px; color:var(--c-700); } .stats { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; } .stats>div { background:var(--surface); padding:16px; border-radius:10px; } .stats b { display:block; font-size:26px; margin-top:8px; } table { width:100%; border-collapse:collapse; background:var(--surface); } th,td { white-space:nowrap; padding:14px; text-align:left; border-bottom:1px solid var(--c-200); } .me { background:var(--c-100); } .table-wrap { overflow:auto; } @container panel (max-width:750px) { .play-grid { grid-template-columns:1fr; } .rounds { flex-direction:row; overflow:auto; } .round-card { min-width:170px; } .stats { grid-template-columns:repeat(2,1fr); } }
</style>

