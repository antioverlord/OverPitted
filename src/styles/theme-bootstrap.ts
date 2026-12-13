// Bundled into a classic inline script in <head>, before the first body paint.
// Keep this dependency tree free of Vue and application stores.
import { applyThemeVariables, readStoredTheme } from "./theme-palette";

applyThemeVariables(readStoredTheme());
