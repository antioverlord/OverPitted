<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  phase: 'pack' | 'tear' | 'burst' | 'deal' | 'ready' | 'closing';
  count: number;
  reduced?: boolean;
}>(), { reduced: false });
const cardCount = computed(() => Math.min(10, Math.max(1, Math.floor(props.count) || 1)));
const fragments = [
  { x: -165, y: -155, turn: -115, delay: 30, size: 9 },
  { x: 180, y: -172, turn: 130, delay: 0, size: 12 },
  { x: -245, y: -40, turn: 65, delay: 60, size: 6 },
  { x: 252, y: -65, turn: -70, delay: 45, size: 8 },
  { x: -112, y: -240, turn: -160, delay: 5, size: 7 },
  { x: 120, y: -264, turn: 160, delay: 75, size: 5 },
  { x: -188, y: 42, turn: 110, delay: 25, size: 5 },
  { x: 213, y: 34, turn: -120, delay: 90, size: 6 },
];
</script>

<template>
  <div class="pack-opening" :class="[`phase-${phase}`, { reduced }]" :style="{ '--pack-count': cardCount }" aria-hidden="true" data-testid="pack-opening">
    <div class="arena">
      <i class="arena-haze"></i>
      <i class="arena-beam beam-left"></i>
      <i class="arena-beam beam-right"></i>
      <div class="arena-truss"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <i class="arena-horizon"></i>
      <i class="arena-floor"></i>
      <i class="arena-glow"></i>
    </div>

    <div class="opening-kicker"><i></i><span>PADDOCK COLLECTION</span><i></i></div>
    <div class="pack-space">
      <i class="pack-shadow"></i>
      <div class="packet">
        <div class="packet-inner"></div>
        <div class="pack-wing wing-left"></div>
        <div class="pack-wing wing-right"></div>
        <div class="pack-front">
          <i class="foil-texture"></i><i class="foil-glare"></i>
          <i class="pack-side side-left"></i><i class="pack-side side-right"></i>
          <i class="pack-bottom"></i>
          <div class="front-label">
            <div class="label-top"><b>OVERPITTED</b><span>FORMULA COLLECTION</span></div>
            <svg class="op-emblem" viewBox="0 0 190 114" fill="none" focusable="false">
              <path d="M66 12H38C18 12 7 26 7 55s11 46 31 46h28c20 0 31-17 31-46S86 12 66 12Zm-4 23c8 0 12 7 12 20s-4 23-12 23H42c-8 0-12-10-12-23s4-20 12-20h20Z" fill="currentColor" fill-rule="evenodd" />
              <path d="M106 12h47c20 0 31 14 31 33s-11 33-31 33h-23v23h-24V12Zm24 23v20h22c6 0 9-4 9-10s-3-10-9-10h-22Z" fill="currentColor" fill-rule="evenodd" />
              <path d="M4 109h177" stroke="currentColor" stroke-width="3" />
            </svg>
            <div class="racing-lines"><i></i><i></i><i></i></div>
            <div class="label-edition"><span>LIGHTS OUT.</span><b>CARDS IN.</b></div>
            <div class="label-footer"><span>F1 TRADING CARDS</span><b>{{ cardCount === 1 ? 'SINGLE' : 'TEN' }}<small>{{ cardCount === 1 ? '01' : '10' }}</small></b></div>
          </div>
          <div class="pack-microprint"><span>OVERPITTED · PADDOCK COLLECTION</span><i></i><span>DIGITAL EDITION</span></div>
        </div>
        <i class="pack-seal"></i>
        <div class="pack-strip"><i></i><span>OPEN THE PADDOCK</span><b>››</b></div>
        <i class="tear-line"></i>
        <i class="pack-mouth"></i>
      </div>

      <div class="pop-cards">
        <div v-for="n in cardCount" :key="n" class="pop-card" :style="{ '--n': n - 1, '--fan': n - 1 - (cardCount - 1) / 2 }">
          <i class="back-frame"></i><i class="back-track"></i>
          <span class="back-brand">OP</span><small>PADDOCK<br />COLLECTION</small><i class="back-glint"></i>
        </div>
      </div>
      <div class="foil-fragments"><i v-for="(fragment, i) in fragments" :key="i" :style="{ '--fx': `${fragment.x}px`, '--fy': `${fragment.y}px`, '--fr': `${fragment.turn}deg`, '--fd': `${fragment.delay}ms`, '--fs': `${fragment.size}px` }"></i></div>
      <i class="opening-flare"></i>
      <i class="opening-ring"></i>
    </div>
    <div class="opening-caption"><span class="caption-rule"></span><p>下一张，属于你的围场。</p><span class="caption-rule"></span></div>
    <span class="arena-serial">OP / {{ cardCount === 1 ? '01' : '10' }} · DIGITAL COLLECTION</span>
  </div>
</template>

<style scoped>
.pack-opening {
  --pack-red: #f3372b;
  --pack-mint: #94ded7;
  --pack-foil: linear-gradient(103deg, #333d47 0%, #7d8c98 6%, #e5eaec 9%, #677580 12%, #c6d0d8 18%, #51606c 29%, #f0f3f4 38%, #8b9aa7 43%, #cbd4da 54%, #5c6871 70%, #f1f4f5 86%, #7b8b98 94%, #d8e2e7 100%);
  position: absolute;
  z-index: 16;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  pointer-events: none;
  color: #f3f6f9;
  font-family: var(--font, sans-serif);
  background: #080d13;
  opacity: 1;
  transition: opacity 380ms ease-in;
}
.arena { position:absolute; inset:0; overflow:hidden; background:radial-gradient(ellipse at 50% 46%, #233445 0%, #111b27 32%, #080d15 65%, #05080e 100%); }
.arena-haze { position:absolute; inset:0; opacity:.55; background:radial-gradient(ellipse at 23% 23%, #c9ddf21b, transparent 42%),radial-gradient(ellipse at 75% 32%, #82d0c114, transparent 38%),linear-gradient(110deg, transparent 38%, #cadfed0b 47%, transparent 58%); }
.arena-beam { position:absolute; top:-38%; width:56%; height:125%; opacity:.28; background:linear-gradient(180deg,#d0e7fa27,#c4e4ff08 78%,transparent); clip-path:polygon(47% 0, 53% 0, 100% 100%, 0 100%); filter:blur(3px); transform-origin:50% 0; }
.beam-left { left:-16%; rotate:-25deg; }.beam-right { right:-17%; rotate:25deg; opacity:.2; }
.arena-truss { position:absolute; top:10%; left:0; right:0; display:flex; justify-content:space-around; opacity:.43; transform:perspective(800px) rotateX(-8deg); }
.arena-truss i { width:32px; height:3px; background:#d9e9f4; box-shadow:0 0 9px #d0eaff,0 0 27px #8cafd354; }
.arena-truss i:nth-child(3n) { background:#ff5a4b; box-shadow:0 0 12px #ff4d4d88; }
.arena-horizon { position:absolute; left:-10%; right:-10%; top:74%; height:1px; background:linear-gradient(90deg,transparent,#a0c2d855,transparent); box-shadow:0 2px 42px 11px #8bb5d41a; }
.arena-floor { position:absolute; top:74%; left:-50%; right:-50%; height:70%; transform-origin:50% 0; transform:perspective(270px) rotateX(51deg); background:repeating-linear-gradient(90deg,transparent 0 119px,#8fa7bc0a 120px 121px),repeating-linear-gradient(0deg,transparent 0 69px,#9cb8d00b 70px 71px); mask-image:linear-gradient(#000a,transparent 84%); }
.arena-glow { position:absolute; width:72%; height:40%; top:53%; left:14%; background:radial-gradient(ellipse,#9cbcd521,transparent 70%); filter:blur(18px); }
.opening-kicker { position:absolute; top:max(48px,12%); left:0; right:0; display:flex; justify-content:center; align-items:center; gap:15px; font:700 10px/1.2 var(--font-latin,var(--font,sans-serif)); letter-spacing:.32em; color:#b8cad9; }
.opening-kicker i { width:26px; height:1px; background:#8094a6; }.opening-kicker i:first-child { background:linear-gradient(90deg,transparent,#8094a6); }.opening-kicker i:last-child { background:linear-gradient(90deg,#8094a6,transparent); }
.pack-space { position:absolute; top:48%; left:50%; width:clamp(180px,29vmin,258px); aspect-ratio:.69; transform:translate(-50%,-50%); perspective:1100px; }
.pack-shadow { position:absolute; bottom:-8%; left:-12%; width:124%; height:12%; border-radius:50%; background:#000b; filter:blur(13px); transform:rotateX(44deg); opacity:.75; transition:opacity 500ms; }
.packet { position:absolute; inset:0; transform:rotate(-5deg) rotateY(-13deg) rotateX(5deg); transform-style:preserve-3d; filter:drop-shadow(14px 18px 22px #0008); }
.pack-front,.pack-wing,.packet-inner { position:absolute; top:11%; bottom:0; left:0; right:0; border-radius:2px 2px 3px 3px; }
.pack-front { z-index:4; overflow:hidden; background:var(--pack-foil); box-shadow:inset 1px 0 #f3f7fbb0,inset -1px 0 #253542,0 1px 0 #8796a0; clip-path:polygon(0 0,8% 1%,17% 0,23% 1%,31% 0,40% 1%,51% 0,61% 1%,72% 0,82% 1%,93% 0,100% 1%,100% 100%,0 100%); transform-origin:50% 0; }
.foil-texture { position:absolute; inset:0; opacity:.36; background:repeating-linear-gradient(176deg,#ffffff25 0 1px,#07121a19 1px 3px,transparent 3px 7px); mix-blend-mode:soft-light; }
.foil-glare { position:absolute; z-index:5; inset:-40% -120%; background:linear-gradient(108deg,transparent 42%,#fff3 47%,#fff8 49%,#fff2 51%,transparent 56%); transform:translateX(-30%); opacity:.6; }
.pack-side { position:absolute; top:0; bottom:0; width:9px; z-index:5; background:repeating-linear-gradient(90deg,#25354199 0 1px,#f1f5f566 1px 2px,#71808f44 2px 3px); opacity:.85; }.side-left { left:0; }.side-right { right:0; }
.pack-bottom { position:absolute; bottom:0; left:0; right:0; height:7.5%; background:repeating-linear-gradient(90deg,#27343b9e 0 1px,#dce8efb3 1px 2px,#87949c 2px 4px); border-top:1px solid #bdc6cd; box-shadow:inset 0 5px 7px #09131b5c; }
.front-label { position:absolute; top:7%; bottom:12%; left:7%; right:7%; overflow:hidden; background:radial-gradient(ellipse at 96% 20%,#2e3943 0%,#111b26 44%,#0b1119 100%); border:1px solid #d8e2e866; box-shadow:inset 0 0 0 3px #17212c,inset 0 0 0 4px #b2bec22b,0 2px 3px #10192350; }
.front-label::before { content:''; position:absolute; inset:0; background:repeating-linear-gradient(133deg,transparent 0 18px,#9ba7ab0c 19px 20px); }
.front-label::after { content:''; position:absolute; bottom:25%; left:-30%; width:160%; height:24%; transform:rotate(-24deg); background:linear-gradient(180deg,#fc5143,#b51114); opacity:.9; box-shadow:0 -5px 0 #b8c3cc15,0 5px 0 #f2f5f515; }
.label-top { position:absolute; top:7%; left:10%; right:10%; display:flex; flex-direction:column; gap:5px; z-index:1; }.label-top b { font:900 clamp(10px,1.7vmin,15px)/1 var(--font-latin,var(--font,sans-serif)); letter-spacing:.14em; }.label-top span { font:600 6px/1.2 var(--font-latin,var(--font,sans-serif)); letter-spacing:.19em; color:#a9b9c6; }
.op-emblem { position:absolute; top:27%; left:9%; width:82%; height:auto; color:#edf3f5; filter:drop-shadow(1px 2px 0 #4e5d67); }
.racing-lines { position:absolute; top:18%; right:-7%; display:flex; gap:6px; width:34%; transform:skewX(-25deg); }.racing-lines i { display:block; width:14%; height:62px; background:linear-gradient(#8ea7b933,#819cbe03); border-top:1px solid #c6d9e68a; }.racing-lines i:nth-child(2) { height:91px; }.racing-lines i:nth-child(3) { height:114px; }
.label-edition { position:absolute; left:11%; top:66%; z-index:2; display:flex; flex-direction:column; gap:3px; transform:rotate(-5deg); color:white; }.label-edition span { font:600 9px/1 var(--font-latin,var(--font,sans-serif)); letter-spacing:.15em; }.label-edition b { font:900 clamp(14px,2.4vmin,21px)/1 var(--font-latin,var(--font,sans-serif)); font-style:italic; letter-spacing:-.03em; }
.label-footer { position:absolute; z-index:3; bottom:6%; left:10%; right:8%; display:flex; align-items:end; justify-content:space-between; gap:5px; }.label-footer>span { max-width:64px; font:700 6px/1.6 var(--font-latin,var(--font,sans-serif)); letter-spacing:.16em; color:#acbcc8; }.label-footer>b { display:flex; align-items:center; gap:5px; font:700 6px/1 var(--font-latin,var(--font,sans-serif)); letter-spacing:.13em; }.label-footer small { color:#d1dde7; font:800 18px/1 var(--font-latin,var(--font,sans-serif)); letter-spacing:-.07em; }
.pack-microprint { position:absolute; top:3%; left:8%; right:8%; display:flex; justify-content:space-between; align-items:center; gap:5px; font:700 4px/1 sans-serif; letter-spacing:.07em; color:#14232f; white-space:nowrap; }.pack-microprint i { height:4px; width:18%; background:repeating-linear-gradient(90deg,#27343f 0 1px,transparent 1px 2px,#27343f 2px 4px,transparent 4px 5px); }
.pack-strip { position:absolute; z-index:7; top:0; left:0; right:0; height:14%; display:flex; justify-content:center; align-items:center; gap:9px; background:var(--pack-foil); box-shadow:inset 0 -2px 0 #1e2a36aa; clip-path:polygon(0 0,100% 0,100% 95%,95% 100%,90% 94%,84% 100%,79% 92%,73% 98%,67% 92%,62% 100%,56% 94%,50% 99%,43% 93%,38% 98%,32% 93%,26% 100%,20% 93%,14% 98%,8% 94%,0 100%); transform-origin:96% 100%; }
.pack-strip>i { position:absolute; top:0; left:0; right:0; height:34%; background:repeating-linear-gradient(90deg,#d6dfe8 0 1px,#29394699 1px 2px,#a6b5c1 2px 4px); border-bottom:1px solid #202a3388; }.pack-strip span { position:relative; margin-top:13%; color:#18242e; font:900 5px/1 sans-serif; letter-spacing:.22em; text-shadow:0 1px #eef7ff60; }.pack-strip b { margin-top:13%; color:#243440; font:800 14px/.7 sans-serif; }
.pack-seal { position:absolute; z-index:5; top:12.7%; left:1%; right:1%; height:2px; background:#06101ad9; box-shadow:0 1px 1px #d4e0e37a; }
.tear-line { position:absolute; z-index:8; top:13%; left:0; width:100%; height:2px; background:linear-gradient(90deg,transparent,#e9faff,#91ecdf,#effbff,transparent); box-shadow:0 0 9px #b5e5fb; transform:scaleX(0); transform-origin:0 50%; opacity:0; }
.packet-inner { z-index:1; top:13%; background:linear-gradient(110deg,#8797a4,#080d14 20% 80%,#b7c6cf); clip-path:polygon(0 0,43% 5%,57% 5%,100% 0,100% 100%,0 100%); }
.pack-wing { z-index:2; top:14%; bottom:1%; background:var(--pack-foil); opacity:0; backface-visibility:hidden; }.wing-left { right:50%; transform-origin:0 30%; clip-path:polygon(0 0,100% 2%,89% 100%,0 100%); }.wing-right { left:50%; transform-origin:100% 30%; clip-path:polygon(0 2%,100% 0,100% 100%,9% 100%); }
.pack-mouth { position:absolute; z-index:6; top:13%; left:6%; right:6%; height:5%; border-radius:50%; background:#05080d; box-shadow:0 -2px 0 #ebf7ffb3,0 3px 10px #0b0d13; transform:scaleY(0); transform-origin:50% 0; opacity:0; }
.pop-cards { position:absolute; z-index:3; inset:0; perspective:1000px; pointer-events:none; }
.pop-card { position:absolute; width:77%; aspect-ratio:.7; left:11.5%; top:6%; opacity:0; overflow:hidden; border-radius:5px; border:1px solid #b4c5d0; background:radial-gradient(ellipse at 85% 0,#485a68,#263746 42%,#14222e); box-shadow:inset 0 0 0 3px #253745,inset 0 0 0 4px #b4c4d040,0 12px 24px #0007; transform:translate3d(0,45px,-15px) rotateY(0) rotateZ(0) scale(.7); backface-visibility:hidden; }
.back-frame { position:absolute; inset:8%; border:1px solid #c9d9e258; border-radius:2px; }.back-frame::after { content:''; position:absolute; inset:5px; border:1px solid #cadce51a; }
.back-track { position:absolute; top:-25%; left:35%; width:30%; height:150%; border:1px solid #c8d8e522; transform:rotate(35deg); background:repeating-linear-gradient(90deg,transparent 0 9px,#a7c0ce0c 10px 11px); }
.back-brand { position:absolute; top:35%; left:0; right:0; text-align:center; color:#d3dfe7; font:900 clamp(37px,6.5vmin,56px)/1 var(--font-latin,var(--font,sans-serif)); letter-spacing:-.08em; text-shadow:0 2px 0 #07101a; }.pop-card>small { position:absolute; top:60%; left:0; right:0; text-align:center; font:700 6px/1.6 sans-serif; letter-spacing:.26em; color:#d8e3e9ab; }.back-glint { position:absolute; inset:-20% -60%; background:linear-gradient(110deg,transparent 40%,#cce8f726 50%,transparent 60%); transform:translateX(-35%); }
.foil-fragments { position:absolute; z-index:9; left:50%; top:13%; }.foil-fragments>i { position:absolute; width:var(--fs); height:calc(var(--fs)*2.3); opacity:0; clip-path:polygon(18% 0,100% 14%,78% 100%,0 77%); background:linear-gradient(105deg,#f0f7ff,#5e788f 46%,#c3d9e8); }.foil-fragments>i:nth-child(3n) { background:linear-gradient(#f4655b,#9d252a); }
.opening-flare { position:absolute; z-index:7; left:-95%; top:-25%; width:290%; height:70%; opacity:0; background:radial-gradient(ellipse at 50% 50%,#e3f8ff91,#bbe8f026 21%,#86c2dc0a 40%,transparent 64%); mix-blend-mode:screen; }
.opening-ring { position:absolute; z-index:0; left:-45%; top:-11%; width:190%; aspect-ratio:1; border:1px solid #b4d8e54d; border-radius:50%; box-shadow:0 0 45px 9px #aedce010,inset 0 0 40px #d6f6ff0b; opacity:0; transform:scale(.35); }
.opening-caption { position:absolute; bottom:max(52px,12%); left:0; right:0; display:flex; align-items:center; justify-content:center; gap:14px; opacity:.8; }.opening-caption p { margin:0; font-size:12px; font-weight:500; letter-spacing:.22em; color:#d4e0e8; }.caption-rule { width:25px; height:1px; background:#7292a050; }.arena-serial { position:absolute; left:25px; bottom:22px; font:600 7px/1 sans-serif; letter-spacing:.24em; color:#7990a1a6; }

.phase-pack .packet { animation:packet-enter 520ms cubic-bezier(.16,1,.3,1) both; }
.phase-pack .foil-glare { animation:foil-pass 1800ms cubic-bezier(.2,.6,.3,1) 180ms both; }
.phase-pack .opening-caption,.phase-pack .opening-kicker { animation:copy-in 500ms ease-out 180ms both; }
.phase-tear .packet { animation:packet-tear 650ms cubic-bezier(.4,0,.4,1) both; }
.phase-tear .pack-strip { animation:strip-rip 650ms cubic-bezier(.3,0,.2,1) both; }
.phase-tear .tear-line { animation:seam-rip 650ms ease-out both; }
.phase-tear .pack-mouth { animation:mouth-open 650ms ease-out both; }
.phase-tear .foil-glare { transform:translateX(25%); opacity:.35; }
.phase-tear .opening-caption { opacity:.3; transition:opacity 280ms; }
.phase-burst .packet { animation:packet-away 650ms cubic-bezier(.25,.6,.35,1) both; }
.phase-burst .pack-strip,.phase-deal .pack-strip { opacity:0; transform:translate(130%,-145%) rotate(28deg); }
.phase-burst .pack-front { animation:front-release 650ms ease-out both; }
.phase-burst .pack-wing { animation:wing-open 650ms ease-out both; }
.phase-burst .wing-right { animation-name:wing-open-right; }
.phase-burst .pack-mouth,.phase-deal .pack-mouth { opacity:1; transform:scaleY(1); }
.phase-burst .pop-card { animation:card-pop 650ms cubic-bezier(.16,.8,.3,1) calc(var(--n)*18ms) both; }
.phase-burst .back-glint { animation:card-glint 650ms ease-out both; }
.phase-burst .foil-fragments>i { animation:fragment-fly 610ms ease-out var(--fd) both; }
.phase-burst .opening-flare { animation:mouth-flare 560ms ease-out both; }
.phase-burst .opening-ring { animation:burst-ring 650ms ease-out both; }
.phase-burst .opening-caption { opacity:0; }
.phase-deal { opacity:0; }
.phase-deal .packet { transform:translateY(140px) rotate(3deg) rotateX(-18deg) scale(.88); opacity:0; }
.phase-deal .pop-card { opacity:1; animation:cards-to-board 380ms cubic-bezier(.45,0,.55,1) both; }
.phase-deal .opening-caption { opacity:0; }
.phase-deal .pack-shadow { opacity:0; }
.phase-ready,.phase-closing { opacity:0; visibility:hidden; }
.reduced { display:none; }

@keyframes packet-enter { 0% { opacity:0; transform:translateY(75px) rotate(-13deg) rotateY(-25deg) rotateX(10deg) scale(.78); } 65% { opacity:1; } 100% { opacity:1; transform:translateY(0) rotate(-5deg) rotateY(-13deg) rotateX(5deg) scale(1); } }
@keyframes foil-pass { from { transform:translateX(-30%); } to { transform:translateX(33%); } }
@keyframes copy-in { from { opacity:0; transform:translateY(7px); } to { opacity:.8; transform:translateY(0); } }
@keyframes packet-tear { 0%,18% { transform:rotate(-5deg) rotateY(-13deg) rotateX(5deg); } 32% { transform:translate(-3px,3px) rotate(-7deg) rotateY(-15deg) rotateX(6deg); } 44% { transform:translate(3px,-2px) rotate(-3deg) rotateY(-11deg) rotateX(4deg); } 58% { transform:translate(-2px,1px) rotate(-5deg) rotateY(-9deg) rotateX(3deg); } 100% { transform:translateY(3px) rotate(-3deg) rotateY(-5deg) rotateX(0); } }
@keyframes strip-rip { 0%,13% { transform:translate(0,0) rotate(0); opacity:1; } 26% { transform:translate(1%,-2%) rotate(-4deg) skewX(-3deg); } 49% { transform:translate(22%,-35%) rotate(8deg) skewX(-8deg); opacity:1; } 78% { transform:translate(88%,-115%) rotate(24deg) skewX(-2deg); opacity:.9; } 100% { transform:translate(130%,-145%) rotate(28deg); opacity:0; } }
@keyframes seam-rip { 0%,14% { opacity:0; transform:scaleX(0); } 24% { opacity:1; } 54% { opacity:1; transform:scaleX(1); } 100% { opacity:0; transform:scaleX(1); } }
@keyframes mouth-open { 0%,35% { transform:scaleY(0); opacity:0; } 70% { transform:scaleY(.6); opacity:1; } 100% { transform:scaleY(1); opacity:1; } }
@keyframes packet-away { 0% { transform:translateY(3px) rotate(-3deg) rotateY(-5deg) rotateX(0); opacity:1; } 35% { transform:translateY(35px) rotate(1deg) rotateY(0) rotateX(-10deg) scale(1.03); opacity:1; } 100% { transform:translateY(140px) rotate(3deg) rotateY(0) rotateX(-18deg) scale(.88); opacity:0; } }
@keyframes front-release { 0% { transform:scaleX(1); opacity:1; } 26% { transform:scaleX(.99) rotateX(10deg); opacity:1; } 80%,100% { transform:scaleX(.88) rotateX(28deg); opacity:.3; } }
@keyframes wing-open { 0% { opacity:0; transform:rotateY(0) rotate(-1deg); } 15% { opacity:1; } 100% { opacity:.2; transform:rotateY(-46deg) rotate(-18deg) translateX(-15%); } }
@keyframes wing-open-right { 0% { opacity:0; transform:rotateY(0) rotate(1deg); } 15% { opacity:1; } 100% { opacity:.2; transform:rotateY(46deg) rotate(18deg) translateX(15%); } }
@keyframes card-pop { 0% { opacity:0; transform:translate3d(0,45px,-15px) rotateY(0) rotateZ(0) scale(.7); } 12% { opacity:1; } 60% { opacity:1; transform:translate3d(calc(var(--fan)*25px),-120px,50px) rotateY(calc(var(--fan)*-2deg)) rotateZ(calc(var(--fan)*6deg)) scale(.91); } 100% { opacity:1; transform:translate3d(calc(var(--fan)*26px),-94px,20px) rotateY(calc(var(--fan)*-2deg)) rotateZ(calc(var(--fan)*6deg)) scale(.88); } }
@keyframes card-glint { from { transform:translateX(-35%); } to { transform:translateX(30%); } }
@keyframes fragment-fly { 0% { opacity:0; transform:translate(0,0) rotate(0) scale(.2); } 12% { opacity:.85; } 100% { opacity:0; transform:translate(var(--fx),var(--fy)) rotate(var(--fr)) scale(.65); } }
@keyframes mouth-flare { 0% { opacity:0; transform:scale(.7); } 20% { opacity:.85; transform:scale(1); } 100% { opacity:0; transform:scale(1.5); } }
@keyframes burst-ring { 0% { opacity:0; transform:scale(.35); } 18% { opacity:.7; } 100% { opacity:0; transform:scale(1.5); } }
@keyframes cards-to-board { 0% { opacity:1; transform:translate3d(calc(var(--fan)*26px),-94px,20px) rotateY(calc(var(--fan)*-2deg)) rotateZ(calc(var(--fan)*6deg)) scale(.88); } 100% { opacity:0; transform:translate3d(calc(var(--fan)*43px),-60px,0) rotateY(0) rotateZ(calc(var(--fan)*2deg)) scale(.68); } }

@media (max-height:600px) { .pack-space { top:49%; width:clamp(145px,29vh,185px); }.opening-kicker { top:32px; font-size:8px; }.opening-caption { bottom:36px; }.opening-caption p { font-size:10px; }.arena-serial { bottom:13px; } }
@media (max-width:520px) { .opening-kicker { letter-spacing:.21em; font-size:8px; gap:8px; }.opening-kicker i { width:15px; }.opening-caption { gap:8px; }.opening-caption p { font-size:10px; letter-spacing:.14em; }.pack-space { width:clamp(170px,49vw,220px); }.arena-serial { font-size:6px; left:16px; }.arena-truss i { width:19px; }.pop-card { --fan:0; } }
@media (prefers-reduced-motion:reduce) { .pack-opening { display:none; } }
</style>
