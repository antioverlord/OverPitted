import { createApp } from "vue";
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/800.css";
import "@fontsource/noto-sans-sc/900.css";
import "./styles/tokens.css";
import "./styles/base.css";
import App from "./App.vue";
import { applyTheme, theme } from "./styles/theme";
import { initSeason } from "./stores/season";
import { initializeOnline } from "./stores/multiplayer";
import { ui } from './stores/ui';

// 先上主题，再挂组件，免得首帧闪一下默认配色。
applyTheme(theme.id);
void initializeOnline().finally(() => createApp(App).mount("#app"));
if (ui.page !== 'admin') void initSeason();
