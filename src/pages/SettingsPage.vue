<script setup lang="ts">
// 设置页：账户、主题、声音、同步和关于。
import { computed } from "vue";
import { f1, fmtSyncedAt, probeSite, syncNow } from "../stores/f1";
import { setTheme, theme, THEMES, type ThemeDef } from "../styles/theme";
import Icon from "../ui/Icon.vue";
import OnlineAccount from './OnlineAccount.vue';
import RedeemCodes from './RedeemCodes.vue';
import { soundSettings, setInterfaceSound, setCardSound, setSoundVolume } from '../stores/sound';
import SettingsAbout from './SettingsAbout.vue';

/** 主题卡上的队徽：白 logo 配深色底；F1 主题没有队徽，画一面方格旗。 */
const logoOf = (t: ThemeDef) => (t.team ? (f1.data.teamLogos?.[t.team] ?? "") : "");

const stateLabel = computed(() =>
  f1.sync.state === "synced" ? "已同步" : f1.sync.state === "offline" ? "未同步" : "检测中",
);
const checked = computed(() => (f1.sync.checkedAt ? fmtSyncedAt(new Date(f1.sync.checkedAt).toISOString()) : "—"));

async function resync() {
  await syncNow();
}

</script>

<template>
  <section class="page ui-scroll">
    <header class="head">
      <span class="ui-eyebrow">{{ f1.data.season }} · SETTINGS</span>
      <div class="head-row">
        <h1>设置</h1>
        <span class="ui-tag" :class="f1.sync.state === 'synced' ? 'gold' : 'light'">{{ stateLabel }}</span>
      </div>
    </header>

    <div class="ui-sections">
      <section id="settings-account" data-testid="settings-account" tabindex="-1">
        <h2 class="ui-label">账户</h2>
        <OnlineAccount auth />
      </section>

      <RedeemCodes />

      <section>
        <h2 class="ui-label">主题 <small>{{ THEMES.length }}</small></h2>
        <div class="themes ui-scroll">
          <button
            v-for="t in THEMES" :key="t.id" type="button" class="theme"
            :class="{ on: theme.id === t.id }" :style="{ '--swatch': t.accent }"
            @click="setTheme(t.id)"
          >
            <span class="t-logo">
              <img v-if="logoOf(t)" :src="logoOf(t)" alt="" loading="lazy" />
              <i v-else class="t-flag" aria-hidden="true"><b>F1</b></i>
              <i class="t-dot" aria-hidden="true"></i>
            </span>
            <span class="t-main">
              <b>{{ t.name }}</b>
            </span>
          </button>
        </div>
      </section>

      <section>
        <h2 class="ui-label">声音</h2>
        <ul class="ui-group">
          <li class="ui-row">
            <label for="page-turn-sound">界面音效</label>
            <div class="ui-ctl">
              <span class="sound-state" aria-hidden="true">{{ soundSettings.interfaceEnabled ? '开启' : '关闭' }}</span>
              <input id="page-turn-sound" class="sound-toggle" type="checkbox" role="switch" :checked="soundSettings.interfaceEnabled" @change="setInterfaceSound(($event.target as HTMLInputElement).checked)" />
            </div>
          </li>
          <li class="ui-row">
            <label for="card-sound">卡面音效</label>
            <div class="ui-ctl">
              <span class="sound-state" aria-hidden="true">{{ soundSettings.cardEnabled ? '开启' : '关闭' }}</span>
              <input id="card-sound" class="sound-toggle" type="checkbox" role="switch" :checked="soundSettings.cardEnabled" @change="setCardSound(($event.target as HTMLInputElement).checked)" />
            </div>
          </li>
          <li class="ui-row">
            <label for="sound-volume">音量调节</label>
            <div class="ui-ctl sound-volume">
              <input id="sound-volume" class="ui-range" type="range" min="0" max="100" step="1" :value="soundSettings.volume" :style="{ '--fill': `${soundSettings.volume}%` }" :aria-valuetext="`${soundSettings.volume}%`" aria-describedby="sound-volume-hint" @input="setSoundVolume(Number(($event.target as HTMLInputElement).value))" />
              <output for="sound-volume">{{ soundSettings.volume }}%</output>
            </div>
          </li>
        </ul>
        <p id="sound-volume-hint" class="sound-hint">仅调整界面与卡面音效，不影响直播音量。</p>
      </section>

      <section>
        <h2 class="ui-label">同步</h2>
        <ul class="ui-group">
          <li class="ui-row">
            <span>官网状态</span>
            <div class="ui-ctl sync-state">
              <i class="lamp" :class="f1.sync.state"></i>
              <b>{{ stateLabel }}</b>
              <small>{{ f1.sync.detail || "尚未检测" }}</small>
            </div>
          </li>
          <li class="ui-row">
            <span>最近检测</span>
            <div class="ui-ctl"><b>{{ checked }}</b><small>{{ f1.sync.ms }} ms</small></div>
          </li>
          <li class="ui-row">
            <span>数据快照</span>
            <div class="ui-ctl">
              <b>{{ fmtSyncedAt(f1.data.syncedAt) }}</b>
              <small>{{ f1.live ? "实时抓取" : "随包快照" }}</small>
            </div>
          </li>
          <li class="ui-row">
            <span>抓取</span>
            <div class="ui-ctl">
              <button type="button" class="ui-btn primary small" :disabled="f1.busy" @click="resync">
                <Icon name="refresh" :size="14" />
                {{ f1.busy ? "抓取中…" : "重新同步" }}
              </button>
              <button type="button" class="ui-btn ghost small" @click="probeSite">检测官网</button>
            </div>
          </li>
          <li v-if="f1.error" class="ui-row">
            <span>错误</span>
            <div class="ui-ctl"><small class="err">{{ f1.error }}</small></div>
          </li>
        </ul>
      </section>

      <SettingsAbout />
    </div>
  </section>
</template>

<style scoped>
.page {
  height: 100%;
  overflow: auto;
  padding: 14px 20px 28px 16px;
}
.head-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 4px 0;
}
.head h1 {
  font: 800 var(--fs-title)/1.1 var(--font);
}
.head p {
  font-size: var(--fs-label);
  font-weight: 600;
  max-width: 60ch;
  margin-bottom: 14px;
}
.sync-state {
  width: 300px;
  gap: 8px;
}
.lamp {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--c-300);
  flex: none;
}
.lamp.synced {
  background: var(--ok);
  box-shadow: 0 0 0 3px rgba(47, 158, 104, 0.18);
}
.lamp.offline {
  background: var(--bad);
  box-shadow: 0 0 0 3px rgba(217, 72, 63, 0.16);
}
.ui-ctl {
  width: auto;
  flex: 1;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}
.ui-ctl b {
  font-weight: 800;
}
.sound-toggle {
  appearance: none;
  position: relative;
  width: 42px;
  height: 24px;
  margin: 0;
  flex: none;
  border: 0;
  border-radius: 999px;
  background: var(--c-200);
  cursor: pointer;
  transition: background var(--dur-fast);
}
.sound-toggle::after {
  content: '';
  position: absolute;
  inset: 3px auto auto 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 3px rgba(var(--shadow-rgb), .22);
  transition: transform var(--dur-fast);
}
.sound-toggle:checked { background: var(--c-500); }
.sound-toggle:checked::after { transform: translateX(18px); }
.sound-state { color: var(--ink-3); font-size: var(--fs-label); }
.sound-volume { max-width: 300px; }
.sound-volume input { min-width: 40px; }
.sound-volume output { min-width: 48px; text-align: right; font-variant-numeric: tabular-nums; }
.sound-hint { margin: 8px 0 0; color: var(--ink-3); font-size: var(--fs-caption); }
.ui-ctl small {
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
}
.ui-ctl.wrap {
  flex-wrap: wrap;
  justify-content: flex-end;
}
.err {
  color: var(--bad);
  font-weight: 700;
}

/* 主题：横向滑动的一排卡，每张是队徽 + 英文名。 */
.themes {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px 2px 10px;
  scroll-snap-type: x proximity;
}
.theme {
  position: relative;
  flex: 0 0 176px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 0;
  border-radius: var(--radius-m);
  background: var(--surface);
  box-shadow: var(--shadow-paper);
  font: inherit;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  scroll-snap-align: start;
  transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out);
}
.theme:hover {
  transform: translateY(-2px);
}
.theme.on {
  box-shadow: var(--shadow-paper), inset 0 0 0 2px var(--swatch);
}
/* 队徽底：深色块，白色 logo 才看得见。 */
.t-logo {
  position: relative;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  background: #141416;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.t-logo img {
  max-width: 30px;
  max-height: 22px;
  object-fit: contain;
}
.t-flag {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  background:
    repeating-conic-gradient(#fff 0 25%, #141416 0 50%) 0 0 / 12px 12px;
}
.t-flag b {
  font: 900 13px/1 var(--font-latin);
  color: #fff;
  background: #141416;
  padding: 1px 4px;
  border-radius: 3px;
  letter-spacing: 0.04em;
}
/* 右下角一小块强调色，主题色的身份靠它。 */
.t-dot {
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--swatch);
  box-shadow: 0 0 0 1.5px #141416;
}
.t-main {
  min-width: 0;
}
.t-main b {
  display: block;
  font: 800 var(--fs-body)/1.15 var(--font-latin);
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
