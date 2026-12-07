<template>
  <span class="collection-back" aria-hidden="true" data-testid="overpitted-card-back">
    <span class="back-inlay"></span>
    <span class="back-corner corner-top"></span><span class="back-corner corner-bottom"></span>
    <span class="back-emblem"><img src="/branding/overpitted-tire.svg" alt="" draggable="false" /></span>
    <svg class="back-circuit" viewBox="0 0 240 120" fill="none" focusable="false">
      <path class="circuit-edge" d="M35 96h108q13 0 20-11l13-21q3-5 9-5h24q12 0 12-12V29q0-12-12-12h-37q-9 0-14 7l-13 19q-4 6-11 6h-23q-8 0-13 7l-8 11q-4 6-11 6H56q-9 0-12-9L32 35q-3-8-10-5t-4 12l8 44q2 10 9 10Z" />
      <path class="circuit-line" d="M35 96h108q13 0 20-11l13-21q3-5 9-5h24q12 0 12-12V29q0-12-12-12h-37q-9 0-14 7l-13 19q-4 6-11 6h-23q-8 0-13 7l-8 11q-4 6-11 6H56q-9 0-12-9L32 35q-3-8-10-5t-4 12l8 44q2 10 9 10Z" />
      <path class="circuit-start" d="M68 90v12m5-12v12" />
    </svg>
    <span class="back-sheen"></span>
  </span>
</template>

<style scoped>
.collection-back { position:relative; display:block; width:100%; height:100%; overflow:hidden; isolation:isolate; container-type:size; color:#f4e6e8; background:radial-gradient(ellipse at 80% 0,#4a424e88,transparent 55%),linear-gradient(145deg,#26242d,#10121a 67%,#25212d); }
.collection-back::before { content:''; position:absolute; inset:0; background:repeating-linear-gradient(125deg,#ffffff04 0 1px,transparent 1px 6px); opacity:.7; }
.back-inlay { position:absolute; inset:4.4%; border:1px solid #e2c8d06e; border-radius:3px; box-shadow:0 0 0 2px #0b0e1499,inset 0 0 0 3px #11121a; }
.back-inlay::after { content:''; position:absolute; inset:4px; border:1px solid #c5b5ca26; border-radius:1px; }
.back-corner { position:absolute; width:20%; height:10%; border-color:#ffb6c9; border-style:solid; z-index:1; }
.corner-top { top:4.4%; left:4.4%; border-width:2px 0 0 2px; }
.corner-bottom { bottom:4.4%; right:4.4%; border-width:0 2px 2px 0; }
.back-emblem { position:absolute; width:58%; aspect-ratio:1; left:21%; top:16%; display:grid; place-items:center; }
.back-emblem img { display:block; width:100%; height:100%; filter:drop-shadow(0 4px 8px #0007); }
.back-circuit { position:absolute; left:12%; top:65%; width:76%; height:22%; stroke-linecap:round; stroke-linejoin:round; }
.circuit-edge { stroke:#e6b9cc16; stroke-width:9; }
.circuit-line { stroke:#dfb4c5a6; stroke-width:2; }
.circuit-start { stroke:#f8d4e3; stroke-width:1.5; }
.back-sheen { position:absolute; inset:0; pointer-events:none; background:linear-gradient(125deg,transparent 5%,#ffeef306 27%,transparent 46%,#b4caff07 73%,transparent 95%); }
</style>
