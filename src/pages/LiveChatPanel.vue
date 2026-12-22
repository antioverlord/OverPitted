<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { DanmakuMessage } from '../lib/live-danmaku-timeline';
import { platformRoom } from '../lib/live-platforms.js';
import { splitEmoteText } from '../lib/live-emotes.js';
import Icon from '../ui/Icon.vue';
import LivePlatformChat from './LivePlatformChat.vue';

type Side = 'a' | 'b';
const props = defineProps<{
  sources: { side: Side; url: string; label: string; platform?: string; icon: string }[];
  messages: DanmakuMessage[]; status: string; suspended?: boolean; compact?: boolean; drawer?: boolean;
}>();
const side = defineModel<Side>({ required: true });
const emit = defineEmits<{ reconnect: []; toggleChat: [] }>();
const source = computed(() => props.sources.find(item => item.side === side.value));
const room = computed(() => platformRoom(source.value?.url || ''));
const url = computed(() => room.value && !room.value.native ? room.value.url : '');
const bridge = window.ovp?.rooms;
const log = ref<HTMLElement>();
const editor = ref<HTMLInputElement>();
const scan = ref<HTMLElement>();
const drafts = ref<Record<string,string>>({});
const draft = computed({ get: () => drafts.value[url.value] ?? '', set: text => { drafts.value[url.value] = text; } });
const sending = ref(false);
const notice = ref('');
const faces = ref(false);
const behind = ref(false);
const account = ref<'unknown' | 'guest' | 'ready'>('unknown');
const login = ref<'closed' | 'loading' | 'scan' | 'error'>('closed');
const qrImage = ref('');
type RoomBridge = NonNullable<NonNullable<Window['ovp']>['rooms']>;
type EmoteCatalog = Awaited<ReturnType<RoomBridge['emotes']>>;
type RoomEmote = EmoteCatalog['packages'][number]['emotes'][number];
const emotePackages = ref<EmoteCatalog['packages']>([]);
const emoteGroup = ref(0);
const emoteLoading = ref(false);
const emoteNotice = ref('');
const stickerDrafts = ref<Record<string, RoomEmote | undefined>>({});
const sticker = computed({ get: () => stickerDrafts.value[url.value], set: value => { stickerDrafts.value[url.value] = value; } });
const activeEmotes = computed(() => emotePackages.value[emoteGroup.value]);
const emoteSource = (url: string) => `/f1/live-emote?url=${encodeURIComponent(url)}`;
const nameColors = ['#3588bc','#9961b4','#168e81','#c67228','#7972c7'];
function latest() {
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
  behind.value = false;
}
function onScroll() {
  const el = log.value!;
  behind.value = el.scrollHeight - el.scrollTop - el.clientHeight > 28;
}
watch(() => props.messages, () => { if (!behind.value) latest(); }, { flush:'post' });
function addFace(face: RoomEmote) {
  if (!face.unlocked) return;
  if (!activeEmotes.value?.inline) {
    if (!face.unique) return;
    sticker.value = face;
    faces.value = false;
    return;
  }
  const input = editor.value!;
  const start = input.selectionStart ?? draft.value.length;
  const end = input.selectionEnd ?? start;
  const text = draft.value.slice(0,start) + face.text + draft.value.slice(end);
  if (text.length > 200) return;
  draft.value = text;
  faces.value = false;
  nextTick(() => { input.focus(); input.setSelectionRange(start + face.text.length, start + face.text.length); });
}
async function toggleFaces() {
  faces.value = !faces.value;
  if (!faces.value || !bridge || room.value?.id !== 'bilibili') return;
  emotePackages.value = [];
  emoteNotice.value = '';
  emoteLoading.value = true;
  const target = url.value;
  const id = await open();
  if (!id || id !== current || target !== url.value) { emoteLoading.value = false; return; }
  const result = await bridge.emotes(id, target).catch(() => ({ status: 'unavailable', packages: [] } as EmoteCatalog));
  if (id !== current || target !== url.value) return;
  emoteLoading.value = false;
  emotePackages.value = result.packages;
  emoteGroup.value = 0;
  emoteNotice.value = result.status === 'login' ? '登录B站后可读取房间表情' : result.status !== 'ready' ? '房间表情暂时无法加载' : result.packages.length ? '' : '此房间暂无可用表情';
}

let current = '';
let timer = 0;
let previousBounds = '';
let frame = 0;
function release() {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  if (current) bridge?.close('chat', current);
  current = previousBounds = '';
  login.value = 'closed';
  qrImage.value = '';
}
const unsubscribe = bridge?.onError(id => {
  if (current !== id) return;
  const visible = login.value !== 'closed';
  release();
  if (visible) login.value = 'error';
  sending.value = false;
  account.value = 'unknown';
  notice.value = '平台暂时无法连接，请重试';
});
watch(url, () => {
  release();
  account.value = 'unknown';
  faces.value = behind.value = sending.value = false;
  emotePackages.value = [];
  emoteLoading.value = false;
  notice.value = '';
  nextTick(latest);
});
watch(() => props.suspended, value => {
  if (!value) return;
  if (sending.value) notice.value = '发送未确认，草稿已保留';
  release();
  sending.value = false;
  faces.value = false;
  emoteLoading.value = false;
});
onBeforeUnmount(() => { release(); unsubscribe?.(); });
async function open() {
  if (!bridge || !url.value) return '';
  if (current) return current;
  const id = current = crypto.randomUUID();
  const ok = await bridge.open('chat', id, url.value).catch(() => false);
  if (id !== current) return '';
  if (!ok) { current = ''; return ''; }
  return id;
}
function positionScan(id: string) {
  if (!bridge || id !== current || !scan.value || login.value !== 'scan') return;
  const { x, y, width, height } = scan.value.getBoundingClientRect();
  const shown = !document.hidden && document.elementFromPoint(x + width / 2, y + height / 2) === scan.value;
  const key = shown ? [x,y,width,height].map(Math.round).join(',') : 'hidden';
  if (previousBounds !== key) {
    previousBounds = key;
    bridge.bounds('chat', id, shown ? { x,y,width,height } : null);
  }
  frame = requestAnimationFrame(() => positionScan(id));
}
async function checkLogin(id: string) {
  const state = await bridge?.state(id).catch(() => 'unavailable');
  if (id !== current) return;
  if (state === 'ready') {
    account.value = 'ready';
    notice.value = '已登录';
    release();
    editor.value?.focus();
  } else if (state === 'expired' || state === 'unavailable') {
    release();
    login.value = 'error';
    notice.value = state === 'expired' ? '二维码已过期，请刷新后重试' : '登录状态未确认，请刷新二维码';
  } else timer = window.setTimeout(() => checkLogin(id), 1500);
}
async function signIn() {
  if (!bridge || !url.value || sending.value || props.suspended) return;
  release();
  faces.value = false;
  login.value = 'loading';
  const id = await open();
  if (login.value !== 'loading') return;
  if (!id) { login.value = 'error'; return; }
  const result = await bridge.login(id, url.value).catch(() => 'unavailable');
  if (id !== current) return;
  if (result === 'ready') { account.value = 'ready'; release(); notice.value = '已登录'; return; }
  if (result.startsWith('data:image/png;base64,')) {
    qrImage.value = result;
    login.value = 'scan';
    void checkLogin(id);
    return;
  }
  if (result !== 'opened') { login.value = 'error'; return; }
  login.value = 'scan';
  await nextTick();
  if (!qrImage.value) positionScan(id);
  void checkLogin(id);
}
async function send() {
  const sentSticker = sticker.value;
  const text = sentSticker?.unique || draft.value.trim();
  if (!bridge || !url.value || !text || sending.value || props.suspended || login.value !== 'closed') return;
  const target = url.value;
  faces.value = false;
  sending.value = true;
  notice.value = '正在提交…';
  const id = await open();
  if (target !== url.value) { sending.value = false; return; }
  if (!id || id !== current) {
    sending.value = false;
    notice.value = '平台暂时无法连接，草稿已保留';
    return;
  }
  const result = id ? await bridge.send(id, target, text, sentSticker?.unique).catch(() => 'unavailable') : 'unavailable';
  if (target !== url.value || id !== current) return;
  sending.value = false;
  if (result === 'submitted') {
    if (sentSticker) sticker.value = undefined;
    else draft.value = '';
    account.value = 'ready';
    notice.value = '已提交，以上屏为准';
    await nextTick();
    editor.value?.focus();
  } else if (result === 'login') {
    account.value = 'guest';
    notice.value = '登录后可继续发送';
    void signIn();
  } else {
    notice.value = result === 'blocked' ? '平台暂未接受，请检查发言限制' : '发送未确认，草稿已保留';
    release();
  }
}
function onEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  void send();
}
function escape(event: KeyboardEvent) {
  if (login.value !== 'closed') release();
  else if (faces.value) faces.value = false;
  else if (props.drawer) emit('toggleChat');
  else if (props.compact) editor.value?.blur();
  else return;
  event.stopPropagation();
}
watch(() => props.compact, compact => { if (!compact && !behind.value) nextTick(latest); });
defineExpose({ focusEditor: () => editor.value?.focus() });
</script>

<template>
  <aside class="chat" :class="{ compact, drawer }" aria-label="直播间弹幕" @keydown.esc="escape">
    <header><h2>实时弹幕</h2>
      <button v-if="url && bridge" class="login" :disabled="sending" @click="signIn">{{ account === 'ready' ? '已登录' : '扫码登录' }}</button>
      <button v-if="drawer" aria-label="收起聊天室" @click="emit('toggleChat')"><Icon name="close" :size="18" /></button>
    </header>
    <div class="sources" aria-label="弹幕平台">
      <button v-for="item in sources" :key="item.side" :aria-pressed="side === item.side" :disabled="sending" :title="item.label" @click="side = item.side">
        <img v-if="item.icon" :src="item.icon" alt="" />{{ item.platform || '无平台' }}
        <b>{{ item.side === 'a' ? '主' : '副' }}</b>
      </button>
    </div>
    <div class="channel"><span :title="source?.label">{{ source?.label }}</span>
      <button v-if="url" title="重连弹幕" aria-label="重连弹幕" @click="emit('reconnect')"><Icon name="refresh" :size="14" /></button>
    </div>
    <LivePlatformChat v-if="room?.embeddedChat" :url="room.url" :name="room.name" :suspended="suspended" />
    <template v-else>
    <div ref="log" class="messages" role="log" @scroll="onScroll">
      <div v-if="!messages.length" class="empty"><Icon name="chat" :size="26" />{{ !url ? '此来源暂不支持弹幕' : status.includes('已连接') ? '还没有人发言' : status }}</div>
      <p v-for="m in messages" :key="m.id"><b :style="{color:nameColors[(m.user?.charCodeAt(0) || 0) % nameColors.length]}">{{ m.user || '观众' }}</b><template v-for="(part,index) in splitEmoteText(m.text,m.emotes)" :key="index"><img v-if="part.url" class="message-emote" :class="{large:m.emoteKind === 'image'}" :src="emoteSource(part.url)" :alt="part.text" :title="part.text" /><template v-else>{{ part.text }}</template></template></p>
    </div>
    <div class="composer">
      <button v-if="behind && !compact" class="latest" @click="latest"><Icon name="down" :size="14" />最新消息</button>
      <div v-show="!compact || notice" class="meta"><i :class="{connected:url && status.includes('已连接')}"/><span role="status" :title="notice || status">{{ notice || (url ? status : '未关联直播间') }}</span>
      </div>
      <div v-if="faces" class="faces" role="dialog" aria-label="房间表情">
        <div class="face-head"><b>B站房间表情</b><button title="刷新表情" aria-label="刷新表情" :disabled="emoteLoading" @click="faces = false; toggleFaces()"><Icon name="refresh" :size="14" /></button><button title="关闭表情" aria-label="关闭表情" @click="faces = false"><Icon name="close" :size="14" /></button></div>
        <p v-if="emoteLoading || emoteNotice" class="face-notice" role="status">{{ emoteLoading ? '正在读取房间表情…' : emoteNotice }}</p>
        <button v-if="emoteNotice.includes('登录')" @click="signIn">扫码登录</button>
        <div v-if="emotePackages.length" class="face-tabs" role="tablist" aria-label="表情分组"><button v-for="(group,index) in emotePackages" :key="index" role="tab" :aria-selected="emoteGroup === index" @click="emoteGroup = index">{{ group.name }}</button></div>
        <div v-if="activeEmotes" class="face-grid" :class="{large:!activeEmotes.inline}" role="tabpanel" :aria-label="activeEmotes.name"><button v-for="(face,index) in activeEmotes.emotes" :key="index" :disabled="!face.unlocked || (!activeEmotes.inline && !face.unique)"
          :title="face.text + (!face.unlocked ? (face.level ? `（需粉丝勋章 ${face.level} 级）` : '（未解锁）') : '')" :aria-label="face.text" @click="addFace(face)"><img :src="emoteSource(face.url)" :alt="face.text" /><Icon v-if="!face.unlocked" name="lock" :size="11" /></button></div>
      </div>
      <div v-if="sticker" class="selected-emote"><img :src="emoteSource(sticker.url)" :alt="sticker.text" /><span>{{ sticker.text }}</span><button title="移除表情" aria-label="移除表情" @click="sticker = undefined"><Icon name="close" :size="14" /></button></div>
      <div class="entry">
        <button v-if="compact" class="destination" :disabled="sending" title="切换弹幕来源" @click="emit('toggleChat')">{{ room?.name }}</button>
        <input ref="editor" v-model="draft" aria-label="弹幕内容" autocomplete="off" maxlength="200" :disabled="!url || !bridge || sending || !!sticker"
        :placeholder="!url ? '当前来源无法发送' : !bridge ? '桌面版可发送弹幕' : compact ? '发条弹幕吧，回车发送' : `发到${room?.name}…`" @input="notice = ''" @focus="faces = false" @keydown.enter="onEnter" />
        <button v-if="room?.id === 'bilibili'" :disabled="!bridge || sending" title="房间表情" aria-label="房间表情" :aria-expanded="faces" @click="toggleFaces"><Icon name="smile" :size="20" /></button>
        <button class="send" :disabled="!bridge || !url || (!draft.trim() && !sticker) || sending" @click="send">发送</button></div>
    </div>
    </template>
    <div v-if="login !== 'closed'" class="account" role="dialog" aria-label="扫码登录" @click.self="release">
      <section><header><h2>{{ room?.name }}登录</h2><button title="关闭登录" aria-label="关闭登录" @click="release"><Icon name="close" /></button></header>
        <div ref="scan" class="scan">
          <img v-if="qrImage" :src="qrImage" alt="B站扫码登录二维码" />
          <template v-else>{{ login === 'loading' ? '正在获取二维码…' : login === 'error' ? '暂时无法获取二维码' : '' }}</template>
        </div>
        <p>{{ room?.id === 'bilibili' ? '使用哔哩哔哩客户端扫码' : '使用企鹅体育客户端扫码' }}</p>
        <button :disabled="login === 'loading'" @click="signIn"><Icon name="refresh" :size="14" />刷新二维码</button>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.chat { flex:0 0 clamp(260px,23vw,348px); min-height:0; display:flex; flex-direction:column; position:relative; overflow:hidden; background:var(--surface); color:var(--ink); font-size:12px; }
.chat:not(.compact,.drawer) { border-radius:14px; border:1px solid var(--c-100); box-shadow:0 2px 9px #10132206; }
button,header,.meta,.channel,.entry,.sources { display:flex;align-items:center;gap:7px; }
button { justify-content:center; color:inherit; border:0; background:none; cursor:pointer; padding:5px; font-size:12px; border-radius:6px; }
button:hover:not(:disabled) { color:var(--c-600);background:var(--c-50); }
button:disabled { opacity:.55;cursor:default; }
header { padding:0 16px; height:56px; flex:none; }
h2 { font-size:16px; flex:1; display:flex; align-items:center; gap:9px; }
.chat > header h2::before { content:''; width:4px; height:16px; background:var(--c-500); border-radius:3px; }
.login { color:var(--c-600); font-weight:700; padding:6px 9px; background:var(--c-50); border-radius:7px; }
.sources { flex:none; padding:0 14px; gap:12px; border-bottom:1px solid var(--c-100); }
.sources button { flex:1; min-width:0; height:38px; padding:0 0 6px; gap:5px; white-space:nowrap; color:var(--ink-3); border-radius:0; border-bottom:2px solid transparent; }
.sources img { width:17px; height:17px; object-fit:cover; object-position:left; border-radius:4px; }
.sources b { font-size:10px; font-weight:500; background:var(--c-100); color:var(--ink-2); line-height:16px; width:16px; border-radius:4px; }
.sources [aria-pressed=true] { border-color:var(--c-500); color:var(--ink); font-weight:700; }
.channel,.meta { color:var(--ink-3);font-size:12px; }
.channel { padding:7px 16px; background:var(--c-50); }
.channel span,.meta span { flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis; }
.messages { flex:1; min-height:0; overflow:auto; padding:8px 14px; scrollbar-width:thin; overflow-wrap:anywhere; user-select:text; }
.messages p { font-size:13px;line-height:1.75;padding:5px 0; }
.messages b { margin-right:8px;font-size:12px; }
.message-emote { display:inline-block; width:auto; height:25px; max-width:100%; object-fit:contain; vertical-align:middle; }
.message-emote.large { height:58px; }
.empty,.account,.account section,.scan { display:grid;place-items:center;align-content:center;gap:10px; }
.empty { height:100%;color:var(--ink-3);text-align:center;gap:14px; }
.empty .icon { opacity:.6; }
.composer { position:relative;flex:none;padding:10px 14px 14px;border-top:1px solid var(--c-100); }
.meta { margin:0 0 10px; font-size:11px; }
.meta i { width:6px;height:6px;background:var(--ink-3);border-radius:50%; }
.meta .connected { background:var(--ok); }
.meta button { height:26px; }
.entry { border:1px solid var(--c-200);border-radius:10px;padding:5px;background:var(--c-50); }
.entry:focus-within { border-color:var(--c-500); }
input { flex:1;min-width:0;padding:0 5px;border:0;outline:0;font-size:13px;background:none;color:inherit; }
.send,.send:hover:not(:disabled) { background:var(--c-500);color:var(--on-accent);width:54px;height:32px;font-weight:800; }
.faces,.latest { position:absolute;bottom:100%;background:var(--surface);box-shadow:0 4px 24px #0002;border:1px solid var(--c-100); }
.latest { left:50%;transform:translateX(-50%);padding:6px 10px; }
.faces { right:8px;left:8px;display:flex;flex-direction:column;max-height:320px;padding:8px;border-radius:8px; }
.face-head,.face-tabs,.selected-emote { display:flex;align-items:center;gap:5px; }
.face-head b { flex:1; }
.face-tabs { flex:none;overflow:auto;border-bottom:1px solid var(--c-100); }
.face-tabs button { white-space:nowrap;font-size:11px; }
.face-tabs [aria-selected=true] { color:var(--c-600);background:var(--c-50); }
.face-grid { overflow:auto;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));padding:7px 0; }
.face-grid.large { grid-template-columns:repeat(3,minmax(0,1fr)); }
.face-grid button { position:relative;aspect-ratio:1;min-width:0;padding:6px; }
.face-grid img { width:100%;height:100%;object-fit:contain; }
.face-grid .icon { position:absolute;bottom:1px;right:1px;background:var(--surface); }
.face-notice { padding:16px 6px;text-align:center;color:var(--ink-3);line-height:1.7; }
.selected-emote { padding-bottom:6px; }
.selected-emote img { width:40px;height:40px;object-fit:contain; }
.selected-emote span { flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.account { position:absolute;inset:0;background:#0005;z-index:6; }
.account section { background:var(--surface);padding:0 10px 15px;border-radius:8px;gap:8px; }
.account header { width:100%;padding:0 4px; }
.scan { width:200px;height:200px;background:white;color:#54494a;border-radius:4px; }
.scan img { width:180px;height:180px; }
.account p { color:var(--ink-2); }
.drawer { position:absolute; z-index:5; top:64px; right:14px; bottom:66px; width:min(330px,calc(100% - 28px)); border:0; border-radius:12px; box-shadow:0 8px 36px #0005; }
.compact { position:absolute; z-index:4; inset:0; pointer-events:none; background:none; border:none; align-items:center; justify-content:flex-end; padding-bottom:62px; }
.compact > header,.compact > .channel,.compact > .sources,.compact > .messages { display:none; }
.compact .composer,.compact .account { pointer-events:auto; }
.compact .composer { width:min(440px,90%); border:0; padding:0; }
@media (min-width:1200px) {
  .compact { padding-bottom:6px; }
}
.compact .entry { color:#fff; border:1px solid #ffffff42; border-radius:10px; background:#121418dc; backdrop-filter:blur(12px); padding:5px; box-shadow:0 4px 18px #0003; }
.compact .entry:focus-within { border-color:#ffffffa6; }
.compact input::placeholder { color:#ffffffa8; }
.compact .destination { border-right:1px solid #ffffff38; padding:0 10px; border-radius:0; color:#eee; }
.compact .entry button:not(.send):hover { background:#ffffff18; color:white; }
.compact .meta,.compact .selected-emote { width:fit-content; max-width:100%; margin:0 auto 6px; padding:5px 10px; background:#111a; color:white; border-radius:7px; }
.compact .faces { max-height:min(320px,calc(100vh - 190px)); bottom:calc(100% + 6px); }
.account { overflow:auto; }
</style>
