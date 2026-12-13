<script setup lang="ts">
// Foil and progressive tear adapted from chrisocling/card-pack-opening (MIT).
// License: public/licenses/card-pack-opening.txt.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import CardBack from './CardBack.vue';

const props = withDefaults(defineProps<{
  phase: 'loading' | 'sealed' | 'tear' | 'burst' | 'deal' | 'ready' | 'closing';
  count: number;
  reduced?: boolean;
  packNumber?: number;
  totalPacks?: number;
  accent?: string;
}>(), { reduced: false, packNumber: 1, totalPacks: 1, accent: '#a9bdff' });
const emit = defineEmits<{ open: [] }>();
const pack = ref<HTMLButtonElement>();
const progress = ref(0);
const dragging = ref(false);
const nudged = ref(false);
const tilt = ref({ x: 0, y: 0 });
let drag: { id: number; x: number; progress: number; width: number; moved: number } | undefined;
let suppressClick = false;
const completed = ref(false);
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
const interactive = computed(() => props.phase === 'sealed' && !completed.value);
const cardCount = computed(() => Math.min(10, Math.max(1, Math.floor(props.count) || 10)));
const flights = computed(() => Array.from({ length: cardCount.value }, (_, index) => {
  const angle = index / cardCount.value * Math.PI * 2 - Math.PI / 2;
  return {
    '--ring-x': `${Math.cos(angle) * 165}%`,
    '--ring-y': `${Math.sin(angle) * 105}%`,
    '--land-x': `${(index - (cardCount.value - 1) / 2) * 18}%`,
    '--land-y': `${Math.abs(index - (cardCount.value - 1) / 2) * 3 - 18}%`,
    '--land-turn': `${(index - (cardCount.value - 1) / 2) * 4 - 360}deg`,
    '--card-layer': index + 1,
  };
}));
const hint = computed(() => props.phase === 'loading' ? '正在准备你的卡包…'
  : props.phase === 'sealed' ? nudged.value ? '按住卡包向右拖动，或按 → 键撕开' : progress.value ? '继续向右，把惊喜撕开' : '按住向右滑动，撕开卡包'
    : '下一张，属于你的围场。');
// The same jagged edge clips the remaining wrapper and the lifted strip.
const seam = Array.from({ length: 21 }, (_, i) => [i * 10, i === 0 || i === 20 ? 30 : 30 + (i % 2 ? 2 : -1.5)] as const);
const tornPoints = computed(() => {
  const end = progress.value * 200;
  const points: number[][] = [];
  for (let i = 0; i < seam.length; i++) {
    const [x, y] = seam[i]!;
    if (x <= end) { points.push([x, y]); continue; }
    const [px, py] = seam[Math.max(0, i - 1)]!;
    points.push([end, py + (y - py) * (end - px) / Math.max(1, x - px)]);
    break;
  }
  return points;
});
const seamPath = computed(() => tornPoints.value.map(p => p.join(',')).join(' '));
const cssPoints = computed(() => tornPoints.value.map(([x, y]) => `${x! / 2}% ${y! / 3}%`));
const artClip = computed(() => progress.value ? `polygon(${progress.value * 100}% 0,100% 0,100% 100%,0 100%,${cssPoints.value.join(',')})` : undefined);
const stripStyle = computed(() => ({
  clipPath: `polygon(0 0,${progress.value * 100}% 0,${[...cssPoints.value].reverse().join(',')})`,
  transformOrigin: `${progress.value * 100}% 10%`,
  transform: `translateY(${-progress.value * 4}px) rotate(${progress.value * 23}deg)`,
}));
function finishDrag() {
  const id = drag?.id;
  suppressClick = (drag?.moved ?? 0) > 5;
  drag = undefined; dragging.value = false;
  if (id !== undefined && pack.value?.hasPointerCapture(id)) pack.value.releasePointerCapture(id);
}
function advance(value: number) {
  if (!interactive.value) return;
  progress.value = Math.max(progress.value, Math.min(1, value));
  nudged.value = false;
  if (progress.value >= .995) { progress.value = 1; completed.value = true; finishDrag(); emit('open'); }
}
function pointerDown(event: PointerEvent) {
  if (!interactive.value || (event.pointerType === 'mouse' && event.button !== 0) || drag) return;
  event.preventDefault(); pack.value?.focus({ preventScroll: true });
  const width = pack.value?.getBoundingClientRect().width || 200;
  drag = { id: event.pointerId, x: event.clientX, progress: progress.value, width, moved: 0 };
  dragging.value = true; tilt.value = { x: 0, y: 0 }; suppressClick = false;
  pack.value?.setPointerCapture(event.pointerId);
}
function pointerMove(event: PointerEvent) {
  if (!interactive.value) return;
  if (drag && drag.id === event.pointerId) {
    const movement = event.clientX - drag.x;
    drag.moved = Math.max(drag.moved, Math.abs(movement));
    advance(drag.progress + Math.max(0, movement) / (drag.width * .9)); return;
  }
  if (props.reduced || event.pointerType === 'touch') return;
  const bounds = pack.value?.getBoundingClientRect();
  if (bounds) tilt.value = { x: Math.max(-1, Math.min(1, (event.clientX - bounds.left) / bounds.width * 2 - 1)), y: Math.max(-1, Math.min(1, (event.clientY - bounds.top) / bounds.height * 2 - 1)) };
}
function pointerEnd(event: PointerEvent) { if (drag?.id === event.pointerId) finishDrag(); }
function nudge() {
  if (suppressClick) { suppressClick = false; return; }
  if (!interactive.value) return;
  nudged.value = true; clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => { nudged.value = false; }, 1500);
}
function keyDown(event: KeyboardEvent) {
  if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  if (event.repeat || !interactive.value) return;
  if (event.key === 'ArrowRight') advance(progress.value + .25); else nudge();
}
watch(() => props.phase, async phase => {
  if (phase !== 'sealed') finishDrag();
  if (phase === 'sealed') { await nextTick(); pack.value?.focus({ preventScroll: true }); }
}, { immediate: true });
onBeforeUnmount(() => { finishDrag(); clearTimeout(nudgeTimer); });
const colours = ['#ff659b', '#ff9a57', '#ffdb59', '#75d9a1', '#5dc9ee', '#8e81ed', '#ce86ef'];
const ribbons = colours.map((colour, i) => ({ colour, path: `M 230 330 C ${190 + i * 12} ${190 - i * 10}, ${20 + i * 54} ${110 - (i % 3) * 55}, ${25 + i * 66} ${34 + (i % 3) * 25}` }));
const confetti = Array.from({ length: 36 }, (_, i) => ({ colour: colours[i % colours.length], x: `${Math.sin(i * 2.4) * (120 + i * 5)}px`, y: `${-85 - (i * 43) % 310}px`, r: `${i * 67}deg`, delay: `${(i % 6) * 22}ms` }));
</script>

<template>
  <div class="pack-opening" :class="[`phase-${phase}`, { reduced, dragging, nudged }]" :style="{ '--reveal-accent': accent, '--progress': progress, '--tilt-x': `${-tilt.y * 6}deg`, '--tilt-y': `${tilt.x * 9}deg` }" data-testid="pack-opening" :data-progress="Math.round(progress * 100)">
    <div class="opening-wash" aria-hidden="true"></div>
    <div class="pack-stage">
      <span class="stage-eyebrow">{{ totalPacks > 1 ? `BOX 01 · PACK ${String(packNumber).padStart(2, '0')} / ${String(totalPacks).padStart(2, '0')}` : 'A LITTLE PADDOCK MOMENT' }}</span>
      <div class="pack-space">
        <i class="floor-shadow" aria-hidden="true"></i>
        <svg class="rainbow" viewBox="0 0 460 340" fill="none" aria-hidden="true"><path v-for="(ribbon, i) in ribbons" :key="i" :d="ribbon.path" :stroke="ribbon.colour" :style="{ '--ribbon-delay': `${(i % 4) * 28}ms` }" pathLength="1" /></svg>
        <div class="pack-arrival"><div class="pack-float"><div class="pack-tilt">
          <button ref="pack" class="packet" data-testid="gacha-tear-pack" :data-progress="Math.round(progress * 100)" :disabled="!interactive" :aria-label="`第 ${packNumber} 包，按住向右滑动或按右方向键撕开。已撕开 ${Math.round(progress * 100)}%`" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerEnd" @pointercancel="pointerEnd" @lostpointercapture="pointerEnd" @pointerleave="tilt = { x: 0, y: 0 }" @keydown="keyDown" @keyup.space.prevent.stop @keyup.enter.prevent.stop @click="nudge">
            <span class="pack-glow" aria-hidden="true"></span>
            <span class="pack-art" :style="{ clipPath: artClip }" aria-hidden="true">
              <span class="foil-main"><i class="foil-shine"></i><span class="pack-wordmark">OverPitted<span>THE PADDOCK COLLECTION</span></span><img class="pack-emblem" src="/branding/overpitted-tire.svg" alt="" draggable="false" /><span class="pack-edition">LIGHTS OUT. CARDS IN.</span><span class="pack-series">FORMULA COLLECTION · {{ cardCount }} CARDS</span><i class="pack-crease"></i></span>
              <i class="pack-seal seal-top"></i><i class="pack-seal seal-bottom"></i><i class="tear-guide"></i>
            </span>
            <span class="strip-flight" aria-hidden="true"><span class="pack-strip" :style="stripStyle"><span class="foil-main"></span><i class="pack-seal seal-top"></i></span></span>
            <svg v-if="progress > 0" class="tear-line" viewBox="0 0 200 300" preserveAspectRatio="none" aria-hidden="true"><polyline :points="seamPath" /></svg>
            <span v-if="phase === 'loading'" class="loading-dot" aria-hidden="true"></span>
          </button>
        </div></div></div>
        <div class="card-orbit" aria-hidden="true"><div v-for="(flight, index) in flights" :key="index" class="flying-card" :style="flight"><CardBack /></div></div>
        <div class="confetti" aria-hidden="true"><i v-for="(piece, i) in confetti" :key="i" :style="{ '--piece-color': piece.colour, '--piece-x': piece.x, '--piece-y': piece.y, '--piece-turn': piece.r, '--piece-delay': piece.delay }"></i></div>
        <i class="opening-ring" aria-hidden="true"></i>
      </div>
      <div class="opening-caption" role="status" aria-live="polite"><p>{{ hint }} <span v-if="phase === 'sealed'" aria-hidden="true">→</span></p><span v-if="phase === 'sealed'" class="tear-progress" role="progressbar" aria-label="撕包进度" :aria-valuenow="Math.round(progress * 100)" :aria-valuemin="0" :aria-valuemax="100"><i :style="{ width: `${progress * 100}%` }"></i></span><small>{{ totalPacks > 1 ? `一盒十包 · 每包 ${cardCount} 张 · 正在拆第 ${packNumber} 包` : `一包 ${cardCount} 张 · 每一张都值得期待` }}</small></div>
    </div>
  </div>
</template>

<style scoped>
.pack-opening { --foil:#2849ec; --foil-deep:#10259f; position:absolute; inset:0; z-index:16; overflow:hidden; isolation:isolate; color:var(--ink); background:var(--surface,#f7f8f3); font-family:var(--font,sans-serif); }
.pack-opening * { box-sizing:border-box; }
.opening-wash { position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 50% 42%,color-mix(in srgb,var(--surface) 90%,#fff),transparent 58%),radial-gradient(ellipse at 15% 65%,#a7c7ff15,transparent 58%),radial-gradient(ellipse at 87% 35%,#ffc9df1a,transparent 58%); }
.pack-stage { position:absolute; inset:110px 0 48px; display:flex; flex-direction:column; align-items:center; justify-content:center; }
.stage-eyebrow { position:absolute; top:10px; font:600 9px/1.5 var(--font-latin,sans-serif); letter-spacing:.24em; color:var(--ink-3); }
.pack-space { position:relative; flex:none; width:clamp(170px,28vh,245px); aspect-ratio:2/3; margin-top:-20px; perspective:1100px; }
.pack-arrival { position:absolute; inset:0; animation:pack-enter 820ms cubic-bezier(.16,.8,.25,1) both; }
.pack-float { position:absolute; inset:0; animation:pack-idle 4.4s ease-in-out 850ms infinite; transform-style:preserve-3d; }
.pack-tilt { position:absolute; inset:0; transform:rotateX(var(--tilt-x)) rotateY(var(--tilt-y)); transition:transform 150ms ease-out; transform-style:preserve-3d; }
.packet { position:absolute; inset:0; width:100%; height:100%; padding:0; border:0; border-radius:3px; background:transparent; color:#fff; font:inherit; appearance:none; cursor:grab; touch-action:none; user-select:none; -webkit-user-select:none; -webkit-tap-highlight-color:transparent; filter:drop-shadow(3px 15px 11px #1c24522b); transform-style:preserve-3d; }
.packet:disabled { opacity:1; cursor:default; }.packet:focus-visible { outline:2px solid #6b83de; outline-offset:13px; }.packet * { pointer-events:none; }
.pack-art,.pack-strip,.strip-flight { position:absolute; inset:0; }.pack-art { z-index:2; }.strip-flight { z-index:5; }
.foil-main { position:absolute; inset:3% 1.5%; overflow:hidden; background:linear-gradient(98deg,#ffffff55,transparent 8% 25%,#ffffff12 30%,transparent 40% 75%,#0002 92%,#fff3 97%),linear-gradient(170deg,var(--foil),var(--foil) 38%,var(--foil-deep)); box-shadow:inset 2px 0 2px #ffffff68,inset -3px 0 3px #0004,inset 0 2px 2px #fff4; clip-path:polygon(0 0,100% 0,98% 19%,100% 40%,98.5% 61%,100% 100%,0 100%,1.5% 74%,0 48%,1% 23%); }
.foil-main::after { content:''; position:absolute; inset:0; background:linear-gradient(125deg,transparent 32%,#ffffff1a 38%,transparent 41% 54%,#7eefff20 60%,transparent 65%); mix-blend-mode:screen; }
.foil-shine { position:absolute; z-index:3; inset:-10% -90%; background:linear-gradient(105deg,transparent 42%,#ffffff40 47%,#d9fffb88 50%,#ffe3fb55 53%,transparent 58%); mix-blend-mode:screen; animation:foil-pass 5s 800ms infinite; }
.pack-wordmark { position:absolute; z-index:1; left:9%; top:13%; text-align:left; font:800 clamp(16px,2.4vh,23px)/1 var(--font-latin,sans-serif); letter-spacing:-.06em; text-shadow:0 1px 2px #0002; }
.pack-wordmark span { display:block; font-size:5px; letter-spacing:.19em; font-weight:500; margin-top:8px; opacity:.72; }
.pack-emblem { position:absolute; width:70%; aspect-ratio:1; top:29%; left:15%; filter:drop-shadow(0 6px 6px #09145c44); }
.pack-edition { position:absolute; left:0; right:0; bottom:14%; font:700 7px/1.5 var(--font-latin,sans-serif); letter-spacing:.19em; color:#ffffffe3; }
.pack-series { position:absolute; left:0; right:0; bottom:10%; font:500 4.5px/1.5 var(--font-latin,sans-serif); letter-spacing:.14em; color:#ffffff8a; }
.pack-crease { position:absolute; left:3%; right:3%; bottom:3%; height:3%; border-bottom:1px solid #fff4; border-top:1px solid #0002; opacity:.5; }
.pack-seal { position:absolute; left:0; right:0; height:5%; background:repeating-linear-gradient(90deg,#ffffff18 0 1px,transparent 1px 3px),linear-gradient(180deg,var(--foil),var(--foil-deep)); box-shadow:inset 0 3px 2px #ffffff42,inset 0 -2px 2px #0002; clip-path:polygon(0 9%,4% 1%,8% 8%,12% 0,16% 8%,20% 0,24% 8%,28% 0,32% 8%,36% 0,40% 8%,44% 0,48% 8%,52% 0,56% 8%,60% 0,64% 8%,68% 0,72% 8%,76% 0,80% 8%,84% 0,88% 8%,92% 0,96% 8%,100% 0,100% 94%,0 100%); }
.seal-top { top:0; }.seal-bottom { bottom:0; transform:rotate(180deg); }
.tear-guide { position:absolute; left:2%; right:2%; top:10%; border-top:1px dashed #ffffffbb; opacity:.35; transition:opacity 200ms; }
.tear-guide::after { content:''; position:absolute; top:-3px; left:0; width:20px; height:5px; border-radius:4px; background:linear-gradient(90deg,transparent,#fff,transparent); animation:seam-guide 1.8s ease-in-out infinite; }
.tear-line { position:absolute; z-index:6; inset:0; width:100%; height:100%; overflow:visible; filter:drop-shadow(0 0 3px var(--reveal-accent)) drop-shadow(0 0 6px #fff); }
.tear-line polyline { fill:none; stroke:#fff; stroke-width:1.9; stroke-linejoin:round; stroke-linecap:round; }
.pack-glow { position:absolute; inset:-20% -45%; border-radius:50%; background:radial-gradient(closest-side,#537eff55,#899bff1a 42%,transparent 72%); opacity:0; transition:opacity .3s; filter:blur(8px); }
.phase-sealed .packet:is(:hover,:focus-visible) .pack-glow { opacity:1; }.phase-sealed .packet:is(:hover,:focus-visible) .tear-guide { opacity:1; }
.floor-shadow { position:absolute; left:10%; top:106%; width:80%; height:5%; border-radius:50%; background:#262c4529; filter:blur(10px); transition:opacity .3s; }
.opening-caption { position:absolute; top:calc(50% + clamp(170px,28vh,245px) * .75 + 22px); left:0; right:0; display:flex; align-items:center; flex-direction:column; gap:13px; text-align:center; }
.opening-caption p { margin:0; font-size:12px; color:var(--ink-2); letter-spacing:.08em; }.opening-caption p > span { display:inline-block; margin-left:6px; animation:hint-arrow 1.8s infinite; }.opening-caption small { color:var(--ink-3); font-size:10px; line-height:1.6; }
.tear-progress { display:block; width:92px; height:3px; background:color-mix(in srgb,var(--ink-3) 18%,transparent); border-radius:4px; overflow:hidden; }.tear-progress > i { display:block; height:100%; background:#5678ed; border-radius:4px; transition:width 80ms linear; }
.loading-dot { position:absolute; z-index:6; width:7px; height:7px; left:calc(50% - 3.5px); bottom:8%; border-radius:50%; background:white; box-shadow:-13px 0 #ffffff66,13px 0 #ffffff66; animation:loading-pulse 1s infinite; }
.rainbow { position:absolute; width:230%; height:auto; left:-65%; top:-100%; overflow:visible; transform-origin:50% 97%; opacity:0; pointer-events:none; filter:drop-shadow(0 0 4px #ffffffaa); }.rainbow path { stroke-width:5.5; stroke-linecap:round; stroke-dasharray:1; stroke-dashoffset:1; }
.confetti { position:absolute; z-index:7; left:50%; top:10%; pointer-events:none; }.confetti i { position:absolute; width:7px; height:12px; border-radius:2px; opacity:0; background:var(--piece-color); }.confetti i:nth-child(3n) { width:5px; height:5px; border-radius:50%; }.confetti i:nth-child(5n) { clip-path:polygon(50% 0,61% 36%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,37% 37%); width:15px; height:15px; }
.card-orbit { position:absolute; z-index:4; inset:0; pointer-events:none; transform-origin:50% 40%; }.flying-card { position:absolute; width:43%; aspect-ratio:5/7; left:28.5%; top:20%; z-index:var(--card-layer); border:1px solid #ffffff88; border-radius:5px; overflow:hidden; box-shadow:0 2px 0 #75859a,0 4px 0 #526176,0 9px 22px #17223833; opacity:0; }
.opening-ring { position:absolute; z-index:0; inset:-20%; border:1px solid var(--reveal-accent); border-radius:50%; opacity:0; pointer-events:none; }
.dragging .packet { cursor:grabbing; }.dragging .pack-float { animation-play-state:paused; }.dragging .pack-tilt { transform:rotate(-2deg) scale(1.015); }.dragging .pack-glow { opacity:.9; }.nudged .pack-tilt { animation:pack-nudge 460ms ease-out; }.nudged .opening-caption p { color:#5374d9; }
.phase-tear .pack-float,.phase-burst .pack-float,.phase-deal .pack-float { animation:none; }.phase-tear .strip-flight { animation:strip-away 450ms cubic-bezier(.2,.6,.3,1) both; }.phase-tear .packet { animation:pack-release 450ms ease-out both; }.phase-tear .tear-line { animation:seam-flash 450ms both; }
.phase-tear .tear-guide,.phase-burst .tear-guide,.phase-burst .strip-flight,.phase-deal .strip-flight,.phase-deal .tear-guide { visibility:hidden; }
.phase-burst .pack-arrival { animation:wrapper-away 650ms cubic-bezier(.2,.6,.3,1) both; }.phase-burst .rainbow { animation:rainbow-pop 1000ms ease-out both; }.phase-burst .rainbow path { animation:ribbon-out 1000ms var(--ribbon-delay) cubic-bezier(.25,.7,.3,1) both; }.phase-burst .confetti i { animation:confetti-burst 1000ms var(--piece-delay) cubic-bezier(.15,.55,.3,1) both; }
.phase-burst .card-orbit { animation:card-orbit 1400ms cubic-bezier(.3,.55,.3,1) both; }.phase-burst .flying-card { animation:card-emerge 1400ms cubic-bezier(.3,.55,.3,1) both; }.phase-burst .opening-ring { animation:opening-ring 900ms ease-out both; }
.phase-burst .floor-shadow,.phase-deal .floor-shadow { opacity:0; }.phase-tear .opening-caption,.phase-burst .opening-caption,.phase-deal .opening-caption { opacity:0; transition:opacity 250ms; }
.phase-deal { pointer-events:none; animation:stage-fade 650ms both; }.phase-deal .pack-arrival { visibility:hidden; }.phase-deal .flying-card { opacity:0; }.phase-ready,.phase-closing { visibility:hidden; pointer-events:none; }
@keyframes pack-enter { 0% { opacity:0; transform:translate(260px,-30px) rotate(18deg) scale(.8); } 65% { opacity:1; transform:translate(-12px,4px) rotate(-5deg); } 100% { opacity:1; transform:none; } }
@keyframes pack-idle { 0%,100% { transform:translateY(0) rotate(-1.5deg) rotateY(-4deg); } 50% { transform:translateY(-8px) rotate(1deg) rotateY(3deg); } }
@keyframes foil-pass { 0% { transform:translateX(-70%); } 50%,100% { transform:translateX(70%); } }
@keyframes seam-guide { 0% { left:0; opacity:0; } 20%,80% { opacity:1; } 100% { left:calc(100% - 20px); opacity:0; } }
@keyframes hint-arrow { 0%,100% { transform:translateX(0); opacity:.5; } 50% { transform:translateX(5px); opacity:1; } }
@keyframes loading-pulse { 50% { opacity:.3; } }
@keyframes pack-nudge { 15% { transform:translateX(-8px) rotate(-3deg); } 35% { transform:translateX(7px) rotate(2deg); } 55% { transform:translateX(-5px); } 75% { transform:translateX(3px); } }
@keyframes strip-away { to { opacity:0; transform:translate(95px,-140px) rotate(40deg); } }
@keyframes pack-release { 40% { transform:translate(-4px,4px) rotate(-4deg); } 75% { transform:translate(3px,1px) rotate(2deg); } }
@keyframes seam-flash { 35% { opacity:1; } to { opacity:0; } }
@keyframes wrapper-away { from { opacity:1; transform:none; } to { opacity:0; transform:translateY(150px) rotate(8deg) scale(.82); } }
@keyframes rainbow-pop { 0% { opacity:0; transform:scale(.5,.3); } 22% { opacity:1; transform:scale(1); } 72% { opacity:1; transform:scale(1.06,1.08); } 100% { opacity:0; transform:scale(1.12,1.16); } }
@keyframes ribbon-out { 0% { stroke-dashoffset:1; } 50% { stroke-dashoffset:0; } 100% { stroke-dashoffset:-1; } }
@keyframes confetti-burst { 0% { opacity:0; transform:translate(0,0) rotate(0) scale(.3); } 15% { opacity:1; } 75% { opacity:1; } to { opacity:0; transform:translate(var(--piece-x),var(--piece-y)) rotate(var(--piece-turn)) scale(.7); } }
@keyframes card-orbit { from { transform:rotate(0); } to { transform:rotate(360deg); } }
@keyframes card-emerge { 0% { opacity:0; transform:translateY(28%) rotate(0) scale(.7); } 15% { opacity:1; } 28% { opacity:1; transform:translate(var(--ring-x),var(--ring-y)) rotate(-90deg) scale(.87); } 75% { opacity:1; transform:translate(var(--ring-x),var(--ring-y)) rotate(-290deg) scale(.92); } 100% { opacity:1; transform:translate(var(--land-x),var(--land-y)) rotate(var(--land-turn)) scale(1); } }
@keyframes opening-ring { 0% { opacity:0; transform:scale(.45); } 20% { opacity:.65; } to { opacity:0; transform:scale(1.4); } }
@keyframes stage-fade { 0% { opacity:1; } 75%,100% { opacity:0; } }
.reduced *, .reduced *::before, .reduced *::after { animation:none !important; transition:none !important; }.reduced.phase-burst .pack-arrival,.reduced.phase-deal { opacity:0; }.reduced .pack-tilt { transform:none; }
@media (max-height:650px) { .pack-stage { inset:85px 0 45px; }.stage-eyebrow { top:5px; font-size:8px; }.pack-space { width:clamp(125px,25vh,170px); margin-top:-12px; }.opening-caption { top:calc(50% + clamp(125px,25vh,170px) * .75 + 12px); gap:8px; }.opening-caption p { font-size:11px; }.opening-caption small { font-size:9px; } }
@media (max-width:520px) { .pack-stage { inset:100px 0 50px; }.stage-eyebrow { font-size:8px; letter-spacing:.15em; }.pack-space { width:clamp(155px,40vw,215px); }.opening-caption { top:calc(50% + clamp(155px,40vw,215px) * .75 + 24px); }.opening-caption p { font-size:11px; letter-spacing:.02em; }.rainbow { width:200%; left:-50%; top:-85%; } }
@media (prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none !important; transition:none !important; }.phase-burst .pack-arrival,.phase-deal { opacity:0; }.pack-tilt { transform:none; } }
</style>
