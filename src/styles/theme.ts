/**
 * 主题：每个主题只有一个强调色 + 明暗两套底色，其余色阶由强调色推导，
 * 所以加一个主题只要在 THEMES 里写一行。切换结果写进 localStorage。
 */
import { reactive } from "vue";

export interface ThemeDef {
  id: string;
  /** 车队英文名，也是列表上显示的名字。 */
  name: string;
  /** 强调色，同时是色块。 */
  accent: string;
  /** 深色底（黑底车队主题）。 */
  dark: boolean;
  /** 一句话说明，显示在名字下面。 */
  note: string;
  /** 对应 f1 数据里的车队名，用来取主色/队徽；F1 主题留空。 */
  team: string;
}

export const THEMES: ThemeDef[] = [
  { id: "f1", name: "F1", accent: "#E10600", dark: false, note: "官方红 · 浅色", team: "" },
  { id: "mercedes", name: "Mercedes", accent: "#27F4D2", dark: true, note: "马石油绿 · 黑色底", team: "Mercedes" },
  { id: "ferrari", name: "Ferrari", accent: "#E8002D", dark: false, note: "跃马红 · 浅色", team: "Ferrari" },
  { id: "mclaren", name: "McLaren", accent: "#FF8000", dark: false, note: "木瓜橙 · 浅色", team: "McLaren" },
  { id: "redbull", name: "Red Bull", accent: "#3671C6", dark: true, note: "深蓝 · 黑色底", team: "Red Bull Racing" },
  { id: "aston", name: "Aston Martin", accent: "#229971", dark: true, note: "英伦绿 · 黑色底", team: "Aston Martin" },
  { id: "alpine", name: "Alpine", accent: "#00A1E8", dark: true, note: "蓝 · 黑色底", team: "Alpine" },
  { id: "williams", name: "Williams", accent: "#1868DB", dark: false, note: "皇家蓝 · 浅色", team: "Williams" },
  { id: "racingbulls", name: "Racing Bulls", accent: "#6692FF", dark: false, note: "浅蓝 · 白色底", team: "Racing Bulls" },
  { id: "haas", name: "Haas", accent: "#B6BABD", dark: true, note: "银灰 · 黑色底", team: "Haas F1 Team" },
  { id: "audi", name: "Audi", accent: "#FF2D00", dark: false, note: "赤红 · 浅色", team: "Audi" },
  { id: "cadillac", name: "Cadillac", accent: "#AAAAAD", dark: true, note: "金属银 · 黑色底", team: "Cadillac" },
];

const KEY = "overpitted.theme";

const readStored = (): string => {
  try {
    const id = localStorage.getItem(KEY);
    return THEMES.some((t) => t.id === id) ? (id as string) : "f1";
  } catch {
    return "f1";
  }
};

export const theme = reactive({ id: readStored() });

// ---- 颜色工具
const parse = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
};
const toHex = (rgb: number[]) =>
  `#${rgb.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: string, b: string, t: number) => {
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  return toHex([r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t]);
};
const lum = (hex: string) => {
  const [r, g, b] = parse(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};
/** 强调色上的文字色。 */
export const onAccent = (hex: string) => (lum(hex) > 0.58 ? "#12100F" : "#FFFFFF");

/**
 * 由一个强调色推导整套变量。底色以白 / 黑为主（中性灰阶），
 * 强调色只落在按钮、选中项、进度条这些"有动作"的地方。
 */
export function buildVars(accent: string, dark: boolean): Record<string, string> {
  const white = "#FFFFFF";
  const black = "#000000";
  const [r, g, b] = parse(accent);
  const base = { "--c-500": accent, "--c-500-rgb": `${r}, ${g}, ${b}`, "--shadow-rgb": "0, 0, 0" };

  if (!dark) {
    return {
      ...base,
      /* 中性灰阶：页面底、分隔线、键帽 lip */
      "--c-50": "#F7F7F8",
      "--c-100": "#EDEDEF",
      "--c-200": "#E1E1E6",
      "--c-300": "#C9C9D1",
      /* 强调色的亮 / 暗阶，只用于强调色系的元素 */
      "--c-400": mix(accent, white, 0.24),
      "--c-600": mix(accent, black, 0.18),
      "--c-700": mix(accent, black, 0.44),
      "--c-800": mix(accent, black, 0.64),
      "--c-900": mix(accent, black, 0.8),
      "--c-900-rgb": parse(mix(accent, black, 0.8)).join(", "),
      "--surface": white,
      "--ink": "#17171A",
      "--ink-2": "#4A4A52",
      "--ink-3": "#74747E",
      "--on-ink": white,
      "--key-white-shade": "#FAFAFB",
      "--key-top-base": white,
      "--key-top-hover": white,
      "--key-bottom-base": "#FAFAFB",
      "--on-accent": onAccent(accent),
    };
  }

  return {
    ...base,
    "--c-50": "#0C0C0E",
    "--c-100": "#1A1A1E",
    "--c-200": "#2A2A30",
    "--c-300": "#3D3D45",
    "--c-400": mix(accent, white, 0.28),
    "--c-600": mix(accent, black, 0.2),
    "--c-700": mix(accent, white, 0.44),
    "--c-800": mix(accent, white, 0.62),
    "--c-900": mix(accent, white, 0.8),
    "--c-900-rgb": "12, 12, 14",
    "--surface": "#141418",
    "--ink": "#F2F3F5",
    "--ink-2": "#C3C6CC",
    "--ink-3": "#8E939C",
    "--on-ink": "#0B0B0D",
    "--key-white-shade": "#1B1B20",
    "--key-top-base": "#1E1E23",
    "--key-top-hover": "#26262C",
    "--key-bottom-base": "#19191E",
    "--on-accent": onAccent(accent),
  };
}

export function applyTheme(id: string = theme.id): void {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0]!;
  const root = document.documentElement;
  const vars = buildVars(t.accent, t.dark);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = t.dark ? "dark" : "light";
  root.style.colorScheme = t.dark ? "dark" : "light";
}

export function setTheme(id: string): void {
  theme.id = THEMES.some((t) => t.id === id) ? id : "f1";
  applyTheme(theme.id);
  try {
    localStorage.setItem(KEY, theme.id);
  } catch {
    /* 隐私模式下写不了，忽略 */
  }
}

export const currentTheme = (): ThemeDef => THEMES.find((t) => t.id === theme.id) ?? THEMES[0]!;
