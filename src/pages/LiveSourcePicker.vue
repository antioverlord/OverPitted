<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { platformRoom, platforms } from '../lib/live-platforms.js';
import { defaultRoomName } from '../lib/live-room-library';

export type LiveSource = { name: string; url: string; kind: "stream" | "web" };
const props = defineProps<{ side: "a" | "b"; url: string; kind: "stream" | "web" }>();
const emit = defineEmits<{ select: [source: LiveSource] }>();
const defaultSource: LiveSource = {
  name: "胡闹P房",
  url: props.side === "a" ? "https://www.qie.tv/10193696" : "https://live.bilibili.com/23954427",
  kind: "stream",
};
const cosmos: LiveSource = { name: "F1 COSMOS 实时数据", url: "https://f1cosmos.com/zh/dashboard/live", kind: "web" };
const storageKey = `overpitted.live.sources.${props.side}`;
const custom = ref<LiveSource[]>([]);
const removedLegacy: LiveSource[] = [];
function validUrl(url: string, kind: LiveSource["kind"]) {
  if (kind === 'stream' && /^\d{1,20}$/.test(url)) return true;
  try {
    const parsed = new URL(url);
    return url.length <= 4096 && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (Array.isArray(stored)) custom.value = stored.filter(s => s && typeof s.name === "string" && typeof s.url === "string" &&
    (s.kind === "stream" || (s.kind === "web" && props.side === "b")) && validUrl(s.url, s.kind));
  // 清理上一版自动迁移的入口，不再从当前播放地址自动添加来源。
  removedLegacy.push(...custom.value.filter(s => s.name === "之前的链接"));
  if (removedLegacy.length) {
    custom.value = custom.value.filter(s => s.name !== "之前的链接");
    localStorage.setItem(storageKey, JSON.stringify(custom.value));
  }
} catch { /* 损坏的存档不影响默认来源。 */ }
onMounted(async () => {
  // 等父组件恢复上次选择后，仅在本次加载清理一次，之后仍允许手动重新添加同一地址。
  await nextTick();
  if (removedLegacy.some(s => s.url === props.url && s.kind === props.kind)) emit("select", defaultSource);
});
const sources = computed(() => {
  const list = [defaultSource, ...custom.value];
  if (!list.some(s => s.url === props.url && s.kind === props.kind)) {
    list.push({ name: platformRoom(props.url) ? defaultRoomName(props.url) : '自定义链接', url: props.url, kind: props.kind });
  }
  return list;
});
const selected = computed(() => String(sources.value.findIndex(s => s.url === props.url && s.kind === props.kind)));
const dialog = ref<HTMLDialogElement>();
const deleteDialog = ref<HTMLDialogElement>();
const nameInput = ref<HTMLInputElement>();
const name = ref("");
const url = ref("");
const kind = ref<LiveSource["kind"]>("stream");
const error = ref("");
async function open() {
  name.value = "";
  url.value = "";
  kind.value = "stream";
  error.value = "";
  dialog.value?.showModal();
  await nextTick();
  nameInput.value?.focus();
}
function choose(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value === "add") {
    select.value = selected.value;
    void open();
  } else if (select.value === "delete") {
    select.value = selected.value;
    deleteDialog.value?.showModal();
  } else {
    const source = sources.value[Number(select.value)];
    if (source) emit("select", source);
  }
}
function removeSource(source: LiveSource) {
  if (source.url === defaultSource.url && source.kind === defaultSource.kind) return;
  custom.value = custom.value.filter(s => s.url !== source.url || s.kind !== source.kind);
  try { localStorage.setItem(storageKey, JSON.stringify(custom.value)); } catch { /* 本次仍可删除。 */ }
  if (props.url === source.url && props.kind === source.kind) emit("select", defaultSource);
}
function fillCosmos() {
  name.value = cosmos.name;
  url.value = cosmos.url;
  kind.value = "web";
}
function save() {
  const address = url.value.trim();
  if (!validUrl(address, kind.value)) {
    error.value = kind.value === "web" ? "请输入 http 或 https 网页链接" : "请输入直播间链接、B站房间号或 m3u8 地址";
    return;
  }
  const room = platformRoom(address);
  const source: LiveSource = { name: name.value.trim() || defaultRoomName(address), url: room?.url ?? address, kind: room ? 'stream' : kind.value };
  if (source.url !== defaultSource.url || source.kind !== defaultSource.kind) {
    const index = custom.value.findIndex(s => s.url === source.url && s.kind === source.kind);
    if (index >= 0) custom.value[index] = source;
    else custom.value.push(source);
  }
  try { localStorage.setItem(storageKey, JSON.stringify(custom.value)); } catch { /* 本次仍可使用。 */ }
  emit("select", source.url === defaultSource.url && source.kind === defaultSource.kind ? defaultSource : source);
  dialog.value?.close();
}
</script>

<template>
  <select class="ui-input source-select" :aria-label="side === 'a' ? '主画面链接' : '数据流链接'" :value="selected" :title="props.url" @change="choose">
    <option v-for="(source, index) in sources" :key="`${source.kind}:${source.url}`" :value="String(index)">
      {{ index === 0 ? platformRoom(source.url)?.name + ' · ' : '' }}{{ source.name }}{{ source.kind === 'web' ? ' · 网页' : '' }}
    </option>
    <option value="add">＋ 添加更多…</option>
    <option v-if="sources.length > 1" value="delete">删除链接…</option>
  </select>
  <Teleport to="body">
    <dialog ref="deleteDialog" class="source-dialog" @click="($event.target === deleteDialog) && deleteDialog?.close()">
      <div class="delete-content">
        <h2>{{ side === 'a' ? '主画面' : '数据流' }} · 删除链接</h2>
        <p>删除正在使用的链接后，会切回默认胡闹P房。</p>
        <ul v-if="sources.length > 1" class="source-list">
          <li v-for="source in sources.slice(1)" :key="`${source.kind}:${source.url}`">
            <div><b>{{ source.name }}</b><small>{{ source.url }}</small></div>
            <button type="button" class="ui-btn small delete-source" :aria-label="`删除 ${source.name}`" @click="removeSource(source)">删除</button>
          </li>
        </ul>
        <p v-else>没有可删除的自定义链接。</p>
        <div class="dialog-actions"><button type="button" class="ui-btn" @click="deleteDialog?.close()">完成</button></div>
      </div>
    </dialog>
    <dialog ref="dialog" class="source-dialog" @click="($event.target === dialog) && dialog?.close()">
      <form @submit.prevent="save">
        <h2>{{ side === 'a' ? '主画面' : '数据流' }} · 添加更多</h2>
        <p>{{ Object.values(platforms).map(platform => platform.name).join('、') }}、央视频、M3U 频道列表或 m3u8 直链。</p>
        <label v-if="side === 'b'">来源类型
          <select v-model="kind" class="ui-input" aria-label="来源类型">
            <option value="stream">直播视频</option><option value="web">数据网页</option>
          </select>
        </label>
        <button v-if="side === 'b'" type="button" class="ui-btn small" @click="fillCosmos">使用 F1 COSMOS 实时数据网页</button>
        <label>名称（选填）<input ref="nameInput" v-model="name" class="ui-input" placeholder="给这个来源起个名字" maxlength="80" /></label>
        <label>链接<input v-model="url" class="ui-input" aria-label="来源链接" :placeholder="kind === 'web' ? 'https://f1cosmos.com/zh/dashboard/live' : '直播间 / m3u / m3u8 链接'" spellcheck="false" required />
          <small v-if="platformRoom(url)">{{ platformRoom(url)?.name }} · {{ platformRoom(url)?.native ? '仅尝试解析视频流' : '支持直播间弹幕' }}</small>
        </label>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="dialog-actions">
          <button type="button" class="ui-btn" @click="dialog?.close()">取消</button>
          <button type="submit" class="ui-btn primary">添加并选择</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.source-select { flex: 1; min-width: 110px; height: 30px; font-size: var(--fs-label); }
.source-dialog { margin: auto; width: min(480px, calc(100vw - 40px)); max-height: calc(100vh - 40px); overflow: auto; padding: 24px; border: 1px solid var(--c-200); border-radius: var(--radius-l); background: var(--surface); color: var(--ink); box-shadow: var(--shadow-paper); }
.source-dialog::backdrop { background: #0009; }
form, label { display: flex; flex-direction: column; gap: 10px; }
form { gap: 18px; }
h2 { font-size: var(--fs-title); }
p { font-size: var(--fs-label); color: var(--ink-3); line-height: 1.6; }
label { font-size: var(--fs-label); font-weight: 700; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 10px; }
.error { color: var(--bad); }
.delete-content { display: flex; flex-direction: column; gap: 18px; }
.source-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
.source-list li { display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--c-200); padding-bottom: 12px; }
.source-list li > div { flex: 1; min-width: 0; }
.source-list b { font-size: var(--fs-body); }
.source-list small { display: block; margin-top: 4px; color: var(--ink-3); overflow-wrap: anywhere; }
.delete-source { color: var(--bad); flex: none; }
</style>
