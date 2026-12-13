import { createApp } from "vue";
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/800.css";
import "@fontsource/noto-sans-sc/900.css";
import "./styles/tokens.css";
import "./styles/base.css";
import App from "./App.vue";
import { applyTheme, theme } from "./styles/theme";
import { initializeOnline } from "./stores/multiplayer";

// HTML 已在首帧前恢复主题；挂载前再次与响应式主题状态保持一致。
applyTheme(theme.id);
void initializeOnline().finally(() => createApp(App).mount("#app"));
