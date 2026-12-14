<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import { platformRoom } from '../lib/live-platforms.js';
import {
  addFavoriteRoom, defaultRoomName, LiveRoomProbeQueue, normalizeRoomUrl, parseRoomMetadata,
  readRoomLibrary, roomPlatform, writeRoomLibrary,
  type FavoriteRoom, type LiveRoomMetadata, type RoomPlatform,
} from "../lib/live-room-library";

const props = defineProps<{ activeUrls?: { a: string; b: string } }>();
const emit = defineEmits<{ select: [room: { side: "a" | "b"; url: string; name: string }]; count: [count: number] }>();
const library = ref(readRoomLibrary());
const roomInfo = reactive<Record<string, LiveRoomMetadata>>({});
const pendingUrls = reactive(new Set<string>());
const newlyLive = reactive(new Set<string>());
const formOpen = ref(false);
const urlInput = ref<HTMLInputElement>();
const newUrl = ref("");
const newName = ref("");
const formError = ref("");
const notice = ref("");
let mounted = false;
let timer = 0;
let noticeTimer = 0;
const refreshing = computed(() => pendingUrls.size > 0);
const liveCount = computed(() => library.value.rooms.filter(room => roomInfo[room.url]?.live === "live").length);
const platforms: Record<RoomPlatform, string> = { bilibili: "B站", qie: "企鹅", direct: "直播源", other: "网页" };
const roomName = (room: FavoriteRoom) => room.name || roomInfo[room.url]?.anchor || roomInfo[room.url]?.title || defaultRoomName(room.url);
const roomTitle = (room: FavoriteRoom) => {
  const title = roomInfo[room.url]?.title;
  return title && title !== roomName(room) ? title : roomInfo[room.url]?.anchor && roomInfo[room.url]?.anchor !== roomName(room) ? roomInfo[room.url].anchor : defaultRoomName(room.url);
};
const platformName = (room: FavoriteRoom) => platformRoom(room.url)?.name ?? platforms[roomInfo[room.url]?.platform ?? roomPlatform(room.url)];
const isActive = (side: "a" | "b", room: FavoriteRoom) => normalizeRoomUrl(props.activeUrls?.[side]) === room.url;
const statusText = (room: FavoriteRoom) => pendingUrls.has(room.url) ? "检测中" : roomInfo[room.url]?.live === "live" ? "直播中" : roomInfo[room.url]?.live === "offline" ? "未开播" : roomInfo[room.url] ? "状态未知" : "待检测";
const statusTitle = (room: FavoriteRoom) => {
  const info = roomInfo[room.url];
  if (!info) return "尚未检测开播状态";
  const time = new Date(info.checkedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  return `${info.note || statusText(room)} · ${time} 检测`;
};

const probe = new LiveRoomProbeQueue(async (room, signal) => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) controller.abort();
  try {
    const response = await fetch(`/f1/room?url=${encodeURIComponent(room.url)}`, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseRoomMetadata(await response.json(), room);
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}, (room, result) => {
  if (!mounted || !library.value.rooms.some(item => item.url === room.url)) return;
  if (roomInfo[room.url]?.live === "offline" && result.live === "live") newlyLive.add(room.url);
  if (result.live === "offline") newlyLive.delete(room.url);
  roomInfo[room.url] = result;
}, (url, pending) => { if (pending) pendingUrls.add(url); else pendingUrls.delete(url); });

function persist() {
  const saved = writeRoomLibrary(library.value);
  if (!saved) showNotice("收藏暂时无法保存，当前窗口仍可使用");
  return saved;
}
function showNotice(message: string) {
  notice.value = message;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { notice.value = ""; }, 4000);
}
function refreshRooms() {
  if (mounted && !document.hidden) probe.enqueue(library.value.rooms);
}
function hasRoom(url: string) {
  const normalized = normalizeRoomUrl(url);
  return !!normalized && library.value.rooms.some(room => room.url === normalized);
}
function addRoom(input: { url: string; name?: string }): boolean {
  const result = addFavoriteRoom(library.value, input);
  if (result.error || !result.room) { formError.value = result.error ?? "无法添加这个直播间"; formOpen.value = true; return false; }
  library.value = result.library;
  formError.value = "";
  if (!result.added) showNotice("这个直播间已经收藏");
  else if (persist()) showNotice("已加入收藏");
  formOpen.value = false;
  newUrl.value = "";
  newName.value = "";
  if (mounted && library.value.autoDetect && !document.hidden) probe.enqueue([result.room]);
  return true;
}
function removeRoom(room: FavoriteRoom) {
  probe.remove(room.url);
  library.value = { ...library.value, rooms: library.value.rooms.filter(item => item.url !== room.url) };
  delete roomInfo[room.url];
  newlyLive.delete(room.url);
  persist();
}
function selectRoom(side: "a" | "b", room: FavoriteRoom) {
  newlyLive.delete(room.url);
  emit("select", { side, url: room.url, name: roomName(room) });
}
async function toggleForm() {
  formOpen.value = !formOpen.value;
  formError.value = "";
  if (formOpen.value) { await nextTick(); urlInput.value?.focus(); }
}
function onVisibilityChange() {
  if (document.hidden) probe.cancel();
  else if (library.value.autoDetect) refreshRooms();
}
watch(() => library.value.autoDetect, enabled => {
  persist();
  if (enabled) refreshRooms();
  else probe.cancel();
});
watch(() => library.value.rooms.length, count => emit("count", count), { immediate: true });
onMounted(() => {
  mounted = true;
  if (library.value.autoDetect) refreshRooms();
  timer = window.setInterval(() => { if (library.value.autoDetect) refreshRooms(); }, 60000);
  document.addEventListener("visibilitychange", onVisibilityChange);
});
onBeforeUnmount(() => {
  mounted = false;
  probe.dispose();
  window.clearInterval(timer);
  window.clearTimeout(noticeTimer);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});
defineExpose({ addRoom, hasRoom, refresh: refreshRooms });
</script>

<template>
  <aside class="room-library" aria-label="收藏直播间">
    <div class="library-heading">
      <div><span class="library-eyebrow">MY ROOMS</span><h2>收藏直播间 <small>{{ library.rooms.length }}</small></h2></div>
      <button type="button" class="library-icon" :aria-expanded="formOpen" aria-label="添加收藏直播间" title="添加直播间" @click="toggleForm"><Icon :name="formOpen ? 'close' : 'plus'" :size="17" /></button>
    </div>
    <div class="library-detection">
      <label><input v-model="library.autoDetect" type="checkbox" />自动检测开播</label>
      <button type="button" class="library-icon" :disabled="refreshing || !library.rooms.length" aria-label="检测收藏直播间" title="检测开播状态" @click="refreshRooms"><Icon name="refresh" :size="14" :class="{ spinning: refreshing }" /></button>
    </div>
    <form v-if="formOpen" class="add-room-form" @submit.prevent="addRoom({url:newUrl,name:newName})">
      <label>直播间链接<input ref="urlInput" v-model="newUrl" class="ui-input" aria-label="收藏直播间链接" placeholder="房间链接或 B站房间号" spellcheck="false" maxlength="4096" required /></label>
      <label>名称（选填）<input v-model="newName" class="ui-input" aria-label="收藏直播间名称" placeholder="例如：中文解说" maxlength="80" /></label>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <button type="submit" class="ui-btn primary small"><Icon name="star5" :size="14" />收藏直播间</button>
    </form>
    <p v-if="notice" class="library-notice" role="status">{{ notice }}</p>
    <div class="library-summary"><span>{{ liveCount }} 个正在直播</span><span v-if="newlyLive.size" class="new-live" role="status">{{ newlyLive.size }} 个刚开播</span></div>
    <div v-if="!library.rooms.length" class="library-empty"><Icon name="star5" :size="26" /><b>收藏常看的直播间</b><p>点击上方 ＋ 添加，随时切入主画面或数据流。</p></div>
    <ul v-else class="room-list">
      <li v-for="room in library.rooms" :key="room.url" class="room-card" :class="{ 'is-live': roomInfo[room.url]?.live === 'live' }">
        <div class="room-meta"><span class="room-platform">{{ platformName(room) }}</span><span class="room-state" :class="roomInfo[room.url]?.live ?? 'unknown'" :title="statusTitle(room)"><i></i>{{ statusText(room) }}</span><button type="button" class="library-icon remove-room" :aria-label="'取消收藏 ' + roomName(room)" title="取消收藏" @click="removeRoom(room)"><Icon name="close" :size="12" /></button></div>
        <div class="room-title"><b :title="roomName(room)">{{ roomName(room) }}</b><span v-if="newlyLive.has(room.url)" class="new-live">刚开播</span></div>
        <p class="room-description" :title="roomTitle(room)">{{ roomTitle(room) }}</p>
        <div class="room-actions">
          <button type="button" :class="{ selected: isActive('a', room) }" :aria-pressed="isActive('a', room)" :aria-label="'将 ' + roomName(room) + ' 放到主画面'" @click="selectRoom('a', room)"><Icon name="play" :size="12" />主画面</button>
          <button type="button" :class="{ selected: isActive('b', room) }" :aria-pressed="isActive('b', room)" :aria-label="'将 ' + roomName(room) + ' 放到数据流'" @click="selectRoom('b', room)"><Icon name="chart" :size="12" />数据流</button>
        </div>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.room-library { min-width: 0; height: 100%; display: flex; flex-direction: column; overflow: hidden; color: var(--ink); background: var(--surface); padding: 14px 12px; }
.library-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.library-eyebrow { font: 700 9px/1.2 var(--font-latin); letter-spacing: 1.2px; color: var(--ink-3); }
.library-heading h2 { margin-top: 5px; font: 800 14px/1.4 var(--font); }
.library-heading h2 small { margin-left: 4px; font-size: 11px; font-weight: 600; color: var(--ink-3); }
.library-icon { display: grid; place-items: center; flex: none; width: 26px; height: 26px; border: 0; border-radius: 6px; background: transparent; color: var(--ink-3); cursor: pointer; }
.library-icon:hover:not(:disabled) { color: var(--ink); background: var(--c-100); }
.library-icon:disabled { opacity: .4; cursor: default; }
.library-detection { display: flex; justify-content: space-between; align-items: center; margin: 13px 0 3px; padding-top: 10px; border-top: 1px solid var(--c-200); }
.library-detection label { display: flex; align-items: center; gap: 7px; font-size: 11px; color: var(--ink-2); cursor: pointer; }
.library-detection input { width: 13px; height: 13px; accent-color: var(--c-500); }
.library-summary { display: flex; justify-content: space-between; align-items: center; gap: 5px; margin-bottom: 12px; font-size: 10px; color: var(--ink-3); }
.new-live { flex: none; font-size: 10px; color: var(--ok); font-weight: 700; }
.room-list { list-style: none; display: flex; flex-direction: column; gap: 9px; min-height: 0; flex: 1; margin: 0; padding: 0 2px 2px 0; overflow: auto; }
.room-card { flex: none; padding: 11px 10px; border: 1px solid var(--c-200); border-radius: 10px; background: color-mix(in srgb, var(--surface) 80%, var(--c-50)); }
.room-card.is-live { border-color: color-mix(in srgb, var(--ok) 30%, var(--c-200)); }
.room-meta { display: flex; align-items: center; gap: 6px; margin-bottom: 7px; }
.room-platform { padding: 2px 5px; border-radius: 4px; background: var(--c-100); color: var(--ink-2); font-size: 9px; line-height: 1.3; }
.room-state { display: flex; align-items: center; gap: 4px; color: var(--ink-3); font-size: 10px; }
.room-state i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.room-state.live { color: var(--ok); }
.remove-room { margin-left: auto; width: 20px; height: 20px; }
.room-title { display: flex; align-items: center; gap: 6px; }
.room-title b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 800; }
.room-description { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 4px 0 11px; font-size: 10px; color: var(--ink-3); }
.room-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.room-actions button { display: flex; align-items: center; justify-content: center; gap: 5px; height: 27px; padding: 0 5px; border: 1px solid var(--c-200); border-radius: 6px; background: var(--surface); color: var(--ink-2); font-size: 10px; font-weight: 700; cursor: pointer; }
.room-actions button:hover, .room-actions button.selected { color: var(--c-700); border-color: var(--c-400); background: var(--c-100); }
.library-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 150px; padding: 20px 8px; text-align: center; color: var(--ink-3); }
.library-empty > .icon { color: var(--c-400); }
.library-empty b { color: var(--ink-2); font-size: 12px; }
.library-empty p { font-size: 11px; line-height: 1.7; }
.add-room-form { display: flex; flex-direction: column; gap: 9px; flex: none; margin: 7px 0 12px; padding: 10px; border-radius: 9px; background: var(--c-50); border: 1px solid var(--c-200); }
.add-room-form label { display: flex; flex-direction: column; gap: 5px; font-size: 10px; color: var(--ink-2); }
.add-room-form .ui-input { width: 100%; min-width: 0; height: 29px; font-size: 11px; padding: 0 8px; }
.add-room-form .ui-btn { width: 100%; font-size: 11px; }
.form-error { font-size: 10px; line-height: 1.5; color: var(--bad); }
.library-notice { margin: 6px 0 10px; font-size: 10px; line-height: 1.5; color: var(--ink-2); }
.spinning { animation: room-refresh-spin 1s linear infinite; }
@keyframes room-refresh-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinning { animation: none; } }
</style>
