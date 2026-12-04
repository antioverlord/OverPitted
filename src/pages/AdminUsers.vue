<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from '../ui/Icon.vue';
import { api } from '../stores/multiplayer';

interface ManagedUser {
  id: string; name: string; disabled: boolean; revision: number;
  created: number | null; lastLogin: number | null; entries: number; activeSessions: number; points: number;
  economy?: { revision: number; coins: number };
}
type Action = 'rename' | 'password' | 'disable' | 'delete' | 'pitcoins';
const props = defineProps<{ adminKey: string }>();
const emit = defineEmits<{ unauthorized: []; changed: [] }>();
const users = ref<ManagedUser[]>([]), search = ref(''), status = ref('all'), page = ref(1);
const loading = ref(false), busy = ref(false), error = ref(''), message = ref('');
const target = ref<ManagedUser>(), action = ref<Action>('rename'), dialog = ref<HTMLDialogElement>();
const name = ref(''), password = ref(''), passwordAgain = ref(''), confirmation = ref(''), actionError = ref('');
const coinMode = ref<'add' | 'subtract' | 'set'>('add'), coinAmount = ref<number | ''>(''), coinReason = ref('');
let coinRequestId = crypto.randomUUID();
watch([coinMode, coinAmount, coinReason], () => { coinRequestId = crypto.randomUUID(); }, { flush: 'sync' });
const coinPreview = computed(() => {
  if (!target.value?.economy || coinAmount.value === '' || !Number.isSafeInteger(coinAmount.value)) return null;
  return coinMode.value === 'set' ? coinAmount.value : target.value.economy.coins + (coinMode.value === 'add' ? coinAmount.value : -coinAmount.value);
});
let alive = true;
let generation = 0;
const banned = computed(() => users.value.filter(u => u.disabled).length);
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return users.value.filter(u => (!query || `${u.name} ${u.id}`.toLowerCase().includes(query)) &&
    (status.value === 'all' || (status.value === 'banned') === u.disabled));
});
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 20)));
const visible = computed(() => filtered.value.slice((page.value - 1) * 20, page.value * 20));
watch([search, status], () => { page.value = 1; });
watch(pageCount, count => { page.value = Math.min(page.value, count); });
const date = (value: number | null) => value === null ? '—' : new Date(value).toLocaleString('zh-CN', { hour12: false });
const title = computed(() => action.value === 'pitcoins' ? '调整 Pitcoins' : action.value === 'rename' ? '修改昵称' : action.value === 'password' ? '重置密码' : action.value === 'delete' ? '删除账号' : target.value?.disabled ? '解封账号' : '封禁账号');
const valid = computed(() => !!target.value && (action.value === 'rename' ? name.value.trim().length >= 2 && name.value.trim().length <= 24 && name.value.trim() !== target.value.name
  : action.value === 'password' ? password.value.length >= 8 && password.value.length <= 128 && password.value === passwordAgain.value
  : action.value === 'pitcoins' ? !!target.value.economy && coinAmount.value !== '' && Number.isSafeInteger(coinAmount.value) && coinAmount.value >= (coinMode.value === 'set' ? 0 : 1) && coinAmount.value <= 1_000_000_000 && coinPreview.value !== null && coinPreview.value >= 0 && coinPreview.value <= 1_000_000_000 && coinReason.value.trim().length >= 1 && coinReason.value.trim().length <= 200
  : action.value === 'delete' ? confirmation.value === target.value.name : true));
const errorStatus = (e: unknown) => typeof e === 'object' && e && 'status' in e ? e.status : undefined;

async function reload() {
  const request = ++generation;
  loading.value = true; error.value = '';
  try {
    const rows = await api<ManagedUser[]>('/admin/users', 'GET', undefined, props.adminKey);
    if (!alive || request !== generation) return;
    users.value = rows.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.name.localeCompare(b.name));
  } catch (e) {
    if (!alive || request !== generation) return;
    error.value = e instanceof Error ? e.message : '无法加载用户';
    if (errorStatus(e) === 401) emit('unauthorized');
  } finally { if (alive && request === generation) loading.value = false; }
}
function clearDialog() {
  target.value = undefined;
  name.value = ''; password.value = ''; passwordAgain.value = ''; confirmation.value = ''; actionError.value = '';
  coinAmount.value = ''; coinReason.value = '';
}
function closeDialog() { if (!busy.value) { dialog.value?.close(); clearDialog(); } }
async function openAction(user: ManagedUser, next: Action) {
  if (busy.value || loading.value) return;
  target.value = { ...user }; action.value = next; name.value = user.name;
  password.value = ''; passwordAgain.value = ''; confirmation.value = ''; actionError.value = ''; message.value = '';
  coinMode.value = 'add'; coinAmount.value = ''; coinReason.value = ''; coinRequestId = crypto.randomUUID();
  await nextTick();
  if (alive) dialog.value?.showModal();
}
async function submit() {
  if (busy.value || !valid.value || !target.value) return;
  const user = target.value;
  const operation = action.value;
  busy.value = true; actionError.value = ''; message.value = '';
  try {
    const endpoint = `/admin/users/${encodeURIComponent(user.id)}`;
    const revision = user.revision;
    if (operation === 'rename') await api(endpoint, 'PUT', { revision, name: name.value.trim() }, props.adminKey);
    else if (operation === 'password') await api(endpoint + '/password', 'POST', { revision, password: password.value }, props.adminKey);
    else if (operation === 'disable') await api(endpoint, 'PUT', { revision, disabled: !user.disabled }, props.adminKey);
    else if (operation === 'pitcoins') await api(endpoint + '/pitcoins', 'POST', { revision: user.economy!.revision, mode: coinMode.value, amount: coinAmount.value, reason: coinReason.value.trim(), requestId: coinRequestId }, props.adminKey);
    else await api(endpoint, 'DELETE', { revision, confirmName: confirmation.value }, props.adminKey);
    if (!alive) return;
    message.value = operation === 'pitcoins' ? `已调整「${user.name}」的在线 Pitcoins，排行榜积分不变。` : operation === 'delete' ? `已删除「${user.name}」及其服务器答卷。`
      : operation === 'password' ? `已重置「${user.name}」的密码，原有登录会话已退出。`
      : operation === 'rename' ? `「${user.name}」的昵称已更新。`
      : `已${user.disabled ? '解封' : '封禁'}「${user.name}」。`;
    busy.value = false;
    closeDialog();
    emit('changed');
    await reload();
  } catch (e) {
    if (!alive) return;
    if (errorStatus(e) === 409) {
      busy.value = false; closeDialog();
      message.value = `${e instanceof Error ? e.message : '用户信息已更新'}。请核对列表后重新操作。`;
      await reload();
    } else if (errorStatus(e) === 401) {
      busy.value = false; closeDialog(); emit('unauthorized');
    } else actionError.value = e instanceof Error ? e.message : '操作失败';
  } finally { if (alive) busy.value = false; }
}
onMounted(reload);
onBeforeUnmount(() => { alive = false; generation++; dialog.value?.close(); clearDialog(); });
</script>

<template>
  <section class="admin-users" aria-label="用户管理">
    <div class="user-summary"><b>{{ users.length }} 个账号</b><span>{{ users.length - banned }} 正常</span><span>{{ banned }} 已封禁</span></div>
    <div class="user-tools">
      <label class="user-search"><span>搜索用户</span><div class="search-field"><Icon name="search" :size="16" /><input v-model="search" class="ui-input" type="search" placeholder="昵称或账号 ID" aria-label="搜索用户" /></div></label>
      <label><span>账号状态</span><select v-model="status" class="ui-input user-status" aria-label="账号状态"><option value="all">全部状态</option><option value="active">正常</option><option value="banned">已封禁</option></select></label>
      <button class="ui-btn small user-reload" :disabled="loading || busy" @click="reload"><Icon name="refresh" :size="16" />{{ loading ? '加载中…' : '刷新用户' }}</button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="message" class="user-message" role="status">{{ message }}</p>
    <div class="users-table-wrap" :aria-busy="loading">
      <table v-if="visible.length" class="users-table">
        <thead><tr><th>玩家</th><th>状态</th><th>注册 / 最近登录</th><th>答卷</th><th>预测积分</th><th>可用 Pitcoins</th><th>登录会话</th><th>操作</th></tr></thead>
        <tbody><tr v-for="user in visible" :key="user.id" :data-user-id="user.id">
          <td><b class="user-name">{{ user.name }}</b><small class="user-id">{{ user.id }}</small></td>
          <td><span class="user-state" :class="{ banned: user.disabled }">{{ user.disabled ? '已封禁' : '正常' }}</span></td>
          <td class="user-dates"><time>{{ date(user.created) }}</time><small>{{ date(user.lastLogin) }}</small></td>
          <td>{{ user.entries }}</td><td>{{ user.points }}</td><td>{{ user.economy?.coins.toLocaleString('en-US') ?? '—' }}</td><td>{{ user.activeSessions }}</td>
          <td><div class="user-actions">
            <button class="ui-btn ghost small coins-user" :disabled="loading || busy || !user.economy" @click="openAction(user, 'pitcoins')">调整 Pitcoins</button>
            <button class="ui-btn ghost small rename-user" :disabled="loading || busy" @click="openAction(user, 'rename')">改昵称</button>
            <button class="ui-btn ghost small reset-user" :disabled="loading || busy" @click="openAction(user, 'password')">重置密码</button>
            <button class="ui-btn ghost small disable-user" :disabled="loading || busy" @click="openAction(user, 'disable')">{{ user.disabled ? '解封' : '封禁' }}</button>
            <button class="ui-btn ghost small delete-user danger" :disabled="loading || busy" @click="openAction(user, 'delete')">删除</button>
          </div></td>
        </tr></tbody>
      </table>
      <p v-else class="empty-users">{{ loading ? '正在加载用户…' : search || status !== 'all' ? '没有匹配的账号' : '暂无注册账号' }}</p>
    </div>
    <div v-if="filtered.length" class="user-pagination"><span>共 {{ filtered.length }} 个账号 · {{ page }} / {{ pageCount }} 页</span><button class="ui-btn ghost small" :disabled="page <= 1" aria-label="上一页用户" @click="page--"><Icon name="back" :size="16" /></button><button class="ui-btn ghost small" :disabled="page >= pageCount" aria-label="下一页用户" @click="page++"><Icon name="forward" :size="16" /></button></div>
    <dialog ref="dialog" class="user-dialog" aria-labelledby="user-dialog-title" @cancel="busy ? $event.preventDefault() : clearDialog()" @close="clearDialog">
      <form v-if="target" @submit.prevent="submit">
        <header><h2 id="user-dialog-title">{{ title }}</h2><button type="button" class="ui-btn ghost small" :disabled="busy" aria-label="关闭用户操作" @click="closeDialog"><Icon name="close" :size="18" /></button></header>
        <p class="target-user"><b>{{ target.name }}</b><small>{{ target.id }}</small></p>
        <template v-if="action === 'pitcoins'">
          <p>当前在线余额：<b>{{ target.economy?.coins.toLocaleString('en-US') }} Pitcoins</b>。调整立即影响在线抽卡，不改变排行榜积分。</p>
          <label>调整方式<select v-model="coinMode" class="ui-input" :disabled="busy"><option value="add">增加</option><option value="subtract">扣除</option><option value="set">设置余额</option></select></label>
          <label>{{ coinMode === 'set' ? '目标余额' : '调整数量' }}<input v-model.number="coinAmount" class="ui-input" type="number" :min="coinMode === 'set' ? 0 : 1" max="1000000000" step="1" required autofocus :disabled="busy" /></label>
          <label>调整原因<input v-model="coinReason" class="ui-input" maxlength="200" placeholder="例如：活动奖励 / 余额修正" required :disabled="busy" /></label>
          <p v-if="coinPreview !== null" :class="{ error: coinPreview < 0 || coinPreview > 1000000000 }">调整后：<b>{{ coinPreview.toLocaleString('en-US') }} Pitcoins</b><span v-if="coinPreview < 0">（余额不能为负数）</span></p>
        </template>
        <template v-else-if="action === 'rename'"><label>新昵称<input v-model="name" class="ui-input user-new-name" minlength="2" maxlength="24" required autofocus :disabled="busy" /></label></template>
        <template v-else-if="action === 'password'"><p>该账号所有设备的登录会话将失效，需要使用新密码重新登录。</p><label>新密码<input v-model="password" class="ui-input user-new-password" type="password" minlength="8" maxlength="128" autocomplete="new-password" required autofocus :disabled="busy" /></label><label>再次输入新密码<input v-model="passwordAgain" class="ui-input user-password-confirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required :disabled="busy" /></label><p v-if="passwordAgain && password !== passwordAgain" class="error">两次输入的密码不一致</p></template>
        <template v-else-if="action === 'disable'"><p>{{ target.disabled ? '解封后可重新登录，原有答卷和胡闹排名将恢复显示。' : '封禁后立即退出所有设备，无法登录或提交预测，并从排行榜隐藏。答卷保留，解封后恢复。' }}</p></template>
        <template v-else><p class="danger">删除账号、服务器答卷和胡闹预测奖励；不能撤销。</p><p>将删除 {{ target.entries }} 份答卷，并退出 {{ target.activeSessions }} 个登录会话。本机保存的官方预测不受影响。</p><label>输入完整昵称「{{ target.name }}」确认<input v-model="confirmation" class="ui-input user-delete-confirm" autocomplete="off" required autofocus :disabled="busy" /></label></template>
        <p v-if="actionError" class="error action-error" role="alert">{{ actionError }}</p>
        <footer><button type="button" class="ui-btn user-cancel" :disabled="busy" @click="closeDialog">取消</button><button class="ui-btn primary user-confirm" :class="{ 'danger-button': action === 'delete' }" :disabled="busy || !valid">{{ busy ? '处理中…' : action === 'delete' ? '永久删除账号' : title }}</button></footer>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
.admin-users { min-width:0; }
.user-summary { display:flex; flex-wrap:wrap; gap:16px; padding:16px 0 4px; font-size:13px; }
.user-summary span { color:var(--ink-3); }
.user-tools { display:flex; align-items:end; flex-wrap:wrap; gap:12px; padding:12px 0 18px; }
label { display:grid; gap:6px; font-size:13px; min-width:0; }
.user-search { flex:1; max-width:420px; min-width:180px; }
.search-field { position:relative; }.search-field .icon { position:absolute; left:11px; top:12px; color:var(--ink-3); }.search-field input { padding-left:34px; width:100%; }
.user-status { min-width:130px; }.user-reload { min-height:40px; }
.users-table-wrap { width:100%; overflow:auto; border-top:1px solid var(--c-200); }
.users-table { width:100%; min-width:920px; border-collapse:collapse; font-size:12px; }
th { text-align:left; color:var(--ink-3); font-weight:500; padding:12px 8px; white-space:nowrap; }
td { padding:14px 8px; border-top:1px solid var(--c-100); vertical-align:middle; }
.user-name { display:block; max-width:160px; overflow-wrap:anywhere; font-size:14px; }.user-id { display:block; max-width:160px; margin-top:6px; color:var(--ink-3); font-size:10px; overflow-wrap:anywhere; }
.user-dates { white-space:nowrap; }.user-dates small { display:block; margin-top:6px; color:var(--ink-3); }
.user-state { color:var(--c-700); white-space:nowrap; }.user-state.banned,.danger,.error { color:var(--bad); }
.user-actions { display:flex; flex-wrap:wrap; gap:2px; width:202px; }.user-actions button { font-size:12px; }
.user-message,.error { font-size:13px; margin:0 0 12px; line-height:1.6; }.user-message { color:var(--c-700); }
.empty-users { padding:36px 12px; text-align:center; color:var(--ink-3); font-size:13px; }
.user-pagination { display:flex; justify-content:flex-end; align-items:center; gap:10px; padding:14px 0; font-size:12px; color:var(--ink-3); }
.user-dialog { width:min(480px,calc(100vw - 32px)); max-height:calc(100vh - 40px); overflow:auto; border:1px solid var(--c-200); border-radius:12px; padding:24px; background:var(--surface); color:var(--ink); box-shadow:var(--shadow-paper); }
.user-dialog::backdrop { background:#0007; }.user-dialog header { display:flex; align-items:center; justify-content:space-between; gap:12px; }.user-dialog h2 { font-size:20px; margin:0; }
.user-dialog p { line-height:1.7; font-size:13px; margin:16px 0; }.target-user { overflow-wrap:anywhere; }.target-user b { display:block; font-size:16px; }.target-user small { display:block; color:var(--ink-3); font-size:11px; margin-top:5px; }
.user-dialog label { margin:16px 0; }.user-dialog input { width:100%; }.user-dialog footer { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:10px; padding-top:10px; }
.danger-button { background:var(--bad); border-color:var(--bad); color:#fff; }
@container panel (max-width:750px) { .user-summary { gap:12px; }.user-tools { align-items:stretch; }.user-search { max-width:none; flex-basis:100%; }.user-dialog { padding:18px; } }
</style>
