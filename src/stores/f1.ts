import { reactive } from "vue";
import snapshot from "../data/f1.json";
import type { F1Data, Race, Session } from "../data/types";
import { hasF1Service } from './runtime';

const SOURCE_URLS = {
  schedule: `https://www.formula1.com/en/racing/${(snapshot as { season?: number }).season ?? 2026}`,
  results: `https://www.formula1.com/en/results/${(snapshot as { season?: number }).season ?? 2026}/races`,
  standings: `https://www.formula1.com/en/results/${(snapshot as { season?: number }).season ?? 2026}/drivers`,
  drivers: "https://www.formula1.com/en/drivers",
  teams: "https://www.formula1.com/en/teams",
};

/** 先显示随包和本地数据，后台核对官网，只有变化时替换。 */
export const f1 = reactive({
  data: snapshot as unknown as F1Data,
  /** 数据是随包快照还是刚抓的。 */
  live: false,
  busy: false,
  error: "",
  /** 官网可达性：决定顶栏显示「已同步 / 未同步」。 */
  sync: {
    state: "unknown" as "unknown" | "synced" | "offline" | "snapshot",
    checkedAt: 0,
    ms: 0,
    detail: "",
  },
});

export const sourceUrls = SOURCE_URLS;

/** 当前选中的分站（日程页 ↔ 数据页联动）。?race=china 可以直接指定。 */
export const picked = reactive({
  slug: (typeof location === "undefined" ? "" : new URLSearchParams(location.search).get("race")) ?? "",
});

const pad = (n: number) => String(n).padStart(2, "0");

/** 电脑本地时区，例如 Asia/Shanghai。 */
export const localZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "本机时区";
  } catch {
    return "本机时区";
  }
})();

function parts(iso: string, zone?: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const opt: Intl.DateTimeFormatOptions = {
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(zone ? { timeZone: zone } : {}),
  };
  try {
    const list = new Intl.DateTimeFormat("zh-CN", opt).formatToParts(d);
    const get = (t: string) => list.find((p) => p.type === t)?.value ?? "";
    return {
      month: get("month"),
      day: get("day"),
      weekday: get("weekday"),
      hour: get("hour"),
      minute: get("minute"),
    };
  } catch {
    return null;
  }
}

export interface Stamp {
  date: string;
  weekday: string;
  time: string;
  full: string;
}

/** 按指定时区格式化一个 UTC 时间。 */
export function stamp(iso: string, zone?: string): Stamp {
  const p = parts(iso, zone);
  if (!p) return { date: "—", weekday: "", time: "—", full: "—" };
  const date = `${Number(p.month)}月${Number(p.day)}日`;
  return { date, weekday: p.weekday, time: `${p.hour}:${p.minute}`, full: `${date} ${p.weekday} ${p.hour}:${p.minute}` };
}

/** 赛道当地时间。 */
export const trackStamp = (iso: string, race: Race) => stamp(iso, race.tz);
/** 电脑本地时间。 */
export const localStamp = (iso: string) => stamp(iso);

export type SessionState = "done" | "live" | "next" | "soon";

/** 场次状态：已结束 / 进行中 / 未开始。 */
export function sessionState(s: Session, now = Date.now()): SessionState {
  const start = Date.parse(s.startUtc);
  const end = Date.parse(s.endUtc || s.startUtc);
  if (Number.isNaN(start)) return "soon";
  if (now > (Number.isNaN(end) ? start : end)) return "done";
  if (now >= start) return "live";
  return "next";
}

/** 该站最后一场结束时间，用来判断整站是否已结束。 */
export function raceOver(race: Race, now = Date.now()): boolean {
  const last = race.sessions[race.sessions.length - 1];
  if (!last) {
    // 老赛季没有场次数据，用日期兜底；日期也没有就当作已经结束。
    const end = Date.parse(race.endDate || race.startDate || "");
    return Number.isNaN(end) ? true : now > end;
  }
  const end = Date.parse(last.endUtc || last.startUtc);
  return !Number.isNaN(end) && now > end;
}

/** 下一场（按时间最近的未开始场次）。 */
export function nextSession(race: Race, now = Date.now()): Session | null {
  return race.sessions.find((s) => Date.parse(s.startUtc) > now) ?? null;
}

export const seasonLabel = () => `${f1.data.season} 赛季`;

export const raceWindow = (race: Race) => {
  const a = trackStamp(race.sessions[0]?.startUtc ?? race.startDate, race);
  const b = trackStamp(race.sessions[race.sessions.length - 1]?.endUtc ?? race.endDate, race);
  return `${a.date} – ${b.date}`;
};

let dataRevision = 0;
let checking: Promise<void> | undefined;

/** 用户主动同步或补齐数据时，让较早的后台响应失效。 */
export function markCurrentDataChanged(): void { dataRevision += 1; }

/** 联网后轻量核对；网络失败仍保留当前可见的本地数据。 */
export async function probeSite(): Promise<void> {
  if (!hasF1Service) {
    f1.sync = { state: 'snapshot', checkedAt: Date.now(), ms: 0, detail: '网页使用随包赛事数据；实时官网数据由桌面客户端同步' };
    return;
  }
  if (f1.busy) return;
  if (checking) return checking;
  const revision = dataRevision;
  checking = (async () => {
    f1.sync.state = "unknown";
    const t0 = performance.now();
    try {
      const res = await fetch("/f1/check", { method: "POST", cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json() as { data?: F1Data; checkedAt?: string | number; changed?: boolean; offline?: boolean };
      if (!body.data?.races?.length) throw new Error('官网核对返回异常');
      if (revision !== dataRevision) return;
      if (body.changed && !body.offline) {
        f1.data = body.data;
        f1.live = true;
        markCurrentDataChanged();
      }
      f1.sync = {
        state: body.offline ? "offline" : "synced", checkedAt: Date.now(),
        ms: Math.round(performance.now() - t0),
        detail: body.offline ? "官网暂不可用，继续使用本地数据" : body.changed ? "官网有更新，已保存到本地" : "已核对官网，继续使用本地数据",
      };
    } catch {
      if (revision === dataRevision) f1.sync = { state: "offline", checkedAt: Date.now(), ms: Math.round(performance.now() - t0), detail: "官网暂不可用，继续使用本地数据" };
    }
  })().finally(() => { checking = undefined; });
  return checking;
}

/** 手动同步可核对官网索引无法反映的详细表格修订。 */
export async function syncNow(): Promise<void> {
  if (!hasF1Service) {
    f1.error = '此网页使用随包赛事数据，请在桌面客户端同步官网数据。';
    return;
  }
  f1.busy = true;
  markCurrentDataChanged();
  f1.error = "";
  try {
    const res = await fetch("/f1/sync", { method: "POST" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    f1.data = (await res.json()) as F1Data;
    f1.live = true;
    f1.sync = { state: "synced", checkedAt: Date.now(), ms: 0, detail: "已重新抓取 formula1.com" };
  } catch (e) {
    f1.error = `抓取失败：${String((e as Error)?.message ?? e)}`;
    f1.sync = { state: "offline", checkedAt: Date.now(), ms: 0, detail: "同步未完成，继续使用本地数据" };
  } finally {
    f1.busy = false;
  }
}

/** 启动先读取本地文件；数据立即可见，随后在后台核对官网。 */
export async function boot(): Promise<void> {
  if (!hasF1Service) { await probeSite(); return; }
  const revision = dataRevision;
  try {
    const res = await fetch("/f1/data", { cache: "no-store" });
    if (res.ok) {
      const body = (await res.json()) as F1Data;
      if (body?.races?.length && revision === dataRevision) {
        f1.data = body;
        f1.live = true;
      }
    }
  } catch {
    /* 本地接口不可用时继续显示随包快照。 */
  }
  await probeSite();
}

if (typeof window !== 'undefined') window.addEventListener('online', () => { void probeSite(); });

export const fmtSyncedAt = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
