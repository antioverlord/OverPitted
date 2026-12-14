<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { authenticate, logout, online, refreshOnline } from '../stores/multiplayer';
import { go } from '../stores/ui';

withDefaults(defineProps<{ management?: boolean; auth?: boolean }>(), { auth: false, management: false });
const emit = defineEmits<{ changed: [] }>();
const name = ref(''), password = ref(''), error = ref(''), busy = ref(false);
async function run(action: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  try { await action(); emit('changed'); } catch (e) { error.value = e instanceof Error ? e.message : '连接失败'; } finally { busy.value = false; }
}
async function submit(event: Event) {
  if (busy.value || !online.connected) return;
  const cleanName = name.value.trim();
  if (cleanName.length < 2 || cleanName.length > 24 || password.value.length < 8 || password.value.length > 128) {
    error.value = '昵称需 2–24 个字符，密码需 8–128 个字符';
    return;
  }
  const register = ((event as SubmitEvent).submitter as HTMLButtonElement | null)?.dataset.action === 'register';
  await run(async () => { await authenticate(cleanName, password.value, register); password.value = ''; });
}
async function openSettings() {
  go('settings');
  await nextTick();
  const section = document.getElementById('settings-account');
  section?.scrollIntoView({ block: 'start' });
  section?.querySelector<HTMLInputElement>('input[autocomplete="username"]')?.focus({ preventScroll: true });
}
</script>
<template>
  <div class="account">
    <div class="connection">
      <span v-if="auth" class="ui-tag" :class="online.connected ? 'gold' : 'light'">{{ online.connected ? '已连接 OverPitted 官方服务器' : '离线' }}</span>
      <span v-if="online.user && !management">{{ online.user.name }}</span>
      <button v-if="(auth || management) && !online.connected" type="button" class="ui-btn small" :disabled="busy" @click="run(() => refreshOnline())">重新连接</button>
      <button v-if="!management && !auth && !online.user" data-testid="settings-login-link" type="button" class="ui-btn small" @click="openSettings">去设置登录</button>
      <button v-if="auth && online.user && !management" data-testid="logout" type="button" class="ui-btn small" :disabled="busy" @click="run(logout)">退出账号</button>
    </div>
    <form v-if="auth && !management && !online.user" :aria-busy="busy" @submit.prevent="submit">
      <label>玩家昵称<input v-model="name" class="ui-input" autocomplete="username" minlength="2" maxlength="24" required :disabled="busy" /></label>
      <label>密码<input v-model="password" class="ui-input" type="password" autocomplete="current-password" minlength="8" maxlength="128" required :disabled="busy" /></label>
      <button data-testid="login-submit" type="submit" class="ui-btn primary small" :disabled="busy || !online.connected">登录</button><button data-testid="register-submit" data-action="register" type="submit" class="ui-btn small" :disabled="busy || !online.connected">注册玩家</button>
    </form>
    <p v-if="error || ((auth || management) && online.error)" role="alert" class="error">{{ error || online.error }}</p>
  </div>
</template>
<style scoped>
.account { background: var(--surface); border: 1px solid var(--c-200); border-radius: 8px; padding: 12px; margin: 12px 0; }
form, .connection { display:flex; align-items:end; flex-wrap:wrap; gap:10px; }
.connection { align-items:center; }
label { display:grid; gap:5px; font-size:12px; flex:1; min-width:140px; }
input { width:100%; }
.error { font-size:12px; color:var(--bad); margin-top:8px; }
form { margin-top:10px; }
</style>
