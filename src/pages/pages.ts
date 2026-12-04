import { DESKTOP_BUILD, isDesktop } from '../stores/runtime';
/** 侧边栏的页面：改这里就等于改导航顺序与换页挡板上的大字。 */
export type PageId = "news" | "schedule" | "live" | "timing" | "data" | "predict" | "gacha" | "rank" | "admin" | "profile" | "settings";

export interface NavItem {
  id: PageId;
  label: string;
  en: string;
  icon: string;
}

const ALL_NAV: NavItem[] = [
  { id: "news", label: "新闻", en: "NEWS", icon: "newspaper" },
  { id: "schedule", label: "日程", en: "SCHEDULE", icon: "calendar" },
  { id: "data", label: "数据", en: "DATA", icon: "chart" },
  { id: "profile", label: "介绍", en: "PROFILE", icon: "people" },
  { id: "live", label: "直播", en: "LIVE", icon: "play" },
  { id: "timing", label: "实时", en: "TIMING", icon: "clock" },
  { id: "predict", label: "预测", en: "PREDICT", icon: "coin" },
  { id: "gacha", label: "抽卡", en: "CARDS", icon: "card" },
  { id: "rank", label: "排名", en: "RANKING", icon: "trophy" },
  ...(!DESKTOP_BUILD ? [{ id: "admin", label: "管理", en: "ADMIN", icon: "gear" } as NavItem] : []),
  { id: "settings", label: "设置", en: "SETTINGS", icon: "gear" },
];

// Players use the desktop client; administration lives in the browser.
export const NAV = ALL_NAV.filter(n => n.id !== 'admin' || !isDesktop);
