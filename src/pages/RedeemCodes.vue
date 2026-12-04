<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import Icon from '../ui/Icon.vue';
import { online, redeemCode, refreshOnline } from '../stores/multiplayer';
import { availableCoins } from '../stores/gacha';
import { isDesktop } from '../stores/runtime';

const code = ref('');
const busy = ref(false);
const refreshing = ref(false);
const message = ref('');
const success = ref(false);
const serviceReady = computed(() => !isDesktop || !!online.server);
const currentState = computed(() => online.user && online.state?.user?.id === online.user.id ? online.state : null);
const records = computed(() => currentState.value?.redemptions ?? []);
const unavailable = computed(() => !!online.connected && !!currentState.value && currentState.value.redemptionCoins === undefined);
const account = () => JSON.stringify([online.server, online.user?.id, online.token]);
function focusAccount() {
  const section = document.getElementById('settings-account');
  section?.scrollIntoView({ block: 'start' });
  section?.querySelector<HTMLInputElement>('input[autocomplete="username"]')?.focus({ preventScroll: true });
}
watch(account, () => { code.value = ''; message.value = ''; success.value = false; });
async function refresh() {
  if (refreshing.value || busy.value) return;
  refreshing.value = true;
  const requestAccount = account();
  try {
    await refreshOnline();
    if (requestAccount === account() && !success.value) message.value = '';
  } catch (error) {
    if (requestAccount === account()) { success.value = false; message.value = error instanceof Error ? error.message : '暂时无法刷新兑换记录。'; }
  } finally { refreshing.value = false; }
}
async function submit() {
  if (busy.value || !online.user) return;
  busy.value = true; message.value = ''; success.value = false;
  const requestAccount = account();
  try {
    const reward = await redeemCode(code.value);
    if (requestAccount !== account()) return;
    success.value = true;
    message.value = `兑换成功，获得 ${reward.amount.toLocaleString('en-US')} Pitcoins！`;
    code.value = '';
  } catch (error) {
    if (requestAccount === account()) message.value = error instanceof Error ? error.message : '兑换失败，请稍后重试。';
  } finally { busy.value = false; }
}
const date = (at: number) => new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(at);
onMounted(() => { void refresh(); });
</script>

<template>
  <section class="redeem-section" aria-labelledby="redeem-title">
    <h2 id="redeem-title" class="ui-label">兑换码</h2>
    <div class="redeem-box">
      <div class="redeem-intro"><span class="redeem-balance"><Icon name="coin" :size="18" />{{ availableCoins.toLocaleString('en-US') }}</span><button v-if="!online.user" type="button" class="ui-btn small" data-testid="redeem-login-hint" @click="focusAccount">请先登录</button></div>
      <p v-if="!serviceReady" class="redeem-error">兑换服务暂未开放。</p>
      <p v-if="unavailable" class="redeem-error">当前服务器暂不支持兑换码。</p>
      <form class="redeem-form" @submit.prevent="submit">
        <label class="code-label" for="redeem-code">兑换码</label>
        <input id="redeem-code" v-model="code" data-testid="redeem-code" class="ui-input code-input" autocomplete="off" autocapitalize="characters" :spellcheck="false" maxlength="96" placeholder="输入兑换码" :disabled="busy || !online.user || !serviceReady || unavailable" />
        <button data-testid="redeem-submit" class="ui-btn primary" type="submit" :disabled="busy || refreshing || !code.trim() || !online.user || !serviceReady || unavailable">{{ busy ? '兑换中…' : '兑换奖励' }}</button>
      </form>
      <p v-if="message" data-testid="redeem-message" class="redeem-feedback" :class="{ success }" :role="success ? 'status' : 'alert'" aria-live="polite">{{ message }}</p>
      <template v-if="online.user">
        <div class="history-head"><span>最近兑换记录</span><button data-testid="redeem-refresh" class="ui-btn ghost small" type="button" :disabled="busy || refreshing" @click="refresh"><Icon name="refresh" :size="12" />{{ refreshing ? '刷新中…' : '刷新' }}</button></div>
        <ul v-if="records.length" class="redeem-history" data-testid="redeem-history"><li v-for="record in records" :key="record.id"><div><b>{{ record.label }}</b><small>{{ date(record.at) }}</small></div><strong>+{{ record.amount.toLocaleString('en-US') }} <small>Pitcoins</small></strong></li></ul>
        <p v-else class="redeem-note">还没有兑换记录。</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.redeem-box { border: 1px solid var(--c-100); background: var(--surface); border-radius: 12px; padding: 16px 18px; }
.redeem-intro { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.redeem-balance { display: flex; align-items: center; gap: 7px; font: 700 16px var(--font-latin); white-space: nowrap; }
.redeem-balance .icon { color: var(--gold); }
.redeem-form { display: flex; gap: 10px; margin-top: 12px; }
.code-label { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
.code-input { flex: 1; min-width: 0; font: 600 12px var(--font); letter-spacing: 1px; }
.redeem-form button { flex: none; }
.redeem-note { font-size: 10px; line-height: 1.7; color: var(--ink-3); margin: 9px 0 0; }
.redeem-feedback { padding: 10px 12px; border-radius: 7px; background: var(--bad-soft); color: var(--bad); font-size: 12px; line-height: 1.6; margin: 12px 0 0; }
.redeem-feedback.success { color: var(--ok); background: color-mix(in srgb, var(--ok) 10%, transparent); }
.redeem-error { color: var(--bad); font-size: 11px; }
.history-head { display: flex; align-items: center; justify-content: space-between; margin-top: 15px; border-top: 1px solid var(--c-100); padding-top: 10px; color: var(--ink-3); font-size: 11px; }
.redeem-history { list-style: none; padding: 0; margin: 0; max-height: 200px; overflow: auto; }
.redeem-history li { display: flex; align-items: center; justify-content: space-between; gap: 15px; padding: 10px 0; border-top: 1px solid var(--c-100); }
.redeem-history li > div { min-width: 0; }
.redeem-history b { display: block; font-size: 11px; overflow-wrap: anywhere; }
.redeem-history small { display: block; font-size: 9px; color: var(--ink-3); margin-top: 5px; }
.redeem-history strong { flex: none; color: var(--c-700); font: 700 12px var(--font-latin); text-align: right; }
.redeem-history strong small { display: inline; }
@container panel (max-width: 780px) { .redeem-form { flex-wrap: wrap; } .code-input { flex-basis: 100%; } .redeem-intro { align-items: flex-start; } }
</style>
