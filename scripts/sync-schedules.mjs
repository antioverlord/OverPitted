import { load } from "cheerio";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseSchedule, TRACK_TZ } from "../plugins/f1-fetch.mjs";

const BASE = "https://www.formula1.com";
const cache = ".cache/schedule-source";
mkdirSync(cache, { recursive: true });
async function page(path) {
  const file = `${cache}/${path.replaceAll("/", "_")}.html`;
  if (existsSync(file)) return readFileSync(file, "utf8");
  const response = await fetch(BASE + path, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const html = await response.text();
  writeFileSync(file, html);
  return html;
}
const all = {};
for (let year = 2018; year <= 2027; year++) {
  const $ = load(await page(`/en/racing/${year}`));
  const links = [...new Set($(`a[href*="/en/racing/${year}/"]`).map((_, a) => $(a).attr("href")).get())]
    .filter((path) => new RegExp(`^/en/racing/${year}/[a-z0-9-]+$`).test(path) && !path.includes("pre-season"));
  const rows = [];
  for (let i = 0; i < links.length; i += 4) {
    rows.push(...await Promise.all(links.slice(i, i + 4).map(async (path) => {
      const rawSlug = path.split("/").pop();
      const slug = rawSlug === "united-arab-emirates" ? "abu-dhabi" : rawSlug === "emiliaromagna" ? "emilia-romagna" : rawSlug === "germany" && year === 2020 ? "eifel" : rawSlug === "turkey" && year === 2027 ? "t-rkiye" : rawSlug;
      const $race = load(await page(path));
      const schedule = parseSchedule($race);
      if (!schedule && /called off/i.test($race('h1').text())) return null;
      if (!schedule) throw new Error(`Missing schedule: ${path}`);
      const tz = /Kuala Lumpur|Sepang/i.test(schedule.city) ? "Asia/Kuala_Lumpur" : TRACK_TZ[slug] ?? "UTC";
      return { ...schedule, slug, tz, source: BASE + path };
    })));
  }
  all[year] = rows.filter(Boolean);
  console.log(year, all[year].length, 'races,', all[year].reduce((n, r) => n + r.sessions.length, 0), 'sessions');
}
writeFileSync("plugins/race-schedules.json", JSON.stringify({ fetchedAt: new Date().toISOString(), seasons: all }));
mkdirSync("public/schedules", { recursive: true });
for (const [year, races] of Object.entries(all)) {
  writeFileSync(`public/schedules/${year}.json`, JSON.stringify({
    year: Number(year), races: races.map((r, i) => ({ ...r, round: i + 1, raceId: 0,
      sprint: r.sessions.some((s) => s.key === "sprint"), results: { race: [], qualifying: [], sprint: [], sprintQualifying: [], practice: [] } })),
    standings: { drivers: [], teams: [] },
  }));
}
