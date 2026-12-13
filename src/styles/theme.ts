import { reactive } from "vue";
import { THEMES, THEME_STORAGE_KEY, applyThemeVariables, readStoredTheme, type ThemeDef } from "./theme-palette";

export { THEMES, buildVars, onAccent, type ThemeDef } from "./theme-palette";

export const theme = reactive({ id: readStoredTheme() });

export function applyTheme(id: string = theme.id): void {
  applyThemeVariables(id);
}

export function setTheme(id: string): void {
  theme.id = THEMES.some((t) => t.id === id) ? id : "f1";
  applyTheme(theme.id);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme.id);
  } catch {
    /* 隐私模式下写不了，忽略 */
  }
}

export const currentTheme = (): ThemeDef => THEMES.find((t) => t.id === theme.id) ?? THEMES[0]!;
