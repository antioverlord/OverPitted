/**
 * 从 formula1.com 抓取 2026 赛季：赛历、每站结果、车手/车队积分榜、车手与车队介绍。
 * 只依赖 cheerio + 全局 fetch，Node 18+ 可直接运行。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { load } from "cheerio";
import { colorForTeam } from "./team-colors.mjs";
import { CIRCUIT_PHOTOS } from "./circuit-photos.mjs";
import { backfillSeason } from "./schedule-backfill.mjs";
import bundledSnapshot from "../src/data/f1.json" with { type: "json" };

const BASE = "https://www.formula1.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
// Electron sets its user-data directory after imports; resolve the cache root when it is used.
const cacheDir = () => join(process.env.OVP_CACHE_DIR ?? ".cache", "f1");
export const SEASON = 2026;
const CURRENT_RESULTS_TTL = 5 * 60 * 1000;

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

async function getHtml(url, { cache = true, refresh = false, settled = false, retries = 2 } = {}) {
  if (cache && !refresh) {
    const p = cachePath(url);
    if (existsSync(p)) {
      const resultYear = Number(/\/en\/(?:results|racing)\/(\d{4})(?:\/|$)/.exec(url)?.[1]);
      const modified = resultYear ? (await stat(p)).mtimeMs : 0;
      // Results saved while that season was still running may be incomplete.
      // Historical pages fetched after their season remain reusable indefinitely.
      const historical = !resultYear || new Date(modified).getFullYear() > resultYear;
      if (settled || historical || Date.now() - modified < CURRENT_RESULTS_TTL) {
        const html = await readFile(p, "utf8");
        // A warm cache can contain hundreds of pages. Let window IPC and local
        // resource requests run before the caller synchronously parses each page.
        await yieldToEventLoop();
        return html;
      }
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
  const iPos = col("pos");
  const iNo = col("no");
  const iDriver = col("driver");
  const iTeam = col("team");
  const iLaps = col("laps");
  // Lap duration and the local clock are separate columns on fastest-lap and
  // pit-stop pages. Matching the first "time" column silently returns the clock.
  const iTime = head.findIndex((h) => /^time(?:\s*\/.*)?$/i.test(h));
  const iLap = head.findIndex((h) => /^lap\.?$/i.test(h));
  const iTimeOfDay = col("time of day");
  const iAvgSpeed = col("speed");
  const iStops = col("stops");
  const iTotal = col("total");
  const iGap = head.findIndex((h) => /^gap$/i.test(h));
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
        lap: text(iLap),
        timeOfDay: text(iTimeOfDay),
        avgSpeed: text(iAvgSpeed),
        stops: text(iStops),
        total: text(iTotal),
        gap: text(iGap),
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

async function fetchFullF1({ log = () => {}, cache = true, force = false, season = SEASON, existing } = {}) {
  const started = Date.now();
  log("读取 sitemap…");
  const sitemap = parseSitemap(await getHtml("https://static.formula1.com/sitemap/pages-sitemap.xml", { cache, refresh: force }));

  log("读取结果索引…");
  const $idx = load(await getHtml(`${BASE}/en/results/${season}/races`, { cache, refresh: force }));
  const links = [];
  $idx('a[href*="/en/results/' + season + '/races/"]').each((_, el) => {
    const href = $idx(el).attr("href") ?? "";
    const m = new RegExp(`/en/results/${season}/races/(\\d+)/([a-z0-9-]+)/([a-z0-9-]+(?:/\\d+)?)$`).exec(href);
    if (m) links.push({ raceId: Number(m[1]), slug: m[2], kind: m[3] });
  });
  // 轮次顺序：同一 raceId 按出现顺序去重
  const order = [];
  for (const l of links) {
    if (!order.find((o) => o.raceId === l.raceId)) order.push({ raceId: l.raceId, slug: l.slug });
  }
  log(`结果索引：${order.length} 站，子页类型 ${[...new Set(links.map((l) => l.kind))].join(", ")}`);
  if (!order.length) throw new Error(`${season} results index contained no races`);

  log("抓取分站赛程…");
  const pages = await mapLimit(order, 5, async (r) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/racing/${season}/${racingSlug(r.slug, season)}`, { cache, refresh: force }));
      const parsed = parseSchedule($);
      return { schedule: parsed?.sessions?.length ? parsed : existing?.races?.find(race => race.raceId === r.raceId) ?? parsed };
    } catch (e) {
      log(`分站失败 ${r.slug}: ${e.message}`);
      return { schedule: existing?.races?.find(race => race.raceId === r.raceId) ?? null };
    }
  });

  log("抓取每站结果…");
  const results = await mapLimit(order, 4, r => {
    const previous = existing?.races?.find(race => race.raceId === r.raceId);
    return fetchRaceSessionResults(season, { ...previous, ...r }, { cache, force, log, existing: previous?.results });
  });

  log("抓取积分榜…");
  const $d = load(await getHtml(`${BASE}/en/results/${season}/drivers`, { cache, refresh: force }));
  const $t = load(await getHtml(`${BASE}/en/results/${season}/team`, { cache, refresh: force }));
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
  const parsedStandings = { drivers: parseStandings($d, "drivers"), teams: parseStandings($t, "teams") };
  const standingsValid = parsedStandings.drivers.length > 0 && (season < 1958 || parsedStandings.teams.length > 0);
  const standings = standingsValid ? parsedStandings : existing?.standings ?? parsedStandings;

  log(`抓取车手介绍（${sitemap.drivers.length}）…`);
  const drivers = await mapLimit(sitemap.drivers, 4, async (slug) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/drivers/${slug}`, { cache, refresh: force }));
      const parsed = parseDriverPage($, slug);
      return parsed?.name ? parsed : existing?.drivers?.find(driver => driver.slug === slug) ?? null;
    } catch (e) {
      log(`车手失败 ${slug}: ${e.message}`);
      return existing?.drivers?.find(driver => driver.slug === slug) ?? null;
    }
  });

  log(`抓取车队介绍（${sitemap.teams.length}）…`);
  const teams = await mapLimit(sitemap.teams, 4, async (slug) => {
    try {
      const $ = load(await getHtml(`${BASE}/en/teams/${slug}`, { cache, refresh: force }));
      const parsed = parseTeamPage($, slug);
      return parsed?.name ? parsed : existing?.teams?.find(team => team.slug === slug) ?? null;
    } catch (e) {
      log(`车队失败 ${slug}: ${e.message}`);
      return existing?.teams?.find(team => team.slug === slug) ?? null;
    }
  });

  const races = order.map((r, i) => {
    const sc = pages[i]?.schedule ?? {};
    const slug = r.slug;
    return {
      round: i + 1,
      raceId: r.raceId,
      slug,
      tz: TRACK_TZ[slug] ?? "UTC",
      officialName: sc.officialName ?? slug,
      title: sc.title ?? slug,
      city: sc.city ?? "",
      country: sc.country ?? "",
      image: sc.image ?? "",
      startDate: sc.startDate ?? "",
      endDate: sc.endDate ?? "",
      sprint: results[i].results.sprint.length > 0 || (sc.sessions ?? []).some((s) => s.key === "sprint"),
      sessions: sc.sessions ?? [],
      results: results[i].results,
      resultSources: results[i].resultSources,
      resultHeaders: results[i].resultHeaders,
      resultNotes: results[i].resultNotes,
      resultsProvisional: results[i].resultsProvisional,
      raceResultCheckedAt: results[i].raceResultCheckedAt,
      raceResultIncomplete: results[i].raceResultIncomplete,
      resultsIncomplete: !results[i].complete,
      sessionResultsVersion: results[i].complete ? SESSION_RESULTS_VERSION : undefined,
      resultsCheckedAt: new Date().toISOString(),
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
    ...(results.every(result => result.complete) ? { sessionResultsVersion: SESSION_RESULTS_VERSION } : {}),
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
    standingsCheckedAt: standingsValid ? new Date().toISOString() : existing?.standingsCheckedAt,
    standingsIncomplete: !standingsValid,
    teamColors,
    teamLogos,
    teamAccents,
    drivers: activeDrivers.length ? activeDrivers : existing?.drivers ?? [],
    teams: activeTeams.length >= 8 ? activeTeams : teams.filter(Boolean).length ? teams.filter(Boolean) : existing?.teams ?? [],
  };
  log(`完成：${races.length} 站 / ${payload.drivers.length} 车手 / ${payload.teams.length} 车队，用时 ${payload.tookMs}ms`);
  return backfillSeason(payload, season);
}

const CURRENT_DATA_CACHE = new Map();
const CURRENT_DATA_RUNNING = new Map();
const currentDataFile = year => join(process.env.OVP_CACHE_DIR ?? '.cache', 'data', `${year}.json`);

function writeJsonCache(file, value) {
  try {
    mkdirSync(dirname(file), {recursive:true});
    const temporary = file + '.tmp';
    writeFileSync(temporary, JSON.stringify(value));
    renameSync(temporary, file);
  } catch { /* Read-only installations can still use their bundled snapshot. */ }
}

function readCurrentData(year) {
  const file = currentDataFile(year);
  if (CURRENT_DATA_CACHE.has(file)) return CURRENT_DATA_CACHE.get(file);
  let entry;
  let data;
  try { entry = JSON.parse(readFileSync(file, 'utf8')); data = entry.data; } catch { /* first start */ }
  if (!data?.races?.length && Number(year) === bundledSnapshot.season) data = structuredClone(bundledSnapshot);
  if (data) {
    const merged = mergeBundledClassifications(data,year);
    if (merged !== data) writeJsonCache(file,{at:entry?.at ?? 0,data:merged});
    data = merged;
    data = stampResultVersion(backfillSeason(data, year));
    CURRENT_DATA_CACHE.set(file, data);
  }
  return data;
}

/** A newer bundled classification is also local data. Upgrade that table only,
 * comparing explicit verification timestamps before legacy version backfilling. */
function mergeBundledClassifications(data,year) {
  if (Number(year)!==bundledSnapshot.season || !data?.races?.length) return data;
  let changed=false;
  const races=data.races.map(race=>{
    const bundled=bundledSnapshot.races.find(candidate=>candidate.raceId===race.raceId && candidate.slug===race.slug);
    const bundledAt=Date.parse(bundled?.raceResultCheckedAt ?? '');
    const cachedAt=Date.parse(race.raceResultCheckedAt || race.resultsCheckedAt || '');
    if (!Number.isFinite(bundledAt) || (Number.isFinite(cachedAt) && cachedAt>=bundledAt) || bundled.raceResultIncomplete ||
        !bundled.results?.race?.length || !bundled.resultHeaders?.race?.length || !bundled.resultSources?.race) return race;
    changed=true;
    const note=bundled.resultNotes?.race ?? '';
    return {...race,
      results:{...race.results,race:structuredClone(bundled.results.race)},
      resultHeaders:{...race.resultHeaders,race:[...bundled.resultHeaders.race]},
      resultSources:{...race.resultSources,race:bundled.resultSources.race},
      resultNotes:{...race.resultNotes,race:note},
      resultsProvisional:bundled.resultsProvisional ?? pendingResultNote(note),
      raceResultCheckedAt:bundled.raceResultCheckedAt,
      raceResultIncomplete:false,
    };
  });
  return changed ? {...data,races} : data;
}

/** Current data shares the durable season cache instead of scraping profiles
 * and every finished round each time the desktop process starts. */
export async function fetchF1({ log = () => {}, cache = true, force = false, localOnly = false, season = SEASON } = {}) {
  if (localOnly && !force) return latestLocalData(season);
  const file = currentDataFile(season);
  const mode = force || !cache ? 'force' : 'normal';
  const key = `${file}:${mode}`;
  if (mode === 'normal' && CURRENT_DATA_RUNNING.has(`${file}:force`)) return CURRENT_DATA_RUNNING.get(`${file}:force`);
  if (CURRENT_DATA_RUNNING.has(key)) return CURRENT_DATA_RUNNING.get(key);
  const pending = (async () => {
    if (mode === 'force' && CURRENT_DATA_RUNNING.has(`${file}:normal`)) {
      await CURRENT_DATA_RUNNING.get(`${file}:normal`).catch(() => {});
    }
    const previous = cache ? readCurrentData(season) : null;
    let data;
    if (force || !previous || !cache) {
      data = await withSeasonLock(season, async () => {
        const latest = cache ? SEASON_CACHE.get(seasonMemoryKey(season)) ?? readSeasonCache(season) : null;
        const fallback = previous && latest ? {...previous,races:latest.data.races,standings:latest.data.standings,
          standingsCheckedAt:latest.data.standingsCheckedAt,standingsIncomplete:latest.data.standingsIncomplete} : previous;
        const fetched = await fetchFullF1({log,cache,force,season,existing:fallback});
        if (cache) {
          const entry = seedSeason(season, fetched);
          SEASON_CACHE.set(seasonMemoryKey(season), entry);
          writeSeasonCache(season, entry.data, entry.at);
        }
        return fetched;
      });
    } else {
      const seasonData = await fetchSeason(season, {log,cache,seed:previous});
      data = {...previous,races:seasonData.races,standings:seasonData.standings,teamColors:seasonData.teamColors,
        sessionResultsVersion:seasonData.sessionResultsVersion,
        standingsCheckedAt:seasonData.standingsCheckedAt,standingsIncomplete:seasonData.standingsIncomplete,
        resultsSyncedAt:previous.resultsSyncedAt};
    }
    if (cache) {
      CURRENT_DATA_CACHE.set(file, data);
      writeJsonCache(file, {at:Date.now(),data});
    }
    return data;
  })().finally(() => CURRENT_DATA_RUNNING.delete(key));
  CURRENT_DATA_RUNNING.set(key, pending);
  return pending;
}

function latestLocalData(season) {
  const current = readCurrentData(season);
  const entry = SEASON_CACHE.get(seasonMemoryKey(season)) ?? readSeasonCache(season);
  if (!current && !entry) throw new Error(`No local data for ${season}`);
  if (!entry) return current;
  return {...current,season:Number(season),races:entry.data.races,standings:entry.data.standings,
    teamColors:entry.data.teamColors,sessionResultsVersion:entry.data.sessionResultsVersion,
    standingsCheckedAt:entry.data.standingsCheckedAt,standingsIncomplete:entry.data.standingsIncomplete};
}

const CHECK_CACHE = new Map();
const CHECK_RUNNING = new Map();
const CHECK_LIMITATION = '除索引核对外，最近72小时完赛及仍有待裁定说明的分站会复核完整正赛结果；其他未反映在索引中的历史细表修订可手动同步。';
const RECENT_RESULT_WINDOW = 72 * 60 * 60 * 1000;
const pendingResultNote = note => /\b(?:provisional|appeal|subject to|pending|under (?:investigation|review))\b/i.test(note ?? '');
const fingerprint = value => JSON.stringify(value);
const raceContentFingerprint = race => {
  if (!race) return fingerprint(race);
  const {resultsCheckedAt,raceResultCheckedAt,...content} = race;
  return fingerprint(content);
};

function needsRaceReview(race) {
  if (!race?.results?.race?.length) return false;
  if (race.resultsProvisional || race.raceResultIncomplete || pendingResultNote(race.resultNotes?.race)) return true;
  const end = Date.parse(race.sessions?.find(session => session.key === 'race')?.endUtc || race.endDate || '');
  const elapsed = Date.now()-end;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= RECENT_RESULT_WINDOW;
}

function parseResultPage($page) {
  const table = $page('table').first();
  if (!table.length) return {head:[],rows:[],note:''};
  const parsed = parseTable($page,table);
  const footer = table.parent().parent().find('[class*="footer-content"]');
  const note = clean(footer.length ? footer.text() : $page('main p').filter((_,el)=>/^Note\s*[-:–]/i.test(clean($page(el).text()))).map((_,el)=>clean($page(el).text())).get().join(' '));
  return {head:parsed.head,rows:parsed.rows.filter(row=>row.driver),note};
}

/** Recheck only the classified race table after penalties, preserving all other sessions. */
export async function fetchRaceClassification(year,race,{fetchHtml=getHtml}={}) {
  const source = `${BASE}/en/results/${year}/races/${race.raceId}/${race.slug}/race-result`;
  const parsed = parseResultPage(load(await fetchHtml(source,{cache:true,refresh:true,retries:0})));
  if (!parsed.head.length || !parsed.rows.length) throw new Error(`Race classification unavailable: ${year}/${race.slug}`);
  return {...parsed,source,provisional:pendingResultNote(parsed.note),checkedAt:new Date().toISOString()};
}
const summaryDate = value => {
  const date = /^\d{4}-(\d{2})-(\d{2})/.exec(value ?? '');
  return date ? `${date[2]} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(date[1])-1]}` : '';
};

function raceSummary(race) {
  const winner = race.results?.race?.find(row => row.pos === '1');
  if (!winner) return null;
  return [summaryDate(race.endDate),clean(winner.driver),clean(winner.team),clean(winner.laps),clean(winner.time)];
}

function parseResultIndex(html, season) {
  const $ = load(html);
  const order = new Map();
  const summaries = new Map();
  let hasSummaryTable = false;
  const matchLink = href => new RegExp(`/en/results/${season}/races/(\\d+)/([a-z0-9-]+)/race-result/?$`).exec(href ?? '');
  $('a[href]').each((_, el) => {
    const match = matchLink($(el).attr('href'));
    if (match) order.set(Number(match[1]),{raceId:Number(match[1]),slug:match[2]});
  });
  $('table').each((_, table) => {
    const headers = $(table).find('thead th').map((i, th) => clean($(th).text()).toLowerCase()).get();
    if (!['date','winner','team','laps','time'].every(key => headers.includes(key))) return;
    hasSummaryTable = true;
    $(table).find('tbody tr').each((_, tr) => {
      const match = $(tr).find('a[href]').toArray().map(el => matchLink($(el).attr('href'))).find(Boolean);
      if (!match) return;
      const cells = $(tr).find('td').map((i, td) => clean($(td).text())).get();
      const values = ['date','winner','team','laps','time'].map(key => cells[headers.indexOf(key)] ?? '');
      values[1] = splitName(values[1]).name;
      if (values.every(Boolean)) summaries.set(Number(match[1]),values);
    });
  });
  if (!order.size || !hasSummaryTable) throw new Error('Official race index is empty or unavailable');
  return {order:[...order.values()],summaries};
}

function parseCalendarIndex(html, season) {
  const $ = load(html);
  const calendar = new Map();
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  $(`a[href*="/en/racing/${season}/"]`).each((_, el) => {
    const slug = new RegExp(`/en/racing/${season}/([a-z0-9-]+)/?$`).exec($(el).attr('href') ?? '')?.[1];
    const text = clean($(el).find('*').addBack().contents().filter((i,node) => node.type === 'text').map((i,node) => node.data).get().join(' '));
    const round = /\bROUND\s+(\d+)\b/i.exec(text)?.[1];
    const dates = /\b(\d{1,2})(?:\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))?\s*[-–]\s*(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.exec(text);
    if (!slug || !round || !dates) return;
    const iso = (day,month) => `${season}-${String(months.findIndex(m => m.toLowerCase() === month.toLowerCase())+1).padStart(2,'0')}-${day.padStart(2,'0')}`;
    calendar.set(slug,{round:Number(round),startDate:iso(dates[1],dates[2] ?? dates[4]),endDate:iso(dates[3],dates[4])});
  });
  if (!calendar.size) throw new Error('Official calendar index is empty or unavailable');
  return calendar;
}

function parseCheckedStandings(html, kind) {
  const $ = load(html);
  const rows = [];
  $('table tbody tr').each((_,tr) => {
    const cells = $(tr).find('td').map((i,td) => clean($(td).text())).get();
    if (kind === 'drivers' && cells.length >= 5) {
      const name = splitName(cells[1]);
      if (name.name) rows.push({pos:cells[0],name:name.name,code:name.code,nationality:cells[2],team:cells[3],points:cells[4]});
    } else if (kind === 'teams' && cells.length >= 3 && cells[1]) rows.push({pos:cells[0],team:cells[1],points:cells[2]});
  });
  return rows;
}

/** Lightweight official comparison, separate from the immediate local read. */
export async function checkF1({season = SEASON, log = () => {}} = {}) {
  const key = currentDataFile(season);
  const recent = CHECK_CACHE.get(key);
  if (recent && Date.now()-recent.at < SEASON_TTL) {
    return {...recent.response,data:latestLocalData(season),changed:false,changedRaces:[]};
  }
  if (CHECK_RUNNING.has(key)) return CHECK_RUNNING.get(key);
  const pending = withSeasonLock(season, async () => {
    const current = latestLocalData(season);
    try {
      const request = {cache:true,refresh:true,retries:0};
      const fetched = await Promise.allSettled([
        getHtml(`${BASE}/en/results/${season}/races`,request),
        getHtml(`${BASE}/en/results/${season}/drivers`,request),
        getHtml(`${BASE}/en/results/${season}/team`,request),
        getHtml(`${BASE}/en/racing/${season}`,request),
      ]);
      for (let i=0;i<fetched.length;i++) if (fetched[i].status === 'rejected' && !(Number(season)<1958 && i===2)) throw fetched[i].reason;
      const index = parseResultIndex(fetched[0].value,season);
      if (!index.summaries.size && current.races.some(race=>race.results?.race?.length)) throw new Error('Official race summary is temporarily empty');
      const calendar = parseCalendarIndex(fetched[3].value,season);
      const standings = {drivers:parseCheckedStandings(fetched[1].value,'drivers'),teams:fetched[2].status === 'fulfilled' ? parseCheckedStandings(fetched[2].value,'teams') : []};
      if (!standings.drivers.length || (Number(season)>=1958 && !standings.teams.length)) throw new Error('Official standings are empty or unavailable');
      const checkedAt = new Date().toISOString();
      const changedRaces = [];
      const races = await mapLimit(index.order,4,async item => {
        const saved = current.races.find(race => race.raceId === item.raceId);
        const summary = index.summaries.get(item.raceId);
        const officialDate = calendar.get(racingSlug(item.slug,season));
        const summaryChanged = !!summary && fingerprint(summary) !== fingerprint(saved && raceSummary(saved));
        const calendarChanged = !!officialDate && (!saved || saved.scheduleIncomplete || saved.startDate?.slice(0,10)!==officialDate.startDate || saved.endDate?.slice(0,10)!==officialDate.endDate || saved.round!==officialDate.round);
        const started = (saved?.sessions ?? []).some(session => Date.parse(session.startUtc)<=Date.now());
        const incomplete = saved && (saved.resultsIncomplete || saved.sessionResultsVersion !== SESSION_RESULTS_VERSION || (started && !isRaceResultsSettled(saved,season)));
        const reviewRace = needsRaceReview(saved);
        if (saved && !summaryChanged && !calendarChanged && !incomplete && !reviewRace) return saved;
        const race = {...saved,...item};
        if (!saved || summaryChanged || incomplete) {
          const results = await fetchRaceSessionResults(season,race,{cache:true,force:summaryChanged,existing:saved?.results,log});
          Object.assign(race,{results:results.results,resultHeaders:results.resultHeaders,resultSources:results.resultSources,
            resultNotes:results.resultNotes,resultsProvisional:results.resultsProvisional,
            raceResultCheckedAt:results.raceResultCheckedAt,raceResultIncomplete:results.raceResultIncomplete,
            resultsIncomplete:!results.complete,sessionResultsVersion:results.complete ? SESSION_RESULTS_VERSION : undefined,resultsCheckedAt:checkedAt});
        } else if (reviewRace) {
          try {
            const classified = await fetchRaceClassification(season,race);
            race.results = {...saved.results,race:classified.rows};
            race.resultHeaders = {...saved.resultHeaders,race:classified.head};
            race.resultSources = {...saved.resultSources,race:classified.source};
            if (classified.note || saved.resultNotes?.race !== undefined) race.resultNotes = {...saved.resultNotes,race:classified.note};
            if (classified.provisional || saved.resultsProvisional !== undefined) race.resultsProvisional = classified.provisional;
            if (saved.raceResultIncomplete !== undefined) race.raceResultIncomplete = false;
            race.raceResultCheckedAt = classified.checkedAt;
          } catch (error) {
            race.raceResultIncomplete = true;
            log(`正赛结果暂不可用 ${item.slug}: ${error.message}`);
          }
        }
        if (!saved || calendarChanged) {
          race.scheduleIncomplete = true;
          try {
            const schedule = parseSchedule(load(await getHtml(`${BASE}/en/racing/${season}/${racingSlug(item.slug,season)}`,request)));
            if (schedule?.sessions?.length) Object.assign(race,schedule,{scheduleIncomplete:false});
          } catch (error) { log(`赛程暂不可用 ${item.slug}: ${error.message}`); }
        }
        if (officialDate) Object.assign(race,{round:officialDate.round,startDate:officialDate.startDate+'T00:00:00.000Z',endDate:officialDate.endDate+'T23:59:59.999Z'});
        race.tz ??= TRACK_TZ[item.slug] ?? 'UTC';
        race.sessions ??= [];
        race.title ??= TITLE_FIX[item.slug] ?? item.slug;
        race.officialName ??= race.title;
        race.city ??= '';race.country ??= '';race.image ??= '';
        race.sprint = !!race.results?.sprint?.length || race.sessions.some(session => session.key === 'sprint');
        if (raceContentFingerprint(race)!==raceContentFingerprint(saved)) changedRaces.push(item.slug);
        return race;
      });
      // Removing a pending round requires agreement from both official indexes.
      // Keep completed history even if it disappears from navigation.
      for (const saved of current.races) if (!races.some(race=>race.raceId===saved.raceId)) {
        if (saved.results?.race?.length || calendar.has(racingSlug(saved.slug,season))) races.push(saved);
        else changedRaces.push(saved.slug);
      }
      races.sort((a,b)=>a.round-b.round);
      const changed = changedRaces.length>0 || fingerprint(standings)!==fingerprint(current.standings);
      const data = {...current,races,standings,standingsCheckedAt:checkedAt,standingsIncomplete:false};
      if (races.every(race=>!race.resultsIncomplete && race.sessionResultsVersion===SESSION_RESULTS_VERSION)) data.sessionResultsVersion=SESSION_RESULTS_VERSION;
      else delete data.sessionResultsVersion;
      if (changed) data.resultsSyncedAt=checkedAt;
      const entry=seedSeason(season,data);
      SEASON_CACHE.set(seasonMemoryKey(season),{at:Date.now(),data:entry.data});
      writeSeasonCache(season,entry.data);
      CURRENT_DATA_CACHE.set(key,data);
      writeJsonCache(key,{at:Date.now(),data});
      const response={data,checkedAt,changed,changedRaces,offline:false,limitation:CHECK_LIMITATION};
      const {data:ignored,...metadata}=response;
      CHECK_CACHE.set(key,{at:Date.now(),response:metadata});
      return response;
    } catch (error) {
      log(`官网核对失败，继续使用本地数据：${error.message}`);
      return {data:latestLocalData(season),checkedAt:null,changed:false,changedRaces:[],offline:true,limitation:CHECK_LIMITATION};
    }
  }).finally(()=>CHECK_RUNNING.delete(key));
  CHECK_RUNNING.set(key,pending);
  return pending;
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
const SEASON_TTL = 5 * 60 * 1000; // 未结束的数据 5 分钟后检查，完整结束的赛事永久复用。
export const SESSION_RESULTS_VERSION = 4;
const RESULT_SESSIONS = {
  qualifying: 'qualifying',
  'qualifying/0': 'qualifying',
  'qualifying/1': 'qualifying1',
  'qualifying/2': 'qualifying2',
  'sprint-results': 'sprint',
  'sprint-qualifying': 'sprintQualifying',
  'sprint-shootout': 'sprintQualifying',
  practice: 'practice1',
  'practice/0': 'warmup',
  'practice/1': 'practice1',
  'practice/2': 'practice2',
  'practice/3': 'practice3',
  'practice/4': 'practice4',
  'practice-1': 'practice1',
  'practice-2': 'practice2',
  'practice-3': 'practice3',
  'practice-4': 'practice4',
  'starting-grid': 'startingGrid',
  'sprint-grid': 'sprintStartingGrid',
  'fastest-laps': 'fastestLaps',
  'pit-stop-summary': 'pitStops',
};
const seasonDir = () => join(process.env.OVP_CACHE_DIR ?? join(process.cwd(), ".cache"), "season");
const seasonFile = (year) => join(seasonDir(), `${year}.json`);

function readSeasonCache(year) {
  try {
    if (!existsSync(seasonFile(year))) return null;
    const raw = JSON.parse(readFileSync(seasonFile(year), "utf8"));
    if (!raw.data) return null;
    const merged = mergeBundledClassifications(raw.data,year);
    if (merged !== raw.data) writeSeasonCache(year,merged,Number(raw.at ?? 0));
    const repaired = backfillSeason(merged, year);
    repaired.teamColors ??= Object.fromEntries((repaired.standings?.teams ?? []).map((t) => [t.team, colorForTeam(t.team, year)]));
    return { at: Number(raw.at ?? 0), data: stampResultVersion(repaired, new Date(Number(raw.at ?? 0)).toISOString()) };
  } catch {
    return null;
  }
}

function stampResultVersion(data, checkedAt) {
  // Version 4 already discovered every official session and kept its columns.
  // Transfer that evidence to each round so a live season can retain its finals.
  if (data.sessionResultsVersion === SESSION_RESULTS_VERSION) {
    for (const race of data.races ?? []) {
      if (!race.resultsIncomplete) {
        race.sessionResultsVersion ??= SESSION_RESULTS_VERSION;
        race.resultsCheckedAt ??= data.resultsSyncedAt || data.syncedAt || checkedAt;
      }
    }
  }
  return data;
}

function hasCompleteResultTables(race) {
  if (race.sessionResultsVersion !== SESSION_RESULTS_VERSION || race.resultsIncomplete || !race.results?.race?.length) return false;
  if (!race.resultSources?.race || !race.resultHeaders?.race?.length) return false;
  for (const [key, url] of Object.entries(race.resultSources)) {
    if (!url || !race.results[key]?.length || !race.resultHeaders[key]?.length) return false;
  }
  for (const [key, rows] of Object.entries(race.results)) {
    if (rows?.length && (!race.resultSources[key] || !race.resultHeaders[key]?.length)) return false;
  }
  return true;
}

/** Completion requires actual complete result tables as well as an ended race. */
export function isRaceResultsSettled(race, year, now = Date.now()) {
  if (!hasCompleteResultTables(race)) return false;
  const end = Date.parse(race.sessions?.find(session => session.key === 'race')?.endUtc || race.endDate || '');
  return Number.isFinite(end) ? end <= now && Date.parse(race.resultsCheckedAt || '') >= end : Number(year) < new Date(now).getFullYear();
}

function isSeasonSettled(data, year) {
  if (!data?.races?.length || !data.races.every(race => isRaceResultsSettled(race, year))) return false;
  const checked = Date.parse(data.standingsCheckedAt || '');
  const ends = data.races.map(race => Date.parse(race.sessions?.find(s => s.key === 'race')?.endUtc || race.endDate || '')).filter(Number.isFinite);
  return !data.standingsIncomplete && !!data.standings?.drivers?.length && (Number(year) < 1958 || !!data.standings?.teams?.length)
    && Number.isFinite(checked) && (ends.length ? checked >= Math.max(...ends) : Number(year) < new Date(checked).getFullYear());
}

function seasonMemoryKey(year) { return `${seasonFile(year)}:${year}`; }

function seedSeason(year, data) {
  const seeded = stampResultVersion(backfillSeason({year:Number(year),races:structuredClone(data.races),standings:structuredClone(data.standings ?? {drivers:[],teams:[]}),standingsCheckedAt:data.standingsCheckedAt ?? data.syncedAt,standingsIncomplete:data.standingsIncomplete,teamColors:data.teamColors ?? {},sessionResultsVersion:data.sessionResultsVersion}, Number(year)), data.resultsSyncedAt || data.syncedAt);
  return { at: Date.parse(data.resultsSyncedAt || data.syncedAt || '') || 0, data: seeded };
}

function writeSeasonCache(year, data, at = Date.now()) {
  writeJsonCache(seasonFile(year), {at,data});
}

/** 从该站结果页发现实际场次；年份总索引通常只有正赛链接。保留已有结果以便失败后重试。 */
export async function fetchRaceSessionResults(year, race, { cache = true, force = false, log = () => {}, existing = race.results ?? {}, fetchHtml = getHtml } = {}) {
  if (cache && !force && isRaceResultsSettled({ ...race, results: existing }, year)) {
    return { results: existing, resultSources: race.resultSources, resultHeaders: race.resultHeaders, resultNotes:race.resultNotes ?? {},resultsProvisional:race.resultsProvisional ?? pendingResultNote(race.resultNotes?.race),raceResultCheckedAt:race.raceResultCheckedAt,raceResultIncomplete:race.raceResultIncomplete, complete: true };
  }
  const results = { race: [], practice: [], ...Object.fromEntries(Object.values(RESULT_SESSIONS).map(key => [key, []])), ...existing };
  const base = `${BASE}/en/results/${year}/races/${race.raceId}/${race.slug}/`;
  const basePath = new URL(base).pathname;
  const resultSources = { ...race.resultSources, race: base + 'race-result' };
  const resultHeaders = { ...race.resultHeaders };
  const resultNotes = { ...race.resultNotes };
  let raceResultCheckedAt = race.raceResultCheckedAt;
  let raceResultIncomplete = race.raceResultIncomplete;
  let resultsProvisional = race.resultsProvisional ?? pendingResultNote(resultNotes.race);
  // In 2021–22 "Sprint Qualifying" named the sprint race itself. A separate
  // sprint qualifying session was introduced in 2023 as the Sprint Shootout.
  if (Number(year) < 2023 && results.sprintQualifying.length) {
    if (!results.sprint.length && results.sprintQualifying.some(row => row.laps || row.points)) results.sprint = results.sprintQualifying;
    results.sprintQualifying = [];
    delete resultSources.sprintQualifying;
    delete resultHeaders.sprintQualifying;
  }
  let complete = true;
  // An earlier HTTP 200 can still be an empty or partial page. A user retry
  // bypasses those HTML entries, then replaces them with the successful fetch.
  const end = Date.parse(race.sessions?.find(session => session.key === 'race')?.endUtc || race.endDate || '');
  const existingFinal = !!existing.race?.length && (Number.isFinite(end) ? end <= Date.now() : Number(year) < new Date().getFullYear()) &&
    (!race.resultsCheckedAt || !Number.isFinite(end) || Date.parse(race.resultsCheckedAt) >= end);
  const requestOptions = { cache, refresh: force || race.resultsIncomplete === true, settled: existingFinal };
  try {
    const $ = load(await fetchHtml(base + 'race-result', requestOptions));
    const raceTable = parseResultPage($);
    const raceRows = raceTable.rows;
    if (raceTable.head.length) resultHeaders.race = raceTable.head;
    if (raceRows.length) {
      results.race = raceRows;
      resultNotes.race = raceTable.note;
      raceResultCheckedAt = new Date().toISOString();
      raceResultIncomplete = false;
      resultsProvisional = pendingResultNote(raceTable.note);
    } else if (existing.race?.length) { complete = false; raceResultIncomplete = true; }
    // 取消的赛事与未开赛的分站没有成绩，不凭空补出场次。
    const links = new Map();
    $('a[href]').each((_, el) => {
      let url;
      try { url = new URL($(el).attr('href'), BASE); } catch { return; }
      if (url.origin !== BASE || !url.href.startsWith(base)) return;
      const kind = url.pathname.slice(basePath.length).replace(/\/$/, '');
      if (Object.hasOwn(RESULT_SESSIONS, kind)) {
        const key = kind === 'sprint-qualifying' && Number(year) < 2023 ? 'sprint' : RESULT_SESSIONS[kind];
        links.set(key, url.href);
        resultSources[key] = url.href;
      }
    });
    if (!raceRows.length && !links.size && !/race result/i.test($('h1').text()) && !/no results/i.test($.text())) complete = false;
    for (const [key, url] of links) {
      if (cache && !force && existingFinal && results[key]?.length && resultHeaders[key]?.length) continue;
      try {
        const {head, rows, note} = parseResultPage(load(await fetchHtml(url, requestOptions)));
        if (head.length) resultHeaders[key] = head;
        if (rows.length) {
          resultNotes[key] = note;
          if (force || !cache || !existingFinal || !results[key]?.length) results[key] = rows;
        } else if (results.race.length) complete = false;
      } catch (error) {
        complete = false;
        log(`结果失败 ${year}/${race.slug}/${key}: ${error.message}`);
      }
    }
  } catch (error) {
    complete = false;
    if (existing.race?.length) raceResultIncomplete = true;
    log(`结果失败 ${year}/${race.slug}: ${error.message}`);
  }
  // Keep the old single-practice field readable by older callers and snapshots.
  if (results.practice1.length) {
    results.practice = results.practice1;
    if (resultSources.practice1) resultSources.practice = resultSources.practice1;
    if (resultHeaders.practice1) resultHeaders.practice = resultHeaders.practice1;
    if (resultNotes.practice1 !== undefined) resultNotes.practice = resultNotes.practice1;
  }
  return { results, resultSources, resultHeaders, resultNotes,resultsProvisional,raceResultCheckedAt,raceResultIncomplete, complete };
}

const SEASON_RUNNING = new Map();
const SEASON_WRITES = new Map();
function withSeasonLock(year, action) {
  const key = seasonMemoryKey(year);
  const previous = SEASON_WRITES.get(key);
  const pending = (async () => {
    if (previous) await previous.catch(() => {});
    return action();
  })().finally(() => { if (SEASON_WRITES.get(key) === pending) SEASON_WRITES.delete(key); });
  SEASON_WRITES.set(key, pending);
  return pending;
}

export async function fetchSeason(year, options = {}) {
  const mode = options.force === true || options.cache === false ? 'force' : 'normal';
  const key = `${seasonMemoryKey(year)}:${mode}`;
  if (SEASON_RUNNING.has(key)) return SEASON_RUNNING.get(key);
  const pending = withSeasonLock(year, () => fetchSeasonData(year, options)).finally(() => SEASON_RUNNING.delete(key));
  SEASON_RUNNING.set(key, pending);
  return pending;
}

async function fetchSeasonData(year, { log = () => {}, cache = true, force = false, seed } = {}) {
  const season = Number(year);
  const key = seasonMemoryKey(season);
  const entry = cache ? SEASON_CACHE.get(key) ?? readSeasonCache(season) ??
    (seed ? seedSeason(season, seed) : season === bundledSnapshot.season ? seedSeason(season, bundledSnapshot) : null) : null;
  const previous = entry?.data;
  const fresh = entry && Date.now() - entry.at < SEASON_TTL;
  if (cache && !force && previous && (isSeasonSettled(previous, season) ||
      (fresh && previous.sessionResultsVersion === SESSION_RESULTS_VERSION && !previous.races.some(r => r.resultsIncomplete)))) {
    SEASON_CACHE.set(key, entry);
    if (!existsSync(seasonFile(season))) writeSeasonCache(season, previous, entry.at);
    return previous;
  }

  const migrating = previous && previous.sessionResultsVersion !== SESSION_RESULTS_VERSION;
  let order = previous?.races?.map(r => ({raceId:r.raceId,slug:r.slug})) ?? [];
  // Completed rounds survive expiration. A schema upgrade only needs missing
  // tables, while an active calendar can still gain or lose rounds.
  if (!order.length || force || (!migrating && !fresh && season >= new Date().getFullYear() && previous.races.some(r => !r.results?.race?.length))) {
    log(`读取 ${season} 结果索引…`);
    try {
    const $idx = load(await getHtml(`${BASE}/en/results/${season}/races`, { cache, refresh: force }));
    const discovered = [];
    $idx(`a[href*="/en/results/${season}/races/"]`).each((_, el) => {
      const href = $idx(el).attr('href') ?? '';
      const m = new RegExp(`/en/results/${season}/races/(\\d+)/([a-z0-9-]+)/([a-z0-9-]+(?:/\\d+)?)$`).exec(href);
      if (!m) return;
      const id = Number(m[1]);
      if (!discovered.some(r => r.raceId === id)) discovered.push({raceId:id,slug:m[2]});
    });
    if (discovered.length) order = discovered;
    else if (!order.length) throw new Error(`${season} results index contained no races`);
    } catch (error) {
      if (force || !previous) throw error;
      log(`赛季索引暂不可用，保留本地数据：${error.message}`);
      return previous;
    }
  }
  log(`${season}：${order.length} 站，复用已结束赛事的本地缓存`);

  let sessionsComplete = true;
  const races = await mapLimit(order, 4, async (r) => {
    const saved = previous?.races?.find(old => old.raceId === r.raceId);
    if (cache && !force && saved && isRaceResultsSettled(saved, season)) return saved;
    const fetched = await fetchRaceSessionResults(season, { ...saved, ...r }, { cache, force, log, existing:saved?.results });
    if (!fetched.complete) sessionsComplete = false;
    let schedule = saved ?? (season < SEASON ? backfillSeason({ races: [{ slug: r.slug, sessions: [] }] }, season).races[0] : null);
    try {
      if (force || (!saved && !schedule?.sessions?.length) || (!migrating && !fetched.results.race.length && !fresh)) {
        const $ = load(await getHtml(`${BASE}/en/racing/${season}/${racingSlug(r.slug, season)}`, { cache, refresh:force }));
        const parsed = parseSchedule($);
        if (parsed?.sessions?.length) schedule = parsed;
      }
    } catch {
      /* ignore */
    }
    return {
      ...saved,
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
      resultSources: fetched.resultSources,
      resultHeaders: fetched.resultHeaders,
      resultNotes: fetched.resultNotes,
      resultsProvisional: fetched.resultsProvisional,
      raceResultCheckedAt: fetched.raceResultCheckedAt,
      raceResultIncomplete: fetched.raceResultIncomplete,
      resultsIncomplete: !fetched.complete,
      sessionResultsVersion: fetched.complete ? SESSION_RESULTS_VERSION : undefined,
      resultsCheckedAt: new Date().toISOString(),
    };
  });
  races.forEach((r, i) => (r.round = i + 1));

  let standings = previous?.standings ?? { drivers: [], teams: [] };
  let standingsCheckedAt = previous?.standingsCheckedAt;
  let standingsIncomplete = previous?.standingsIncomplete ?? false;
  try {
    if (force || !previous || (!migrating && !fresh)) {
    standingsIncomplete = true;
    const $d = load(await getHtml(`${BASE}/en/results/${season}/drivers`, { cache, refresh:force || previous?.standingsIncomplete === true }));
    const $t = load(await getHtml(`${BASE}/en/results/${season}/team`, { cache, refresh:force || previous?.standingsIncomplete === true }));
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
    const parsed = { drivers: parse($d, "drivers"), teams: parse($t, "teams") };
    if (parsed.drivers.length && (season < 1958 || parsed.teams.length)) {
      standings = parsed;
      standingsCheckedAt = new Date().toISOString();
      standingsIncomplete = false;
    }
    }
  } catch {
    /* 1950 之前没有车队榜 */
  }

  const data = backfillSeason({ year: season, races, standings, standingsCheckedAt, standingsIncomplete, teamColors: {} }, season);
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
