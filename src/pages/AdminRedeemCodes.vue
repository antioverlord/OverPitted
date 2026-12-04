<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import Icon from '../ui/Icon.vue';
import { api, online } from '../stores/multiplayer';

interface RedeemCode {
  id: string; label: string; amount: number; enabled: boolean; revision: number; createdAt: number;
  expiresAt: number | null; maxUses: number | null; usedCount: number; codeHint: string;
}
interface CreatedCode extends RedeemCode { code: string }
type CodeStatus = 'active' | 'disabled' | 'expired' | 'exhausted';
const props = defineProps<{ adminKey: string }>();
const emit = defineEmits<{ unauthorized: []; busy: [value: boolean] }>();
const codes = ref<RedeemCode[]>([]), loading = ref(false), busy = ref(false);
const error = ref(''), message = ref(''), copied = ref(false);
const search = ref(''), status = ref('all'), page = ref(1);
const draft = ref({ label: '', amount: 1600, code: '', expiresAt: '', maxUses: '' as number | string });
const created = ref<CreatedCode>(), codeInput = ref<HTMLInputElement>();
const now = ref(Date.now());
let alive = true, generation = 0;
const clock = window.setInterval(() => { now.value = Date.now(); }, 30000);
const serverNow = computed(() => now.value + online.offset);
const errorStatus = (value: unknown) => typeof value === 'object' && value && 'status' in value ? value.status : undefined;
const date = (value: number | null) => value === null ? '长期有效' : new Date(value).toLocaleString('zh-CN', { hour12: false });
const codeStatus = (code: RedeemCode): CodeStatus => !code.enabled ? 'disabled'
  : code.expiresAt !== null && code.expiresAt <= serverNow.value ? 'expired'
  : code.maxUses !== null && code.usedCount >= code.maxUses ? 'exhausted' : 'active';
const stateLabel: Record<CodeStatus, string> = { active: '可兑换', disabled: '已停用', expired: '已过期', exhausted: '已领完' };
const activeCount = computed(() => codes.value.filter(code => codeStatus(code) === 'active').length);
const uses = computed(() => codes.value.reduce((total, code) => total + code.usedCount, 0));
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return codes.value.filter(code => (!query || `${code.label} ${code.codeHint}`.toLowerCase().includes(query))
    && (status.value === 'all' || codeStatus(code) === status.value));
});
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / 20)));
const visible = computed(() => filtered.value.slice((page.value - 1) * 20, page.value * 20));
watch([search, status], () => { page.value = 1; });
watch(pages, value => { page.value = Math.min(page.value, value); });
watch(busy, value => emit('busy', value), { flush: 'sync' });

async function reload() {
  const request = ++generation, key = props.adminKey;
  loading.value = true; error.value = '';
  try {
    const rows = await api<RedeemCode[]>('/admin/redeem-codes', 'GET', undefined, key);
    if (!alive || request !== generation || key !== props.adminKey) return;
    codes.value = rows.sort((a, b) => b.createdAt - a.createdAt || a.label.localeCompare(b.label));
    now.value = Date.now();
  } catch (e) {
    if (!alive || request !== generation || key !== props.adminKey) return;
    error.value = e instanceof Error ? e.message : '无法加载兑换码';
    if (errorStatus(e) === 401) emit('unauthorized');
  } finally { if (alive && request === generation) loading.value = false; }
}

async function create() {
  if (busy.value || loading.value) return;
  const label = draft.value.label.trim(), amount = Number(draft.value.amount);
  const code = draft.value.code.trim();
  const normalized = code.replace(/[\s-]/g, '').toUpperCase();
  const maxUses = draft.value.maxUses === '' ? null : Number(draft.value.maxUses);
  const expiresAt = draft.value.expiresAt ? Date.parse(draft.value.expiresAt) : null;
  error.value = ''; message.value = '';
  if (!label || label.length > 80) { error.value = '请填写 1–80 字的兑换码名称。'; return; }
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) { error.value = 'Pitcoins 数量需为 1–1,000,000 的整数。'; return; }
  if (code && !/^[A-Z0-9]{8,48}$/.test(normalized)) { error.value = '自定义兑换码需为 8–48 位英文字母或数字，可用空格、短横线分隔。'; return; }
  if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000000)) { error.value = '领取上限需为 1–1,000,000 的整数，留空表示不限。'; return; }
  if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= Date.now() + online.offset)) { error.value = '请设置未来的到期时间，或留空表示长期有效。'; return; }
  const key = props.adminKey;
  busy.value = true;
  try {
    const result = await api<CreatedCode>('/admin/redeem-codes', 'POST', {
      label, amount, ...(code ? { code } : {}), maxUses, expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
    }, key);
    if (!alive || key !== props.adminKey) return;
    created.value = result; copied.value = false;
    const { code: _plaintext, ...metadata } = result;
    codes.value = [metadata, ...codes.value];
    search.value = ''; status.value = 'all'; page.value = 1;
    draft.value = { label: '', amount: 1600, code: '', expiresAt: '', maxUses: '' };
    message.value = '兑换码已创建并启用。';
  } catch (e) {
    if (!alive || key !== props.adminKey) return;
    error.value = e instanceof Error ? e.message : '创建失败';
    if (errorStatus(e) === 401) emit('unauthorized');
  } finally { if (alive && key === props.adminKey) busy.value = false; }
}

async function copyCode() {
  if (!created.value) return;
  const value = created.value.code;
  try {
    await navigator.clipboard.writeText(value);
    if (!alive || created.value?.code !== value) return;
    copied.value = true; message.value = '完整兑换码已复制。';
  } catch {
    if (!alive || created.value?.code !== value) return;
    codeInput.value?.focus(); codeInput.value?.select();
    message.value = '已选中完整兑换码，请按 Ctrl+C 或长按复制。';
  }
}

async function toggle(code: RedeemCode) {
  if (busy.value || loading.value) return;
  const key = props.adminKey;
  busy.value = true; error.value = ''; message.value = '';
  try {
    const updated = await api<RedeemCode>(`/admin/redeem-codes/${encodeURIComponent(code.id)}`, 'PUT', { revision: code.revision, enabled: !code.enabled }, key);
    if (!alive || key !== props.adminKey) return;
    codes.value = codes.value.map(item => item.id === updated.id ? updated : item);
    if (created.value?.id === updated.id) created.value = { ...updated, code: created.value.code };
    message.value = `已${updated.enabled ? '启用' : '停用'}「${updated.label}」。`;
    now.value = Date.now();
  } catch (e) {
    if (!alive || key !== props.adminKey) return;
    if (errorStatus(e) === 409) {
      await reload();
      if (alive && key === props.adminKey) message.value = '兑换码状态已更新，请核对列表后重新操作。';
    } else {
      error.value = e instanceof Error ? e.message : '操作失败';
      if (errorStatus(e) === 401) emit('unauthorized');
    }
  } finally { if (alive && key === props.adminKey) busy.value = false; }
}

watch(() => props.adminKey, () => {
  generation++; codes.value = []; created.value = undefined; copied.value = false; busy.value = false;
  message.value = ''; error.value = '';
  if (props.adminKey) void reload();
}, { immediate: true });
onBeforeUnmount(() => { alive = false; generation++; window.clearInterval(clock); created.value = undefined; emit('busy', false); });
</script>

<template>
  <section class="admin-redeem-codes" aria-label="兑换码管理">
    <div class="code-summary"><b>{{ codes.length }} 个兑换码</b><span>{{ activeCount }} 个可兑换</span><span>累计兑换 {{ uses }} 次</span></div>
    <form class="code-create" @submit.prevent="create">
      <div class="create-title"><h2>创建兑换码</h2><p>每个账号限领一次；奖励用于消费，不计入预测排行榜。</p></div>
      <fieldset :disabled="busy || loading">
        <div class="create-fields">
          <label class="label-field">名称<input v-model="draft.label" class="ui-input redeem-label" maxlength="80" placeholder="例如：赛季感谢礼" required /></label>
          <label>Pitcoins 数量<input v-model.number="draft.amount" class="ui-input redeem-amount" type="number" min="1" max="1000000" step="1" required /></label>
          <label class="custom-code-field">自定义兑换码<input v-model="draft.code" class="ui-input redeem-custom-code" maxlength="96" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="留空自动生成" /><small>8–48 位字母或数字，不区分大小写</small></label>
          <label>领取上限<input v-model.number="draft.maxUses" class="ui-input redeem-max-uses" type="number" min="1" max="1000000" step="1" placeholder="留空不限" /></label>
          <label class="expiry-field">到期时间（本地时间）<input v-model="draft.expiresAt" class="ui-input redeem-expires" type="datetime-local" /><small>留空长期有效</small></label>
        </div>
        <button class="ui-btn primary create-redeem-code"><Icon name="plus" :size="16" />{{ busy ? '处理中…' : '创建并启用' }}</button>
      </fieldset>
    </form>

    <div v-if="created" class="created-code" role="region" aria-label="新兑换码">
      <div><b>{{ created.label }} · {{ created.amount.toLocaleString() }} Pitcoins</b><p>完整兑换码仅在创建时显示，请立即复制保存。刷新或离开本页后只显示尾号。</p></div>
      <div class="copy-row"><input ref="codeInput" :value="created.code" class="ui-input generated-code" readonly aria-label="新兑换码完整内容" @focus="($event.target as HTMLInputElement).select()" /><button class="ui-btn copy-redeem-code" @click="copyCode"><Icon :name="copied ? 'check' : 'card'" :size="16" />{{ copied ? '已复制' : '复制兑换码' }}</button></div>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="message" class="code-message" role="status">{{ message }}</p>
    <div class="code-tools">
      <label class="code-search">搜索兑换码<input v-model="search" class="ui-input" type="search" placeholder="名称或尾号" aria-label="搜索兑换码" /></label>
      <label>状态<select v-model="status" class="ui-input code-status" aria-label="兑换码状态"><option value="all">全部状态</option><option value="active">可兑换</option><option value="disabled">已停用</option><option value="expired">已过期</option><option value="exhausted">已领完</option></select></label>
      <button class="ui-btn reload-codes" :disabled="loading || busy" @click="reload"><Icon name="refresh" :size="16" />{{ loading ? '加载中…' : '刷新列表' }}</button>
    </div>
    <div class="codes-table-wrap" :aria-busy="loading">
      <table v-if="visible.length" class="codes-table">
        <thead><tr><th>名称 / 兑换码尾号</th><th>奖励 Pitcoins</th><th>领取次数 / 上限</th><th>状态</th><th>到期 / 创建时间</th><th>操作</th></tr></thead>
        <tbody><tr v-for="code in visible" :key="code.id" :data-code-id="code.id">
          <td><b>{{ code.label }}</b><small class="code-hint">{{ code.codeHint }}</small></td>
          <td class="code-amount">{{ code.amount.toLocaleString() }}</td>
          <td class="code-usage">{{ code.usedCount.toLocaleString() }} / {{ code.maxUses === null ? '不限' : code.maxUses.toLocaleString() }}</td>
          <td><span class="code-state" :class="codeStatus(code)">{{ stateLabel[codeStatus(code)] }}</span></td>
          <td class="code-dates"><time>{{ date(code.expiresAt) }}</time><small>{{ date(code.createdAt) }}</small></td>
          <td><button class="ui-btn ghost small toggle-code" :disabled="loading || busy" @click="toggle(code)">{{ code.enabled ? '停用' : '启用' }}</button></td>
        </tr></tbody>
      </table>
      <p v-else class="empty-codes">{{ loading ? '正在加载兑换码…' : search || status !== 'all' ? '没有匹配的兑换码' : '暂无兑换码，在上方创建第一个。' }}</p>
    </div>
    <div v-if="filtered.length" class="code-pagination"><span>共 {{ filtered.length }} 个 · {{ page }} / {{ pages }} 页</span><button class="ui-btn ghost small" :disabled="page <= 1" aria-label="上一页兑换码" @click="page--"><Icon name="back" :size="16" /></button><button class="ui-btn ghost small" :disabled="page >= pages" aria-label="下一页兑换码" @click="page++"><Icon name="forward" :size="16" /></button></div>
  </section>
</template>

<style scoped>
.admin-redeem-codes { min-width:0; }
.code-summary { display:flex; flex-wrap:wrap; gap:16px; padding:16px 0; font-size:13px; }.code-summary span { color:var(--ink-3); }
.code-create { padding:18px 20px; margin-bottom:16px; border:1px solid var(--c-200); border-radius:10px; background:var(--surface); }
.create-title { display:flex; flex-wrap:wrap; align-items:baseline; gap:8px 20px; margin-bottom:16px; }.create-title h2 { margin:0; font-size:18px; }.create-title p { margin:0; }
fieldset { min-width:0; padding:0; border:0; margin:0; }.create-fields { display:grid; grid-template-columns:2fr 1fr 2fr; gap:14px 16px; margin-bottom:16px; }
label { display:grid; align-content:start; gap:6px; min-width:0; font-size:13px; }input { width:100%; min-width:0; }label small { font-size:11px; color:var(--ink-3); }.expiry-field { grid-column:span 2; }
p { font-size:12px; color:var(--ink-3); line-height:1.7; }.created-code { padding:16px 20px; border-left:3px solid var(--c-500); background:var(--c-50); border-radius:5px; margin-bottom:16px; }.created-code b { font-size:14px; }.created-code p { margin:6px 0 12px; }.copy-row { display:flex; gap:10px; align-items:center; }.generated-code { font-family:var(--font-latin); font-weight:700; letter-spacing:1px; flex:1; }.copy-row button { flex:none; }
.code-tools { display:flex; flex-wrap:wrap; gap:12px; align-items:end; padding:6px 0 16px; }.code-search { flex:1; max-width:400px; min-width:180px; }.code-status { min-width:130px; }.reload-codes { min-height:40px; }
.codes-table-wrap { width:100%; overflow:auto; border-top:1px solid var(--c-200); }.codes-table { width:100%; min-width:790px; border-collapse:collapse; font-size:12px; }th { text-align:left; padding:12px 8px; font-weight:500; color:var(--ink-3); white-space:nowrap; }td { padding:14px 8px; border-top:1px solid var(--c-100); vertical-align:middle; }td:first-child { max-width:220px; overflow-wrap:anywhere; }td b { display:block; font-size:14px; }.code-hint { display:block; margin-top:6px; color:var(--ink-3); font-size:11px; font-family:var(--font-latin); letter-spacing:1px; }.code-amount,.code-usage,.code-dates { white-space:nowrap; }.code-dates small { display:block; margin-top:6px; color:var(--ink-3); }.code-state { color:var(--ink-3); white-space:nowrap; }.code-state.active { color:var(--c-700); }.code-state.disabled { color:var(--bad); }
.error,.code-message { font-size:13px; margin:0 0 12px; line-height:1.7; }.error { color:var(--bad); }.code-message { color:var(--c-700); }.empty-codes { padding:32px 12px; text-align:center; }.code-pagination { display:flex; justify-content:flex-end; gap:10px; align-items:center; padding:14px 0; font-size:12px; color:var(--ink-3); }
@container panel (max-width:750px) { .create-fields { grid-template-columns:1fr 1fr; }.label-field,.custom-code-field { grid-column:span 2; }.expiry-field { grid-column:auto; }.code-create { padding:16px; }.copy-row { flex-wrap:wrap; }.generated-code { flex-basis:100%; }.created-code { padding:14px; } }
@container panel (max-width:480px) { .create-fields { grid-template-columns:1fr; }.label-field,.custom-code-field { grid-column:auto; }.code-search { max-width:none; flex-basis:100%; } }
</style>
