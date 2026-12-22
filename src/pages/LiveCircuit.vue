<script setup lang="ts">
// 车身、侧箱、鼻翼和头盔的配色。等距发车，避免在 T 字折返点相撞。
const grid = [
  ['McLaren', '#ff8b13', '#171b25', '#ff9a22', '#e6ff3d'],
  ['Mercedes', '#c6d2da', '#05e6c1', '#101921', '#80faff'],
  ['Ferrari', '#ff2639', '#f6f5f0', '#fe1428', '#ffe16a'],
  ['Red Bull', '#1e4bb4', '#ff3140', '#ffca17', '#ffed95'],
  ['Williams', '#2475ec', '#4ee1ff', '#f0faff', '#f9fafb'],
  ['Audi', '#cdd0d2', '#ff4b23', '#ff3f12', '#16191e'],
  ['Aston Martin', '#079878', '#d8ed37', '#05ad89', '#faff99'],
  ['Haas', '#f8f9fa', '#d50e25', '#181e27', '#fd3a49'],
  ['Alpine', '#1398ee', '#ff92c9', '#ff98d0', '#f6f7fc'],
  ['Racing Bulls', '#f0f4ff', '#3059ea', '#ffcc29', '#5e67ff'],
  ['Cadillac', '#242733', '#e4e7ed', '#f6f7fd', '#d5b576'],
] as const;
// 像素字形的笔画和车道共用坐标。弯心略微内收，避免车头在直角处突然掉头。
const letters = [
  'M48 154V286H60V308H84V282H96V254H108V238H120V254H132V282H144V308H156V286H168V154',
  'M228 308V170H244V154H296V170H312V308 M228 244H312',
  'M372 154H428M400 154V308M372 308H428',
  'M488 154H568M528 154V308',
  'M628 154H684M656 154V308M628 308H684',
  'M744 308V154H754V186H770V218H786V250H802V282H818V308H828V154',
  'M944 154H896V166H880V296H896V308H948V236H926',
].join(' ');

const lap = [
  'M48 154 V274 Q48 308 70 308 Q83 308 92 269 Q108 207 127 270 Q138 308 153 308 Q168 308 168 286 V174 Q168 154 188 154',
  'H284 Q312 154 312 182 V288 Q312 308 332 308',
  'H380 Q400 308 400 288 V174 Q400 154 420 154',
  'H502 Q518 154 518 170 V288 A10 10 0 0 0 538 288 V170 Q538 154 554 154',
  'H636 Q656 154 656 174 V288 Q656 308 676 308',
  'H724 Q744 308 744 288 V176 Q744 141 761 180 L811 282 Q828 321 828 286 V174 Q828 154 848 154',
  'H858 Q880 154 880 177 V282 Q880 308 906 308 H930 Q948 308 948 290 V252 Q948 236 964 236',
  'Q980 236 980 216 V114 Q980 74 940 74 H88 Q48 74 48 114 Z',
].join(' ');
</script>

<template>
  <div class="circuit" aria-hidden="true">
    <div class="skyline">
      <svg viewBox="0 0 320 48" preserveAspectRatio="none">
        <path fill="#393765" d="M0 18h14v-6h6V9h9v5h8v4h12v-4h16v7h6v3h10v-6h6v-5h10v3h7v6h20v5h12v4h35v-4h21v-3h18v-8h11v6h7v-9h14v7h9v-4h6v-6h13v8h13v4h10v-7h10V8h8v10h9v30H0Z" />
        <path fill="#202343" d="M0 15h9v5h8v7h5v-4h9v-8h5V6h3V2h1v4h2v9h4v15h5v-7h5v-6h6v6h7v8h9v-5h12v7h8v-5h13v6h12v3h16v5h52v-5h10v-8h7v-4h3v4h7v4h9v-8h8v-3h9v6h8V16h4v-6h7v6h4v13h7v-7h13v7h5V11h5V8h4v3h4v14h5v-5h15v28H0Z" />
        <path stroke="#858bda" stroke-width="1.5" stroke-dasharray="2 2 1 4" d="M0 18h9M0 21h9M32 18h14M32 21h14M32 24h14M51 26h17M51 29h17M80 30h9M100 31h9M205 32h11M230 27h14M253 18h14M253 21h14M253 24h14M276 26h9M293 15h11M293 18h11M293 21h11M312 24h8" />
        <path stroke="#ffbb81" stroke-width="1.5" stroke-dasharray="2 4 2 6" d="M3 18h6M37 12h5M38 21h6M55 26h13M83 30h5M205 32h8M235 27h8M255 21h10M277 26h8M295 15h9M311 24h8" />
        <path fill="#111626" d="M0 32h13v-6h13v5h7v3h14v-2h4v-5h2v5h9v5h14v-3h9v4h25v3h13v3h73v-3h19v-2h11v-5h7v3h15v-3h21v-5h9v4h12v-9h10v11h7v-5h13v18H0Z" />
        <path fill="#ff878c" d="M39 1h1v1h-1zM259 8h1v1h-1zM297 6h1v1h-1z" />
      </svg>
    </div>
    <svg class="race" viewBox="0 0 1000 560" fill="none">
      <defs>
        <path id="live-lap" :d="lap" />
        <path id="live-letters" :d="letters" />
        <pattern id="live-finish" width="12" height="12" patternUnits="userSpaceOnUse">
          <path fill="#11152a" d="M0 0h12v12H0z" />
          <path fill="#d7efff" d="M0 0h6v6H0zM6 6h6v6H6z" />
        </pattern>
        <path id="live-star" d="M-2-8h4v6h6v4H2v6h-4V2h-6v-4h6Z" />
      </defs>
      <g fill="#b8c1ff">
        <use href="#live-star" x="122" y="32" />
        <use href="#live-star" x="350" y="383" />
        <use href="#live-star" x="793" y="107" />
        <use href="#live-star" x="871" y="376" />
      </g>
      <!-- 连接道与回程直道 -->
      <use href="#live-lap" stroke="#545c87" stroke-width="28" />
      <use href="#live-lap" stroke="#252c4d" stroke-width="22" />
      <use href="#live-lap" stroke="#8992b4" stroke-width="2" stroke-dasharray="10 12" />
      <path fill="url(#live-finish)" d="M492 62h24v24h-24z" />
      <path stroke="#b1bedb" stroke-width="4" d="M245 68h-6v4h-6v4h6v4h6m16-12h-6v4h-6v4h6v4h6M745 68h-6v4h-6v4h6v4h6m16-12h-6v4h-6v4h6v4h6" />
      <!-- 字母本身是高亮路面 -->
      <g stroke-linecap="square">
        <use href="#live-letters" stroke="#080f25" stroke-width="46" y="8" />
        <use href="#live-letters" stroke="#4979ba" stroke-width="40" y="6" />
        <use href="#live-letters" stroke="#b6f5ff" stroke-width="38" />
        <use href="#live-letters" stroke="#56678d" stroke-width="28" />
        <use href="#live-letters" stroke="#3c4b71" stroke-width="22" />
        <use href="#live-letters" stroke="#b9cbe2" stroke-width="3" stroke-dasharray="7 11" />
      </g>

      <g v-for="([team, body, trim, nose, helmet], index) in grid" :key="team" class="car" :data-team="team"
        :style="{ offsetPath: `path('${lap}')`, animationDelay: `calc(-1 * var(--lap-time) * ${index / grid.length})` }">
        <g transform="scale(2)">
          <path fill="#090f22" d="M-12-5h4v-1h5v2h7v-2h5v1h3V5H9v1H4V4h-7v2h-5V5h-4Z" />
          <path fill="#151628" d="M-9-6h5v3h-5zM-9 3h5v3h-5zM4-6h5v3H4zM4 3h5v3H4z"/>
          <path fill="#647086" d="M-9-6h5v1h-5zM-9 5h5v1h-5zM4-6h5v1H4zM4 5h5v1H4z" />
          <path :fill="body" d="M-11-5h2V5h-2ZM-9-1h3v-1h3v-2h6v2h2v1h6v2H5v1H3v2h-6V2h-3V1h-3Z" />
          <path :fill="trim" d="M-3-4h6v1h-6zM-3 3h6v1h-6zM-8-1h4v2h-4Z" />
          <path :fill="nose" d="M9-5h2V5H9ZM5-1h5v2H5Z" />
          <path fill="#101629" d="M-1-2h5v4h-5Z" />
          <path :fill="helmet" d="M0-1h3v2H0Z" />
          <path fill="#fff" d="M-5-1h3v1h-3zM0-1h1v1H0Z" />
          <path fill="#ff5067" d="M-12-1h1v2h-1Z" />
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.circuit {
  position:absolute; inset:0; pointer-events:none; display:grid; place-items:center; overflow:hidden;
  background:linear-gradient(#0c1121, #171e3c 54%, #332e5c 81%, #865985 98%);
}
.circuit::before {
  content:''; position:absolute; inset:0;
  background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='198' height='132'%3E%3Cpath fill='%23d4e0ff' fill-opacity='.45' d='M12 58h2v2h-2zM60 13h2v2h-2zM154 77h2v2h-2zM109 117h2v2h-2zM164 23h1v1h-1zM40 89h1v1h-1zM98 47h1v1h-1z'/%3E%3C/svg%3E");
}
svg { shape-rendering:crispEdges; }
.race { position:absolute; width:96%; height:94%; }
.skyline { position:absolute; bottom:0; width:100%; height:24%; }
.skyline svg { width:100%; height:100%; }
.car { --lap-time:14.5s; offset-anchor:0px 0px; animation:lap var(--lap-time) linear infinite; }
@keyframes lap { from { offset-distance:0%; } to { offset-distance:100%; } }
@media (prefers-reduced-motion: reduce) {
  .car { animation-play-state:paused; }
}
</style>
