import { reactive } from "vue";
import { NAV, type PageId } from "../pages/pages";
import { isDesktop } from './runtime';
export { isDesktop } from './runtime';

/** 深链：?page=data 直接打开某页，?race=china 选中某站。 */
const params = typeof location === "undefined" ? null : new URLSearchParams(location.search);
const pageParam = params?.get("page") ?? "";
const firstPage: PageId = NAV.some((n) => n.id === pageParam) ? (pageParam as PageId) : "news";

const NAME_KEY = "overpitted.name";
const DEFAULT_NAME = "玩家";

const readName = (): string => {
  try {
    const v = (localStorage.getItem(NAME_KEY) ?? "").trim();
    return v || DEFAULT_NAME;
  } catch {
    return DEFAULT_NAME;
  }
};

/** 桌面版（Electron）里面板就是窗口，直接铺满。 */

/** 面板与页面状态。 */
export const ui = reactive({
  panelOpen: true,
  page: firstPage,
  circuitTarget: null as { slug: string; year: number } | null,
  panelX: -1,
  panelY: -1,
  /** 全屏：面板铺满窗口（桌面版默认就是）。 */
  fullscreen: isDesktop,
  /** 排行榜与设置里显示的名字。 */
  userName: readName(),
});

export function setUserName(name: string): void {
  const next = name.trim().slice(0, 16) || DEFAULT_NAME;
  ui.userName = next;
  try {
    localStorage.setItem(NAME_KEY, next);
  } catch {
    /* ignore */
  }
}

export function openPanel(page?: PageId): void {
  if (page) go(page);
  ui.panelOpen = true;
}

export function closePanel(): void {
  ui.panelOpen = false;
}

export function togglePanel(): void {
  ui.panelOpen = !ui.panelOpen;
}

export function go(page: PageId): void {
  if (NAV.some(n => n.id === page)) ui.page = page;
}

export function openCircuit(slug: string, year: number): void {
  ui.circuitTarget = { slug, year };
  ui.page = "profile";
}

export const isPage = (id: string): id is PageId => NAV.some((n) => n.id === id);
