/**
 * 从 formula1.com 抓取 2026 赛季：赛历、每站结果、车手/车队积分榜、车手与车队介绍。
 * 只依赖 cheerio + 全局 fetch，Node 18+ 可直接运行。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { load } from "cheerio";
import { colorForTeam } from "./team-colors.mjs";
import { CIRCUIT_PHOTOS } from "./circuit-photos.mjs";
import { backfillSeason } from "./schedule-backfill.mjs";

const BASE = "https://www.formula1.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
// Electron sets its user-data directory after imports; resolve the cache root when it is used.
const cacheDir = () => join(process.env.OVP_CACHE_DIR ?? ".cache", "f1");
export const SEASON = 2026;

/** 赛道所在时区（IANA）。用于把 UTC 场次时间换算成赛道当地时间。 */
export const TRACK_TZ = {
  australia: "Australia/Melbourne",
  china: "Asia/Shanghai",
  japan: "Asia/Tokyo",
  bahrain: "Asia/Bahrain",
  "saudi-arabia": "Asia/Riyadh",
  miami: "America/New_York",
  canada: "America/Toronto",
  monaco: "Europe/Monaco",
  "barcelona-catalunya": "Europe/Madrid",
  spain: "Europe/Madrid",
  austria: "Europe/Vienna",
  "great-britain": "Europe/London",
  belgium: "Europe/Brussels",
  hungary: "Europe/Budapest",
  netherlands: "Europe/Amsterdam",
  italy: "Europe/Rome",
  azerbaijan: "Asia/Baku",
  singapore: "Asia/Singapore",
  "united-states": "America/Chicago",
  mexico: "America/Mexico_City",
  brazil: "America/Sao_Paulo",
  "las-vegas": "America/Los_Angeles",
  qatar: "Asia/Qatar",
  france: "Europe/Paris",
  germany: "Europe/Berlin",
  eifel: "Europe/Berlin",
  russia: "Europe/Moscow",
  portugal: "Europe/Lisbon",
  turkey: "Europe/Istanbul",
  "t-rkiye": "Europe/Istanbul",
  "emilia-romagna": "Europe/Rome",
  emiliaromagna: "Europe/Rome",
  tuscany: "Europe/Rome",
  styria: "Europe/Vienna",
  sakhir: "Asia/Bahrain",
  "70th-anniversary": "Europe/London",
  "united-arab-emirates": "Asia/Dubai",
  "abu-dhabi": "Asia/Dubai",
  "pre-season-testing-1": "Asia/Bahrain",
  "pre-season-testing-2": "Asia/Bahrain",
};

/** 场次英文名 → 中文标签 + 排序权重。 */
const SESSION_LABEL = [
  [/^practice 1/i, "fp1", "练习赛 1", 1],
  [/^practice 2/i, "fp2", "练习赛 2", 2],
  [/^practice 3/i, "fp3", "练习赛 3", 3],
  [/^practice\s*(?:-|$)/i, "fp1", "练习赛", 1],
  [/^sprint shootout|^sprint qualifying/i, "sprint-q", "冲刺排位", 4],
  [/^sprint/i, "sprint", "冲刺赛", 5],
  [/^qualifying/i, "qualifying", "排位赛", 6],
  [/^race/i, "race", "正赛", 7],
];

/** 结果索引里的 slug 与赛程页的 slug 偶尔不同（阿布扎比、土耳其）。 */
const RACING_SLUG_ALIAS = { "abu-dhabi": "united-arab-emirates", "t-rkiye": "turkey" };
/** 赛程页抓不到时，用 slug 拼标题；这几个特殊的按官方写法来。 */
const TITLE_FIX = {
  "t-rkiye": "Türkiye Grand Prix",
  "emilia-romagna": "Emilia Romagna Grand Prix",
  "great-britain": "British Grand Prix",
  "united-states": "United States Grand Prix",
  "abu-dhabi": "Abu Dhabi Grand Prix",
};
const racingSlug = (slug, year = SEASON) => slug === "emilia-romagna" && year >= 2022 ? "emiliaromagna" : slug === "eifel" ? "germany" : RACING_SLUG_ALIAS[slug] ?? slug;

/** 这些 slug 不是现役车手/车队（站点地图里混着索引页）。 */
const SKIP_SLUGS = new Set(["hall-of-fame"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cachePath(url) {
  const h = createHash("sha1").update(url).digest("hex").slice(0, 16);
  return join(cacheDir(), `${h}.html`);
}

async function getHtml(url, { cache = true, retries = 2 } = {}) {
  if (cache) {
    const p = cachePath(url);
    if (existsSync(p)) {
      const html = await readFile(p, "utf8");
      // A warm cache can contain hundreds of pages. Let window IPC and local
      // resource requests run before the caller synchronously parses each page.
      await yieldToEventLoop();
      return html;
    }
  }
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", Accept: "text/html,application/xhtml+xml" },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (cache) {
        mkdirSync(cacheDir(), { recursive: true });
        writeFileSync(cachePath(url), html);
      }
      await yieldToEventLoop();
      return html;
    } catch (e) {
      lastErr = e;
      await sleep(400 * (i + 1));
    }
  }
  throw new Error(`${url} → ${lastErr?.message ?? lastErr}`);
}

/** 限并发 map。 */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const at = i++;
      out[at] = await fn(items[at], at);
    }
  });
  await Promise.all(workers);
  return out;
}

const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();

/** "Lando\nNorrisNOR" → { name: "Lando Norris", code: "NOR" } */
function splitName(text) {
  const raw = clean(text);
  const m = /^(.*?)\s*([A-Z]{3})$/.exec(raw);
  if (m) return { name: clean(m[1]), code: m[2] };
  return { name: raw, code: "" };
}

function parseTable($, table) {
  const head = $(table)
    .find("thead th")
    .map((_, th) => clean($(th).text()))
    .get();
  const col = (needle) => head.findIndex((h) => h.toLowerCase().includes(needle.toLowerCase()));
  const iPos = Math.max(col("pos"), 0);
  const iNo = col("no");
  const iDriver = col("driver");
  const iTeam = col("team");
  const iLaps = col("laps");
  const iTime = head.findIndex((h) => /time/i.test(h));
  const iPts = head.findIndex((h) => /pts|points/i.test(h));
  const iQ = ["Q1", "Q2", "Q3"].map((q) => head.findIndex((h) => h.toUpperCase() === q));
  const rows = [];
  $(table)
    .find("tbody tr")
    .each((_, tr) => {
      const cells = $(tr).find("td");
      if (!cells.length) return;
      const text = (i) => (i >= 0 ? clean($(cells[i]).text()) : "");
      const driverCell = iDriver >= 0 ? $(cells[iDriver]) : $(cells[2]);
      const imgTag = driverCell.find("img").first();
      const img = imgTag.attr("src") ?? "";
      const color =
        /background-color:\s*(#[0-9a-f]{3,8})/i.exec(imgTag.attr("style") ?? "")?.[1] ??
        /background-color:\s*(#[0-9a-f]{3,8})/i.exec(driverCell.find("[style*='background-color']").attr("style") ?? "")?.[1] ??
        "";
      const teamCell = iTeam >= 0 ? $(cells[iTeam]) : $(cells[3]);
      const name = splitName(driverCell.text());
      rows.push({
        pos: text(iPos),
        no: text(iNo),
        driver: name.name,
        code: name.code,
        team: clean(teamCell.text()),
        teamLogo: teamCell.find("img").first().attr("src") ?? "",
        laps: text(iLaps),
        time: text(iTime),
        points: text(iPts),
        q1: text(iQ[0]),
        q2: text(iQ[1]),
        q3: text(iQ[2]),
        img,
        color,
        cells: cells.map((__, c) => clean($(c).text())).get(),
      });
    });
  return { head, rows };
}

/** 页面上所有 DataGrid 的 dt/dd 对，按出现顺序保留（DNFs 等键会出现两次）。 */
function gridItems($) {
  const items = [];
  $('[class*="DataGrid-module_item"]').each((_, item) => {
    const k = clean($(item).find("dt").text());
    const v = clean($(item).find("dd").text());
    if (k) items.push([k, v]);
  });
  return items;
}
/** 取第 nth 次出现的键值。 */
const pick = (items, key, nth = 0) => items.filter(([k]) => k === key)[nth]?.[1] ?? "";

const num = (s) => {
  const n = Number(String(s).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** 车手页：赛季统计 + 生涯统计 + 基本资料 + 号码图 + 官网可访问色。 */
function parseDriverPage($, slug) {
  const title = clean($("title").text()).split(" - F1")[0];
  const items = gridItems($);
  const text = clean($("main").text());
  const html = $.html();
  const images = [];
  $("img").each((_, el) => {
    const s = $(el).attr("src") ?? "";
    if (/common\/f1\/(2026|2025)\//.test(s) && !/logo/i.test(s)) images.push(s);
  });
  // 号码图：页面上用 mask-image 贴的白色号码，URL 里带 number。
  const masks = [];
  $("[style*='mask-image']").each((_, el) => {
    const s = $(el).attr("style") ?? "";
    const hit = /mask-image:\s*url\(["']?([^"')]+)["']?\)/.exec(s);
    if (hit) masks.push(hit[1]);
  });
  const numberImage = masks.find((u) => /number/i.test(u)) ?? "";
  // 官网给每支车队算了一个"可访问色"（深色版，保证文字对比），车手/车队页都有。
  const accent = /--f1-accessible-colour:\s*(#[0-9a-f]{3,8})/i.exec(html)?.[1] ?? "";
  // "…Flag of FranceFrance31Shop now…"：Shop now 前的 1-2 位数字就是车号。
  const number = /(\d{1,2})\s*Shop now/.exec(text)?.[1] ?? "";
  return {
    slug,
    name: title.trim(),
    number,
    numberImage,
    accent,
    team: "",
    flagCountry: /Flag of ([A-Za-z ]+?)(?=[A-Z]|$)/.exec(text)?.[1] ?? "",
    headshot: images.find((s) => /right\.webp/.test(s)) ?? images[0] ?? "",
    dob: pick(items, "Date of Birth"),
    pob: pick(items, "Place of Birth"),
    season: {
      position: pick(items, "Season Position"),
      points: num(pick(items, "Season Points")),
      races: num(pick(items, "Grand Prix Races")),
      gpPoints: num(pick(items, "Grand Prix Points")),
      wins: num(pick(items, "Grand Prix Wins")),
      podiums: num(pick(items, "Grand Prix Podiums")),
      poles: num(pick(items, "Grand Prix Poles")),
      top10: num(pick(items, "Grand Prix Top 10s")),
      fastestLaps: num(pick(items, "DHL Fastest Laps")),
      dnfs: num(pick(items, "DNFs", 0)),
      sprintRaces: num(pick(items, "Sprint Races")),
      sprintPoints: num(pick(items, "Sprint Points")),
      sprintWins: num(pick(items, "Sprint Wins")),
      sprintPodiums: num(pick(items, "Sprint Podiums")),
      sprintPoles: num(pick(items, "Sprint Poles")),
      sprintTop10: num(pick(items, "Sprint Top 10s")),
    },
    career: {
      entries: num(pick(items, "Grands Prix Entered")),
      points: num(pick(items, "Career Points")),
      highestFinish: pick(items, "Highest Race Finish"),
      podiums: num(pick(items, "Podiums")),
      highestGrid: pick(items, "Highest Grid Position"),
      poles: num(pick(items, "Pole Positions")),
      championships: num(pick(items, "World Championships")),
      dnfs: num(pick(items, "DNFs", 1)),
    },
  };
}

/** 车队页：赛季统计 + 队史统计 + 车队资料 + 可访问色。 */
function parseTeamPage($, slug) {
  const items = gridItems($);
  const html = $.html();
  const images = [];
  $("img").each((_, el) => {
    const s = $(el).attr("src") ?? "";
    if (/common\/f1\/2026\//.test(s)) images.push(s);
  });
  return {
    slug,
    name: clean($("h1").first().text()),
    accent: /--f1-accessible-colour:\s*(#[0-9a-f]{3,8})/i.exec(html)?.[1] ?? "",
    carImage: images.find((s) => /car(right|left)?\.webp/.test(s)) ?? images[0] ?? "",
    season: {
      position: pick(items, "Season Position"),
      points: num(pick(items, "Season Points")),
      races: num(pick(items, "Grand Prix Races")),
      gpPoints: num(pick(items, "Grand Prix Points")),
      wins: num(pick(items, "Grand Prix Wins")),
      podiums: num(pick(items, "Grand Prix Podiums")),
      poles: num(pick(items, "Grand Prix Poles")),
      top10: num(pick(items, "Grand Prix Top 10s")),
      fastestLaps: num(pick(items, "DHL Fastest Laps")),
      dnfs: num(pick(items, "DNFs", 0)),
      sprintRaces: num(pick(items, "Sprint Races")),
      sprintPoints: num(pick(items, "Sprint Points")),
      sprintWins: num(pick(items, "Sprint Wins")),
    },
    career: {
      entries: num(pick(items, "Grands Prix Entered")),
      points: num(pick(items, "Team Points")),
      highestFinish: pick(items, "Highest Race Finish"),
      podiums: num(pick(items, "Podiums")),
      highestGrid: pick(items, "Highest Grid Position"),
      poles: num(pick(items, "Pole Positions")),
      championships: num(pick(items, "World Championships")),
    },
    profile: {
      fullName: pick(items, "Full Team Name"),
      base: pick(items, "Base"),
      teamChief: pick(items, "Team Chief"),
      technicalChief: pick(items, "Technical Chief"),
      chassis: pick(items, "Chassis"),
      powerUnit: pick(items, "Power Unit"),
      reserveDriver: pick(items, "Reserve Driver"),
      firstEntry: pick(items, "First Team Entry"),
    },
  };
}

function parseSitemap(xml) {
  const out = { races: [], drivers: [], teams: [] };
  for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = m[1];
    let r;
    if ((r = /\/en\/racing\/2026\/([a-z0-9-]+)$/.exec(url))) out.races.push(r[1]);
    else if ((r = /\/en\/drivers\/([a-z0-9-]+)$/.exec(url))) out.drivers.push(r[1]);
    else if ((r = /\/en\/teams\/([a-z0-9-]+)$/.exec(url))) out.teams.push(r[1]);
  }
  return {
    races: [...new Set(out.races)],
    drivers: [...new Set(out.drivers)],
    teams: [...new Set(out.teams)],
  };
}

export function parseSchedule($) {
  const ld = $('script[type="application/ld+json"]')
    .map((_, el) => {
      try {
        return JSON.parse($(el).text());
      } catch {
        return null;
      }
    })
    .get()
    .find((b) => b && b["@type"] === "SportsEvent" && Array.isArray(b.subEvent));
  if (!ld) return null;
  const sessions = (ld.subEvent ?? [])
    .map((s) => {
      // 旧站页把冲刺正赛写作 Sprint Qualifying；2023 同时有 Shootout 时，后者才是排位。
      const oldSprint = /^sprint qualifying/i.test(clean(s.name)) &&
        (Number(String(s.startDate).slice(0, 4)) <= 2022 || ld.subEvent.some((other) => /^sprint shootout/i.test(clean(other.name))));
      const hit = oldSprint ? [/./, "sprint", "冲刺赛", 5] : SESSION_LABEL.find(([re]) => re.test(clean(s.name)));
      if (!hit) return null;
      return {
        key: hit[1],
        label: hit[2],
        order: hit[3],
        name: clean(s.name).replace(/\s*-\s*.*$/, ""),
        startUtc: s.startDate,
        endUtc: s.endDate,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);
  return {
    officialName: clean(ld.name),
    title:
      /-\s*(.+)$/.exec(clean(ld.subEvent?.[0]?.name ?? ""))?.[1] ??
      clean(ld.name)
        .replace(/^FORMULA 1[^A-Z]*?(?=[A-Z][a-z])/i, "")
        .replace(new RegExp(` ${SEASON}$`), ""),
    city: clean(ld.location?.name ?? ""),
    country: clean(ld.location?.address ?? "").split(",").pop()?.trim() ?? "",
    image: ld.image?.url ?? "",
    startDate: ld.startDate,
    endDate: ld.endDate,
    sessions,
  };
}

/** 分站页里链到的结果子页：race-result / qualifying / sprint-results / sprint-qualifying / practice。 */
function parseResultSubpages($) {
  const out = {};
  $('a[href*="/en/results/"]').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const m = new RegExp(`/en/results/${SEASON}/races/(\\d+)/([a-z0-9-]+)/([a-z-]+)$`).exec(href);
    if (m && !out[m[3]]) out[m[3]] = { raceId: Number(m[1]), slug: m[2], kind: m[3] };
  });
  return out;
}

/** 每一站的结果子页类型：race-result / qualifying / sprint … */
function parseRaceLinks($) {
  const sub = {};
  $('a[href*="/en/results/2026/races/"]').each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const m = /\/en\/results\/2026\/races\/(\d+)\/([a-z0-9-]+)\/([a-z-]+)$/.exec(href);
    if (m) sub[m[3]] = { raceId: Number(m[1]), slug: m[2], kind: m[3] };
  });
  return sub;
}

export async function fetchF1({ log = () => {}, cache = true, season = SEASON } = {}) {
  const started = Date.now();
  log("读取 sitemap…");
  const sitemap = parseSitemap(await getHtml("https://static.formula1.com/sitemap/pages-sitemap.xml", { cache }));

  log("读取结果索引…");
  const $idx = load(await getHtml(`${BASE}/en/results/${season}/races`, { cache }));
  const links = [];
  $idx('a[href*="/en/results/' + season + '/races/"]').each((_, el) => {
    const href = $idx(el).attr("href") ?? "";
    const m = new RegExp(`/en/results/${season}/races/(\\d+)/([a-z0-9-]+)/([a-z-]+)$`).exec(href);
    if (m) links.push({ raceId: Number(m[1]), slug: m[2], kind: m[3] });
  });
  // 轮次顺序：同一 raceId 按出现顺序去重
  const order = [];
  for (const l of links) {
    if (!order.find((o) => o.raceId === l.raceId)) order.push({ raceId: l.raceId, slug: l.slug });
  }
  const kindsByRace = new Map();
  for (const l of links) {
    const set = kindsByRace.get(l.raceId) ?? new Set();
    set.add(l.kind);
    kindsByRace.set(l.raceId, set);
  }
  log(`结果索引：${order.length} 站，子页类型 ${[...new Set(links.map((l) => l.kind))].join(", ")}`);

  log("抓取分站赛程与结果链接…");
  const pages = await mapLimit(order, 5, async (r) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/racing/${season}/${racingSlug(r.slug, season)}`, { cache }));
      return { schedule: parseSchedule($), subs: parseResultSubpages($) };
    } catch (e) {
      log(`分站失败 ${r.slug}: ${e.message}`);
      return { schedule: null, subs: {} };
    }
  });

  log("抓取每站结果…");
  const results = await mapLimit(pages, 4, async (p) => {
    const out = {};
    for (const [kind, link] of Object.entries(p.subs)) {
      try {
        const $ = load(await getHtml(`${BASE}/en/results/${season}/races/${link.raceId}/${link.slug}/${kind}`, { cache }));
        const table = $("table").first();
        if (table.length) out[kind] = { rows: parseTable($, table).rows, raceId: link.raceId };
      } catch (e) {
        log(`结果失败 ${link.slug}/${kind}: ${e.message}`);
      }
    }
    return out;
  });

  log("抓取积分榜…");
  const $d = load(await getHtml(`${BASE}/en/results/${season}/drivers`, { cache }));
  const $t = load(await getHtml(`${BASE}/en/results/${season}/team`, { cache }));
  const parseStandings = ($, kind) => {
    const rows = [];
    $("table tbody tr").each((_, tr) => {
      const c = $(tr).find("td");
      if (!c.length) return;
      if (kind === "drivers") {
        const nm = splitName($(c[1]).text());
        rows.push({
          pos: clean($(c[0]).text()),
          name: nm.name,
          code: nm.code,
          nationality: clean($(c[2]).text()),
          team: clean($(c[3]).text()),
          points: clean($(c[4]).text()),
        });
      } else {
        rows.push({ pos: clean($(c[0]).text()), team: clean($(c[1]).text()), points: clean($(c[2]).text()) });
      }
    });
    return rows;
  };
  const standings = { drivers: parseStandings($d, "drivers"), teams: parseStandings($t, "teams") };

  log(`抓取车手介绍（${sitemap.drivers.length}）…`);
  const drivers = await mapLimit(sitemap.drivers, 4, async (slug) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/drivers/${slug}`, { cache }));
      return parseDriverPage($, slug);
    } catch (e) {
      log(`车手失败 ${slug}: ${e.message}`);
      return null;
    }
  });

  log(`抓取车队介绍（${sitemap.teams.length}）…`);
  const teams = await mapLimit(sitemap.teams, 4, async (slug) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/teams/${slug}`, { cache }));
      return parseTeamPage($, slug);
    } catch (e) {
      log(`车队失败 ${slug}: ${e.message}`);
      return null;
    }
  });

  const races = order.map((r, i) => {
    const sc = pages[i]?.schedule ?? {};
    const res = results[i] ?? {};
    const slug = r.slug;
    const rows = (kind) => res[kind]?.rows ?? [];
    return {
      round: i + 1,
      raceId: res["race-result"]?.raceId ?? r.raceId,
      slug,
      tz: TRACK_TZ[slug] ?? "UTC",
      officialName: sc.officialName ?? slug,
      title: sc.title ?? slug,
      city: sc.city ?? "",
      country: sc.country ?? "",
      image: sc.image ?? "",
      startDate: sc.startDate ?? "",
      endDate: sc.endDate ?? "",
      sprint: (sc.sessions ?? []).some((s) => s.key === "sprint"),
      sessions: sc.sessions ?? [],
      results: {
        race: rows("race-result"),
        qualifying: rows("qualifying"),
        sprint: rows("sprint-results"),
        sprintQualifying: rows("sprint-qualifying"),
        practice: rows("practice"),
      },
    };
  });

  // 站点地图里混着索引页与旧队名：按积分榜名单清洗，名单为空时保留原样。
  const teamNames = new Set(standings.teams.map((t) => t.team.trim().toLowerCase()));
  const driverNames = new Map(standings.drivers.map((d) => [d.name.trim().toLowerCase(), d]));

  const activeDrivers = drivers
    .filter(Boolean)
    .filter((d) => !SKIP_SLUGS.has(d.slug))
    .filter((d) => d.name.length <= 40 && !/F1 TV|Open menu|Chevron/.test(d.name))
    .filter((d) => (driverNames.size ? driverNames.has(d.name.trim().toLowerCase()) : true))
    .map((d) => {
      const st = driverNames.get(d.name.trim().toLowerCase());
      return {
        ...d,
        code: st?.code ?? "",
        // 车手页的车队文本会连上国旗，积分榜里的车队名才是干净的。
        team: st?.team || d.team || "",
        nationality: st?.nationality ?? "",
        position: st?.pos ?? "",
        points: st?.points ?? "",
      };
    })
    .sort((a, b) => num(a.position || 999) - num(b.position || 999));

  const activeTeams = teams
    .filter(Boolean)
    .filter((t) => !SKIP_SLUGS.has(t.slug))
    .filter((t) => {
      if (!teamNames.size) return true;
      const name = t.name.trim().toLowerCase();
      return teamNames.has(name) || [...teamNames].some((n) => n.includes(name) || name.includes(n));
    })
    .map((t) => ({
      ...t,
      drivers: activeDrivers.filter((d) => d.team.trim().toLowerCase() === t.name.trim().toLowerCase()).map((d) => d.name),
    }));

  // 车队主色：结果表每行的头像底色就是车队色，取出现次数最多的那个。
  const tally = new Map();
  const logoMap = new Map();
  for (const race of races) {
    for (const row of [...race.results.race, ...race.results.qualifying]) {
      if (!row.team) continue;
      if (row.teamLogo && !logoMap.has(row.team)) logoMap.set(row.team, row.teamLogo);
      if (!row.color) continue;
      const m = tally.get(row.team) ?? new Map();
      m.set(row.color, (m.get(row.color) ?? 0) + 1);
      tally.set(row.team, m);
    }
  }
  const teamColors = {};
  for (const [team, m] of tally) {
    teamColors[team] = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  const teamLogos = Object.fromEntries(logoMap);

  // 官网每队算的"可访问色"，车队页里拿到的那个才是权威值。
  const teamAccents = {};
  for (const t of activeTeams) if (t.accent) teamAccents[t.name] = t.accent;

  const payload = {
    season,
    syncedAt: new Date().toISOString(),
    tookMs: Date.now() - started,
    source: {
      schedule: `${BASE}/en/racing/${season}`,
      results: `${BASE}/en/results/${season}/races`,
      standings: `${BASE}/en/results/${season}/drivers`,
      drivers: `${BASE}/en/drivers`,
      teams: `${BASE}/en/teams`,
    },
    races,
    standings,
    teamColors,
    teamLogos,
    teamAccents,
    drivers: activeDrivers,
    teams: activeTeams.length >= 8 ? activeTeams : teams.filter(Boolean),
  };
  log(`完成：${races.length} 站 / ${payload.drivers.length} 车手 / ${payload.teams.length} 车队，用时 ${payload.tookMs}ms`);
  return backfillSeason(payload, season);
}

/** 站点可达性：能给 200 就算已同步。 */
export async function probeSite(timeout = 6000) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/en/racing/${SEASON}`, {
      method: "GET",
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(timeout),
    });
    return { ok: res.ok, status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, error: String(e?.message ?? e) };
  }
}

// ---- 任意年份：赛程 / 结果 / 积分榜（日程与数据页的年份切换用）
const SEASON_CACHE = new Map();
/** 装配好的赛季数据也落盘：抓过一次的年份，下次秒开。 */
const SEASON_TTL = 5 * 60 * 1000; // 当年：5 分钟后重新同步
const SESSION_RESULTS_VERSION = 1;
const seasonDir = () => join(process.env.OVP_CACHE_DIR ?? join(process.cwd(), ".cache"), "season");
const seasonFile = (year) => join(seasonDir(), `${year}.json`);

function readSeasonCache(year) {
  try {
    if (!existsSync(seasonFile(year))) return null;
    const raw = JSON.parse(readFileSync(seasonFile(year), "utf8"));
    // 早于今年的赛季不会再变，永久有效；当年只信 5 分钟。
    const ttl = Number(year) < new Date().getFullYear() ? Number.POSITIVE_INFINITY : SEASON_TTL;
    if (Date.now() - Number(raw.at ?? 0) > ttl) return null;
    if (!raw.data) return null;
    const repaired = backfillSeason(raw.data, year);
    repaired.teamColors = Object.fromEntries(repaired.standings.teams.map((t) => [t.team, colorForTeam(t.team, year)]));
    return repaired;
  } catch {
    return null;
  }
}

function writeSeasonCache(year, data) {
  try {
    mkdirSync(seasonDir(), { recursive: true });
    writeFileSync(seasonFile(year), JSON.stringify({ at: Date.now(), data }));
  } catch {
    /* 写不了就算了 */
  }
}

/** 从该站结果页发现实际场次；年份总索引通常只有正赛链接。保留已有结果以便失败后重试。 */
export async function fetchRaceSessionResults(year, race, { cache = true, log = () => {}, existing = {}, fetchHtml = getHtml } = {}) {
  const results = { race: [], qualifying: [], sprint: [], sprintQualifying: [], practice: [], ...existing };
  const base = `${BASE}/en/results/${year}/races/${race.raceId}/${race.slug}/`;
  const basePath = new URL(base).pathname;
  const sessions = { qualifying: 'qualifying', 'sprint-results': 'sprint', 'sprint-qualifying': 'sprintQualifying', 'sprint-shootout': 'sprintQualifying' };
  let complete = true;
  try {
    const $ = load(await fetchHtml(base + 'race-result', { cache }));
    const readRows = ($page) => {
      const table = $page('table').first();
      return table.length ? parseTable($page, table).rows.filter(row => row.driver) : [];
    };
    const raceRows = readRows($);
    if (raceRows.length) results.race = raceRows;
    // 取消的赛事与未开赛的分站没有成绩，不凭空补出场次。
    const links = new Map();
    $('a[href]').each((_, el) => {
      let url;
      try { url = new URL($(el).attr('href'), BASE); } catch { return; }
      if (url.origin !== BASE || !url.href.startsWith(base)) return;
      const kind = url.pathname.slice(basePath.length).replace(/\/$/, '');
      if (Object.hasOwn(sessions, kind)) links.set(sessions[kind], url.href);
    });
    for (const [key, url] of links) {
      if (results[key].length) continue;
      try {
        const rows = readRows(load(await fetchHtml(url, { cache })));
        if (rows.length) results[key] = rows;
        else if (results.race.length) complete = false;
      } catch (error) {
        complete = false;
        log(`结果失败 ${year}/${race.slug}/${key}: ${error.message}`);
      }
    }
  } catch (error) {
    complete = false;
    log(`结果失败 ${year}/${race.slug}: ${error.message}`);
  }
  return { results, complete };
}

export async function fetchSeason(year, { log = () => {}, cache = true } = {}) {
  const key = String(year);
  const hit = SEASON_CACHE.get(key);
  if (cache && hit && Date.now() - hit.at < SEASON_TTL) return hit.data;

  const fromDisk = cache ? readSeasonCache(Number(year)) : null;
  if (fromDisk) {
    if (fromDisk.sessionResultsVersion !== SESSION_RESULTS_VERSION) {
      log(`补齐 ${year} 历史排位与冲刺成绩…`);
      const completed = await mapLimit(fromDisk.races, 4, async (race) => {
        if (!race.raceId || !race.results.race.length) return true;
        const result = await fetchRaceSessionResults(Number(year), race, { cache, log, existing: race.results });
        race.results = result.results;
        race.sprint ||= race.results.sprint.length > 0;
        return result.complete;
      });
      if (completed.every(Boolean)) fromDisk.sessionResultsVersion = SESSION_RESULTS_VERSION;
      writeSeasonCache(Number(year), fromDisk);
    }
    SEASON_CACHE.set(key, { at: Date.now(), data: fromDisk });
    return fromDisk;
  }

  const season = Number(year);
  log(`读取 ${season} 结果索引…`);
  const $idx = load(await getHtml(`${BASE}/en/results/${season}/races`, { cache }));
  const order = [];
  $idx(`a[href*="/en/results/${season}/races/"]`).each((_, el) => {
    const href = $idx(el).attr("href") ?? "";
    const m = new RegExp(`/en/results/${season}/races/(\\d+)/([a-z0-9-]+)/([a-z-]+)$`).exec(href);
    if (!m) return;
    const id = Number(m[1]);
    if (!order.find((o) => o.raceId === id)) order.push({ raceId: id, slug: m[2] });
  });
  log(`${season}：${order.length} 站`);

  let sessionsComplete = true;
  const races = await mapLimit(order, 4, async (r) => {
    const fetched = await fetchRaceSessionResults(season, r, { cache, log });
    if (!fetched.complete) sessionsComplete = false;
    // 历史日程使用已经核验的官网快照，避免无效旧地址拖慢整季加载。
    let schedule = season < SEASON ? backfillSeason({ races: [{ slug: r.slug, sessions: [] }] }, season).races[0] : null;
    try {
      if (!schedule?.sessions?.length) {
        const $ = load(await getHtml(`${BASE}/en/racing/${season}/${racingSlug(r.slug, season)}`, { cache }));
        schedule = parseSchedule($);
      }
    } catch {
      /* ignore */
    }
    return {
      round: 0,
      raceId: r.raceId,
      slug: r.slug,
      tz: TRACK_TZ[r.slug] ?? "UTC",
      officialName: schedule?.officialName ?? r.slug,
      title:
        schedule?.title ??
        TITLE_FIX[r.slug] ??
        r.slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      city: schedule?.city ?? "",
      country: schedule?.country ?? "",
      image: schedule?.image ?? "",
      startDate: schedule?.startDate ?? "",
      endDate: schedule?.endDate ?? "",
      sprint: fetched.results.sprint.length > 0 || (schedule?.sessions ?? []).some((s) => s.key === "sprint"),
      sessions: schedule?.sessions ?? [],
      results: fetched.results,
    };
  });
  races.forEach((r, i) => (r.round = i + 1));

  let standings = { drivers: [], teams: [] };
  try {
    const $d = load(await getHtml(`${BASE}/en/results/${season}/drivers`, { cache }));
    const $t = load(await getHtml(`${BASE}/en/results/${season}/team`, { cache }));
    const parse = ($, kind) => {
      const rows = [];
      $("table tbody tr").each((_, tr) => {
        const c = $(tr).find("td");
        if (!c.length) return;
        if (kind === "drivers") {
          const nm = splitName($(c[1]).text());
          if (!nm.name) return;
          rows.push({
            pos: clean($(c[0]).text()),
            name: nm.name,
            code: nm.code,
            nationality: clean($(c[2]).text()),
            team: clean($(c[3]).text()),
            points: clean($(c[4]).text()),
          });
        } else {
          const team = clean($(c[1]).text());
          if (!team) return;
          rows.push({ pos: clean($(c[0]).text()), team, points: clean($(c[2]).text()) });
        }
      });
      return rows;
    };
    standings = { drivers: parse($d, "drivers"), teams: parse($t, "teams") };
  } catch {
    /* 1950 之前没有车队榜 */
  }

  const data = backfillSeason({ year: season, races, standings, teamColors: {} }, season);
  if (sessionsComplete) data.sessionResultsVersion = SESSION_RESULTS_VERSION;

  // 车队颜色：结果表里能拿到的（当代）优先，历史车队用内置颜色表补。
  const tally = new Map();
  for (const race of races) {
    for (const row of [...race.results.race, ...race.results.qualifying]) {
      if (!row.team) continue;
      if (row.color) {
        const m = tally.get(row.team) ?? new Map();
        m.set(row.color, (m.get(row.color) ?? 0) + 1);
        tally.set(row.team, m);
      }
    }
  }
  const teamColors = {};
  const teamNames = new Set(races.flatMap((r) => [...r.results.race, ...r.results.qualifying].map((x) => x.team)));
  for (const t of teamNames) {
    if (!t) continue;
    const m = tally.get(t);
    teamColors[t] = m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : colorForTeam(t, season);
  }
  data.teamColors = teamColors;

  SEASON_CACHE.set(key, { at: Date.now(), data });
  writeSeasonCache(Number(year), data);
  return data;
}

/** 赛道信息：分站页里的 Circuit 区块。 */
export async function fetchCircuit(year, slug) {
  const $ = load(await getHtml(`${BASE}/en/racing/${year}/${racingSlug(slug)}`));
  const text = clean($("main").text());
  const pick = (re) => re.exec(text)?.[1]?.trim() ?? "";
  const fastest = /Fastest lap time\s*([\d:.]+)\s*([A-Za-zÀ-ÿ.'\- ]+?)\((\d{4})\)/.exec(text);
  let trackImage = "";
  $("img").each((_, el) => {
    const s = $(el).attr("src") ?? "";
    if (!trackImage && /\/track\//i.test(s)) trackImage = s;
  });
  const schedule = parseSchedule($);
  return {
    year: Number(year),
    slug,
    name: pick(/About\s*When was the (.+?) bui/) || pick(/When was the (.+?) built/) || "",
    city: schedule?.city ?? "",
    country: schedule?.country ?? "",
    length: pick(/Circuit Length\s*([\d.]+)\s*km/i),
    laps: pick(/Number of Laps\s*(\d+)/i),
    distance: pick(/Race Distance\s*([\d.]+)\s*km/i),
    firstGP: pick(/First Grand Prix\s*(\d{4})/i),
    fastestLap: fastest?.[1] ?? "",
    fastestLapDriver: clean(fastest?.[2] ?? ""),
    fastestLapYear: fastest?.[3] ?? "",
    trackImage,
    photo: Number(year) === 2026 ? CIRCUIT_PHOTOS[slug]?.photo ?? "" : "",
    photoSource: Number(year) === 2026 ? CIRCUIT_PHOTOS[slug]?.source ?? "" : "",
    photoCredit: Number(year) === 2026 ? CIRCUIT_PHOTOS[slug]?.credit ?? "" : "",
    sessions: schedule?.sessions ?? [],
  };
}
