<script setup lang="ts">
// 设置页：账户、主题、声音、同步和关于。
import { computed } from "vue";
import { f1, fmtSyncedAt, probeSite, syncNow } from "../stores/f1";
import { currentTheme, onAccent, setTheme, theme, THEMES } from "../styles/theme";
import Icon from "../ui/Icon.vue";
import OnlineAccount from './OnlineAccount.vue';
import RedeemCodes from './RedeemCodes.vue';
import { soundSettings, setInterfaceSound, setCardSound, setSoundVolume } from '../stores/sound';
import SettingsAbout from './SettingsAbout.vue';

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
    <header class="ui-page-header">
      <span class="ui-page-eyebrow">{{ f1.data.season }} · SETTINGS</span>
      <div class="ui-page-title-row">
        <h1 class="ui-page-title">设置</h1>
        <span class="ui-tag" :class="f1.sync.state === 'synced' ? 'gold' : 'light'">{{ stateLabel }}</span>
      </div>
    </header>

    <div class="settings-content ui-sections">
      <section id="settings-account" data-testid="settings-account" tabindex="-1">
        <h2 class="ui-label">账户</h2>
        <OnlineAccount auth />
      </section>

      <RedeemCodes />

      <section>
        <h2 class="ui-label">外观</h2>
        <div class="appearance ui-group">
          <div class="theme-title"><b>主题色</b><span>{{ currentTheme().name }} · {{ currentTheme().dark ? '深色' : '浅色' }}</span></div>
        <div class="themes" role="group" aria-label="主题色">
          <button
            v-for="t in THEMES" :key="t.id" type="button" class="theme"
            :class="{ on: theme.id === t.id }" :style="{ '--swatch': t.accent, color: onAccent(t.accent) }"
            :title="`${t.name} · ${t.note}`" :aria-label="t.name" :aria-pressed="theme.id === t.id"
            @click="setTheme(t.id)"
          >
            <Icon v-if="theme.id === t.id" name="check" :size="16" />
          </button>
        </div>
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
}
.settings-content {
  padding: 0 20px 28px 16px;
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

.appearance { padding:16px 20px; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:16px; }
.theme-title { display:grid; gap:4px; font-size:14px; }
.theme-title span { color:var(--ink-3); font-size:12px; }
.themes { display:grid; grid-template-columns:repeat(12,28px); gap:10px; }
.theme { display:grid; place-items:center; padding:0; border:1px solid #0001; border-radius:50%; width:28px; height:28px; background:var(--swatch); cursor:pointer; }
.theme:hover, .theme:focus-visible { outline:2px solid var(--ink-3); outline-offset:2px; }
.theme.on { outline:2px solid var(--ink); outline-offset:2px; }
@container panel (max-width: 690px) { .themes { grid-template-columns:repeat(6,28px); } }
</style>
