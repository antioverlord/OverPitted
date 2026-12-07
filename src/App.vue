<script setup lang="ts">
import MainPanel from "./panel/MainPanel.vue";
import { closePanel, isDesktop, openPanel, ui } from "./stores/ui";
import { boot } from "./stores/f1";
import { refreshOnline } from './stores/multiplayer';
import { initSeason } from './stores/season';
import { refreshSeasonContent } from './stores/season-content';

// Cached HTML parsing can be expensive. Start background updates after the first page is usable.
let syncStarted = false;
function startBackgroundSync() {
  if (syncStarted) return;
  syncStarted = true;
  setTimeout(() => {
    if (ui.page !== 'admin') void initSeason();
    void boot();
    void refreshSeasonContent().catch(() => { /* Keep bundled data and the last successful custom content when offline. */ });
    void refreshOnline().catch(() => { /* Prediction pages show connection state and retry automatically. */ });
  }, 0);
}
</script>

<template>
  <div class="desk">
    <div v-if="!isDesktop" class="wall" aria-hidden="true"></div>

    <Transition name="panel" :appear="!isDesktop">
      <MainPanel v-if="ui.panelOpen" @minimize="closePanel" @ready="startBackgroundSync" />
    </Transition>

    <button v-if="!ui.panelOpen && !isDesktop" type="button" class="relaunch ui-btn primary large" @click="openPanel()">
      打开面板
    </button>
  </div>
</template>

<style scoped>
.desk {
  position: fixed;
  inset: 0;
  overflow: hidden;
}
/* 桌面：深炭底色 + 红色细网格，面板浮在上面。 */
.wall {
  position: absolute;
  inset: 0;
  background: radial-gradient(120% 90% at 15% 0%, #332022 0%, #1d1416 42%, #140f10 72%, #0d0a0b 100%);
}
.wall::after {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(245, 49, 31, 0.09) 1px, transparent 1px),
    linear-gradient(90deg, rgba(245, 49, 31, 0.09) 1px, transparent 1px);
  background-size: 40px 40px;
  mask-image: radial-gradient(110% 90% at 50% 40%, #000 20%, transparent 82%);
}
.wall::before {
  content: "";
  position: absolute;
  left: -10%;
  right: -10%;
  top: 62%;
  height: 2px;
  background: linear-gradient(90deg, transparent, rgba(245, 49, 31, 0.5), transparent);
  filter: blur(1px);
}

.relaunch {
  position: absolute;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 30;
}

.panel-enter-active {
  animation: panel-in var(--dur-slow) var(--ease-out);
}
.panel-leave-active {
  transition:
    opacity var(--dur-fast) var(--ease-in),
    transform var(--dur-fast) var(--ease-in);
}
.panel-leave-to {
  opacity: 0;
  transform: translate(16px, -10px);
}
@keyframes panel-in {
  from {
    opacity: 0;
    transform: translate(-24px, 16px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .panel-enter-active {
    animation: none;
  }
}
</style>
