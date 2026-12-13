<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = withDefaults(defineProps<{
  phase: 'box' | 'unboxing' | 'select';
  opened: number;
  reduced?: boolean;
}>(), { reduced: false });
const emit = defineEmits<{ open: []; take: [] }>();
const openedCount = computed(() => Math.min(10, Math.max(0, Math.floor(props.opened) || 0)));
const remaining = computed(() => 10 - openedCount.value);
const pending = ref(false);
watch(() => [props.phase, props.opened], () => { pending.value = false; });
function openBox() {
  if (props.phase !== 'box' || pending.value) return;
  pending.value = true;
  emit('open');
}
function takePack() {
  if (props.phase !== 'select' || !remaining.value || pending.value) return;
  pending.value = true;
  emit('take');
}
</script>

<template>
  <section class="booster-scene" :class="[`box-${phase}`, { reduced }]" data-testid="gacha-box" :data-opened="openedCount" aria-label="十包收藏盒">
    <div class="box-intro">
      <span class="box-eyebrow">THE PADDOCK BOX</span>
      <h3>{{ phase === 'box' ? '十包惊喜，慢慢拆。' : phase === 'unboxing' ? '打开你的围场收藏' : remaining ? '下一包，藏着谁？' : '整盒惊喜，收入收藏。' }}</h3>
      <p aria-live="polite">{{ phase === 'box' ? '打开盒盖，取出第一包' : phase === 'unboxing' ? '十包卡片，已经准备就绪' : `已拆 ${openedCount} 包 · 还剩 ${remaining} 包` }}</p>
    </div>

    <div class="box-stage">
      <span class="box-ground" aria-hidden="true"></span>
      <div class="booster-box">
        <div class="box-tray">
          <div class="tray-inner">
            <div v-for="n in 10" :key="n" class="pack-slot" :class="{ empty: n <= openedCount, next: n === openedCount + 1 }" :style="{ '--slot': n - 1 }">
              <span v-if="n <= openedCount" class="empty-slot" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m5 12 4 4L19 6" /></svg><small>{{ String(n).padStart(2, '0') }}</small></span>
              <button v-else class="box-pack" :class="{ 'next-pack': n === openedCount + 1 }" :disabled="phase !== 'select' || n !== openedCount + 1 || pending" :aria-label="n === openedCount + 1 ? `取出第 ${n} 包` : `第 ${n} 包，尚未取出`" :data-testid="n === openedCount + 1 ? 'gacha-take-pack' : undefined" @click="takePack">
                <span class="mini-seal" aria-hidden="true"></span>
                <span class="mini-brand" aria-hidden="true">OP<span>PADDOCK</span></span>
                <img src="/branding/overpitted-tire.svg" alt="" draggable="false" />
                <span class="mini-number" aria-hidden="true">{{ String(n).padStart(2, '0') }}<small>10 CARDS</small></span>
                <span class="mini-seal bottom-seal" aria-hidden="true"></span>
              </button>
            </div>
          </div>
          <span class="tray-lip" aria-hidden="true"><b>OVERPITTED</b><span>10 PACKS / 一盒十包</span><i></i></span>
          <span class="tray-side" aria-hidden="true"></span>
        </div>

        <div class="box-lid" :aria-hidden="phase !== 'box'">
          <div class="lid-inside" aria-hidden="true"><span>GOOD THINGS COME IN PACKS.</span><b>PADDOCK COLLECTION</b></div>
          <div class="lid-face">
            <span class="lid-grain" aria-hidden="true"></span>
            <span class="lid-topline"><b>OVERPITTED</b><span>DIGITAL COLLECTION / 01</span></span>
            <span class="lid-copy"><small>FORMULA COLLECTION</small><strong>A BOX OF<br /><em>WONDERS.</em></strong><span>属于你的围场收藏</span></span>
            <img class="lid-emblem" src="/branding/overpitted-tire.svg" alt="" draggable="false" />
            <span class="lid-footer"><b>10 <span>PACKS</span></b><small>每包 10 张 · 一盒十包</small><span class="lid-checkers" aria-hidden="true"></span></span>
          </div>
          <button v-if="phase === 'box'" class="open-lid" data-testid="gacha-box-open" :disabled="pending" aria-label="打开收藏盒" @click="openBox"><span>打开盒子 <b>↗</b></span></button>
        </div>
      </div>
    </div>

    <div class="box-action">
      <template v-if="phase === 'select' && remaining">
        <button class="take-button" data-testid="gacha-take-next" :disabled="pending" @click="takePack">取出第 {{ openedCount + 1 }} 包 <span>→</span></button>
        <small>每次一包，慢慢揭晓</small>
      </template>
      <span v-else-if="phase === 'box'" class="box-bottom-note">10 PACKS <i></i> 100 CARDS <i></i> YOUR COLLECTION</span>
      <span v-else-if="phase === 'unboxing'" class="box-bottom-note">美好的事情，正在打开</span>
    </div>
  </section>
</template>

<style scoped>
.booster-scene { --box-blue:#2948ef; --box-deep:#1932b4; --box-cream:#f6f5e9; position:relative; isolation:isolate; display:flex; flex:1; min-height:0; flex-direction:column; align-items:center; justify-content:center; gap:18px; padding:16px 24px 24px; box-sizing:border-box; overflow:auto; color:var(--ink,#252934); }
.booster-scene::before { content:''; position:absolute; z-index:-1; inset:0; pointer-events:none; background:radial-gradient(ellipse at 50% 56%,#dce4ff38,transparent 58%); }
.box-intro { flex:none; text-align:center; }
.box-eyebrow { color:var(--ink-3,#737985); font:700 9px/1.5 var(--font-latin,sans-serif); letter-spacing:.25em; }
.box-intro h3 { margin:10px 0 7px; color:var(--ink,#252934); font-size:clamp(19px,2.4vw,27px); font-weight:650; letter-spacing:.025em; }
.box-intro p { margin:0; color:var(--ink-3,#737985); font-size:11px; line-height:1.6; }
.box-stage { position:relative; width:min(520px,72vw); aspect-ratio:1.48; flex:none; display:grid; place-items:center; perspective:1100px; margin:14px 0 10px; }
.box-ground { position:absolute; width:94%; height:24%; bottom:-3%; left:6%; border-radius:50%; background:#25357227; filter:blur(20px); transform:rotate(-4deg); transition:opacity .6s; }
.booster-box { position:relative; width:100%; height:78%; transform:rotateX(22deg) rotateZ(-5deg); transform-style:preserve-3d; transition:transform 900ms cubic-bezier(.22,.7,.2,1); }
.box-tray { position:absolute; inset:0; border-radius:5px; background:#e2e0d7; border:1px solid #d5d4cb; padding:14px 14px 16px; box-sizing:border-box; box-shadow:inset 0 4px 12px #292d3a25,3px 8px 0 #c4c6bf,7px 15px 3px #8f99b138,12px 25px 35px #1f315a1c; }
.tray-inner { position:relative; display:grid; height:100%; grid-template-columns:repeat(5,minmax(0,1fr)); grid-template-rows:repeat(2,minmax(0,1fr)); gap:8px 10px; padding:8px; border-radius:3px; background:linear-gradient(130deg,#d9dbd1,#eeeee6); box-shadow:inset 0 0 0 1px #78818d20,inset 0 4px 8px #717b8b21; box-sizing:border-box; }
.pack-slot { position:relative; min-width:0; min-height:0; border-radius:3px; background:#d0d5cf; box-shadow:inset 1px 3px 5px #69738526; }
.box-pack { position:absolute; inset:-3px 1px 1px; display:block; appearance:none; padding:0; border:0; border-radius:1px; color:#f8f6e8; background:linear-gradient(105deg,#324be8,#2c4bf7 29%,#1733ca 65%,#3354f4); box-shadow:1px 3px 2px #14288c38,3px 5px 5px #14224d45,inset 1px 0 #e7efff85,inset -2px 0 #142e9d; transform:rotate(calc((var(--slot) - 4.5) * .32deg)); transition:transform 260ms,filter 260ms,box-shadow 260ms; cursor:pointer; }
.box-pack::before { content:''; position:absolute; inset:0; pointer-events:none; background:linear-gradient(115deg,transparent 20%,#fff2 35%,transparent 42% 65%,#fff1 78%,transparent 84%); }
.box-pack:disabled { opacity:1; cursor:default; }
.box-select .next-pack { box-shadow:1px 3px 2px #14288c38,3px 5px 5px #14224d45,inset 1px 0 #e7efff85,0 0 0 2px #b3c2ff; animation:next-pack-rise 2.8s ease-in-out infinite; }
.box-select .next-pack:hover { transform:translateY(-13px) rotate(2deg) scale(1.055); filter:brightness(1.08); animation:none; }
.box-pack:focus-visible { outline:3px solid #e8ba42; outline-offset:4px; transform:translateY(-10px); animation:none; }
.mini-seal { position:absolute; top:0; left:-2px; right:-2px; height:7%; background:repeating-linear-gradient(90deg,#172eae 0 1px,#5672ff 1px 2px,#2c46d9 2px 4px); box-shadow:0 1px 1px #142b9a65; clip-path:polygon(0 10%,6% 0,14% 10%,22% 0,30% 10%,38% 0,46% 10%,54% 0,62% 10%,70% 0,78% 10%,86% 0,94% 10%,100% 0,100% 100%,0 100%); }
.bottom-seal { top:auto; bottom:0; rotate:180deg; }
.mini-brand { position:absolute; top:13%; left:11%; display:flex; gap:4px; align-items:center; font:900 11px/1 var(--font-latin,sans-serif); letter-spacing:-.06em; }
.mini-brand>span { font:600 4px/1 sans-serif; letter-spacing:.12em; opacity:.8; }
.box-pack img { position:absolute; top:28%; left:22%; width:56%; height:45%; object-fit:contain; filter:drop-shadow(1px 3px 2px #0e217a55); }
.mini-number { position:absolute; bottom:13%; left:11%; right:11%; display:flex; align-items:center; justify-content:space-between; gap:3px; font:700 8px/1 var(--font-latin,sans-serif); }
.mini-number small { font:600 3px/1.4 sans-serif; max-width:32px; text-align:right; letter-spacing:.1em; }
.empty-slot { height:100%; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:6px; color:#87928d; }
.empty-slot svg { width:20px; stroke:currentColor; stroke-width:1.5; stroke-linecap:round; stroke-linejoin:round; }
.empty-slot small { font:600 8px var(--font-latin,sans-serif); letter-spacing:.15em; }
.tray-lip { position:absolute; top:calc(100% - 9px); height:35px; left:-1px; right:-1px; display:flex; align-items:center; justify-content:space-between; gap:10px; padding:0 19px; color:var(--box-cream); border-radius:0 0 4px 4px; background:linear-gradient(#2c49e1,#1833b5); transform:translateZ(1px); box-shadow:inset 0 1px #8297ff,0 3px 2px #0a1e8638; }
.tray-lip b { font:800 9px var(--font-latin,sans-serif); letter-spacing:.08em; }
.tray-lip>span { margin-left:auto; font:600 7px var(--font-latin,sans-serif); letter-spacing:.08em; }
.tray-lip i { width:19px; height:10px; background:conic-gradient(#f6f5e9 25%,transparent 0 50%,#f6f5e9 0 75%,transparent 0) 0 0/6px 6px; opacity:.7; }
.tray-side { position:absolute; top:8px; left:100%; width:7px; bottom:-16px; background:linear-gradient(90deg,#14299c,#4860d4); transform:skewY(43deg); transform-origin:0 0; border-radius:0 4px 3px 0; }
.box-lid { position:absolute; z-index:5; inset:-2px -3px -4px; transform-style:preserve-3d; transform-origin:50% 0; transform:translateZ(8px); transition:transform 900ms cubic-bezier(.3,.15,.22,1); border-radius:5px; }
.lid-face,.lid-inside { position:absolute; inset:0; border-radius:5px; backface-visibility:hidden; overflow:hidden; }
.lid-face { color:var(--box-cream); background:linear-gradient(125deg,#2c4bf4,#2340d9 65%,#3d59f4); box-shadow:inset 0 1px #ffffff90,inset 1px 0 #91a1ff,2px 7px 0 #1c33ad,5px 10px 2px #0e227750,8px 15px 20px #0f25632b; }
.lid-grain { position:absolute; inset:0; opacity:.4; background:repeating-linear-gradient(122deg,transparent 0 3px,#ffffff05 3px 4px),linear-gradient(112deg,transparent 28%,#ffffff18 38%,transparent 47%); }
.lid-face::after { content:''; position:absolute; width:70%; aspect-ratio:1; top:-52%; right:-32%; border:1px solid #dce5ff55; border-radius:50%; box-shadow:0 0 0 22px #ced8ff08,0 0 0 44px #ced8ff08; }
.lid-topline { position:absolute; top:9%; left:7%; right:7%; display:flex; align-items:center; justify-content:space-between; gap:12px; }
.lid-topline b { font:850 clamp(10px,1.3vw,13px)/1 var(--font-latin,sans-serif); letter-spacing:.055em; }
.lid-topline>span { font:600 5px/1 sans-serif; letter-spacing:.14em; opacity:.75; }
.lid-copy { position:absolute; top:28%; left:7%; display:flex; flex-direction:column; align-items:flex-start; }
.lid-copy>small { font:600 6px/1.2 sans-serif; letter-spacing:.22em; color:#bdcaff; }
.lid-copy strong { margin-top:11px; font:850 clamp(22px,3.8vw,40px)/1.01 var(--font-latin,sans-serif); letter-spacing:-.05em; }
.lid-copy em { font-style:normal; color:#f4df9a; }
.lid-copy>span { margin-top:10px; font-size:8px; letter-spacing:.13em; opacity:.8; }
.lid-emblem { position:absolute; width:31%; height:57%; object-fit:contain; right:6%; top:24%; transform:rotate(12deg); filter:drop-shadow(6px 8px 4px #0b25864d); }
.lid-footer { position:absolute; left:7%; right:7%; bottom:8%; display:flex; align-items:center; gap:11px; }
.lid-footer>b { font:850 24px/1 var(--font-latin,sans-serif); letter-spacing:-.04em; }
.lid-footer>b>span { font-size:8px; letter-spacing:.09em; vertical-align:middle; }
.lid-footer>small { border-left:1px solid #c0cbff77; padding-left:11px; font-size:7px; opacity:.85; }
.lid-checkers { margin-left:auto; width:43px; height:16px; background:conic-gradient(#f6f5e9 25%,transparent 0 50%,#f6f5e9 0 75%,transparent 0) 0 0/10px 10px; opacity:.7; transform:skewX(-12deg); }
.lid-inside { display:flex; flex-direction:column; justify-content:center; align-items:center; gap:15px; background:linear-gradient(160deg,#e7e8df,#f5f4ea); color:#939c99; border:8px solid #d4d7cf; box-sizing:border-box; transform:rotateX(180deg); }
.lid-inside>span { font:800 18px/1.2 var(--font-latin,sans-serif); letter-spacing:-.035em; }
.lid-inside>b { font:600 7px/1.2 var(--font-latin,sans-serif); letter-spacing:.3em; }
.open-lid { position:absolute; inset:0; z-index:2; width:100%; border:0; border-radius:5px; background:transparent; color:var(--box-cream); cursor:pointer; }
.open-lid>span { position:absolute; left:50%; bottom:-48px; display:flex; align-items:center; gap:18px; transform:translateX(-50%) rotate(5deg); padding:11px 19px; white-space:nowrap; border-radius:40px; background:var(--box-blue); box-shadow:0 4px 10px #1834a72b; font:600 11px/1.4 var(--font,sans-serif); transition:background .2s,box-shadow .2s; }
.open-lid b { font:400 18px/1 sans-serif; }
.open-lid:hover>span { background:#1733cd; box-shadow:0 6px 14px #1834a740; }
.open-lid:focus-visible { outline:3px solid #e8ba42; outline-offset:8px; }
.box-unboxing .booster-box,.box-select .booster-box { transform:rotateX(16deg) rotateZ(0deg) translateY(20px); }
.box-unboxing .box-lid,.box-select .box-lid { transform:translateZ(8px) rotateX(104deg); pointer-events:none; }
.box-unboxing .box-pack { animation:pack-settle 750ms calc(var(--slot)*12ms) both; }
.box-action { display:flex; flex:none; min-height:48px; flex-direction:column; align-items:center; justify-content:center; gap:9px; position:relative; z-index:6; margin-top:8px; }
.box-box .box-action { margin-top:22px; }
.take-button { appearance:none; display:flex; align-items:center; gap:28px; border:0; border-radius:50px; background:var(--box-blue); padding:12px 23px; color:#fff; font:600 12px/1.4 var(--font,sans-serif); cursor:pointer; box-shadow:0 5px 15px #2c49d92b; transition:transform .2s,background .2s; }
.take-button span { font-size:18px; line-height:1; }
.take-button:hover { background:#1839d2; transform:translateY(-2px); }
.take-button:focus-visible { outline:3px solid #e8ba42; outline-offset:4px; }
.take-button:disabled { cursor:wait; }
.box-action>small { color:var(--ink-3,#737985); font-size:10px; }
.box-bottom-note { display:flex; align-items:center; gap:10px; font:600 7px/1.8 var(--font-latin,sans-serif); letter-spacing:.15em; color:var(--ink-3,#737985); }
.box-bottom-note i { width:2px; height:2px; border-radius:50%; background:currentColor; }
.reduced .booster-box,.reduced .box-lid,.reduced .box-pack { transition:none; animation:none; }
@keyframes next-pack-rise { 0%,100% { transform:translateY(-3px) rotate(-1deg); } 50% { transform:translateY(-9px) rotate(1deg); } }
@keyframes pack-settle { from { transform:translateY(3px) scale(.98); } to { transform:rotate(calc((var(--slot) - 4.5) * .32deg)); } }
@media (max-height:760px) { .booster-scene { gap:8px; padding-top:2px; padding-bottom:14px; }.box-stage { width:min(445px,66vw); }.box-intro h3 { font-size:21px; margin:5px 0; }.box-eyebrow { font-size:8px; }.box-action { min-height:42px; margin-top:6px; }.box-box .box-action { margin-top:16px; } }
@media (max-height:610px) { .booster-scene { gap:4px; }.box-stage { width:min(345px,60vw); margin-bottom:8px; }.box-intro p { font-size:10px; }.box-eyebrow { display:none; }.box-intro h3 { font-size:18px; }.lid-copy strong { font-size:27px; }.box-action>small { display:none; }.box-box .box-action { margin-top:24px; }.box-action { min-height:35px; }.take-button { padding:9px 18px; }.open-lid>span { bottom:-41px; padding:9px 17px; }.lid-footer>b { font-size:18px; } }
@media (max-width:560px) { .booster-scene { padding-left:12px; padding-right:12px; }.box-stage { width:84vw; margin-top:17px; }.box-intro h3 { font-size:20px; }.tray-inner { gap:7px 6px; padding:4px; }.box-tray { padding:9px 8px 13px; }.lid-topline>span { font-size:4px; }.lid-copy strong { font-size:clamp(23px,6.3vw,32px); }.lid-copy>small { font-size:5px; }.lid-copy>span { margin-top:7px; font-size:7px; }.lid-footer>b { font-size:19px; }.lid-footer>small { font-size:6px; }.lid-checkers { width:28px; height:12px; }.tray-lip { padding:0 12px; height:27px; }.tray-lip b { font-size:7px; }.tray-lip>span { font-size:6px; }.mini-brand { font-size:8px; }.mini-brand>span { font-size:3px; }.mini-number { font-size:6px; }.mini-number small { display:none; }.lid-inside>span { font-size:12px; }.box-action { margin-top:14px; } }
@media (prefers-reduced-motion:reduce) { .booster-box,.box-lid,.box-pack,.take-button { transition:none; animation:none!important; } }
</style>
