// 使用保存的官方赛季数据检查生产前端，测试窗口保持隐藏。
const { app, BrowserWindow } = require("electron");
const { createServer } = require("node:http");
const { readFileSync, writeFileSync, mkdirSync, existsSync } = require("node:fs");
const { resolve, extname } = require("node:path");
const { load } = require("cheerio");
const assert = require("node:assert/strict");
const output = resolve(".cache/season-visuals/ui");
mkdirSync(output, { recursive: true });
app.setPath("userData", resolve(output, "profile"));
app.commandLine.appendSwitch("force-prefers-reduced-motion", "reduce");
const snapshot = JSON.parse(readFileSync("src/data/f1.json"));
const catalog = JSON.parse(readFileSync("src/data/season-visuals.json"));
const checks = [];
const seasonData = year => {
  const cached = `.cache/season/${year}.json`;
  if (existsSync(cached)) return JSON.parse(readFileSync(cached)).data;
  const $ = load(readFileSync(`.cache/portrait-source/${year}.html`, "utf8"));
  const drivers = [];
  $("table tbody tr").each((_, tr) => {
    const td = $(tr).find("td");
    const raw = td.eq(1).text().replace(/\s+/g, " ").trim();
    drivers.push({ pos: td.eq(0).text(), name: raw.replace(/[A-Z]{3}$/, "").trim(), code: raw.slice(-3), nationality: td.eq(2).text(), team: td.eq(3).text(), points: td.eq(4).text() });
  });
  return { year, races: [], standings: { drivers, teams: Object.keys(catalog[year].teams).map((team, i) => ({ team, points: "1", pos: String(i + 1) })) } };
};
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
let win, server;
const timer = setTimeout(() => finish(1, "timeout"), 120000);
function finish(code, error) {
  clearTimeout(timer);
  writeFileSync(resolve(output, "result.json"), JSON.stringify({ passed: !code, checks, error }, null, 2));
  server?.close();
  app.exit(code);
}
app.whenReady().then(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/f1/")) {
      res.setHeader("Content-Type", "application/json");
      const data = url.pathname === "/f1/season" ? seasonData(Number(url.searchParams.get("year"))) : url.pathname === "/f1/data" ? snapshot : { ok: true, status: 200 };
      res.end(JSON.stringify(data)); return;
    }
    const file = resolve("dist", "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
    if (!file.startsWith(resolve("dist") + require("node:path").sep) || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader("Content-Type", mime[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  win = new BrowserWindow({ show: false, width: 1400, height: 1000, webPreferences: { backgroundThrottling: false, offscreen: true } });
  const js = code => win.webContents.executeJavaScript(code);
  const wait = async condition => {
    for (let i = 0; i < 100; i++) { if (await js(condition)) return; await new Promise(r => setTimeout(r, 100)); }
    throw Error("Timed out: " + condition);
  };
  try {
    for (const year of [2026, 2025, 2024, 2022, 2019, 2018]) {
      await win.loadURL(`${base}/?page=data&year=${year}`);
      await wait("document.querySelectorAll('.board.teams li').length > 0 && [...document.querySelectorAll('.team-logo img,.standing-portrait')].every(i => i.complete && i.naturalWidth > 0)");
      const images = await js("[...document.querySelectorAll('.team-logo img,.standing-portrait')].map(i => i.getAttribute('src'))");
      assert.ok(images.every(src => src.includes(`/season-visuals/${year}/`) || src.includes(`/f1/${year}/`)), `${year}: image escaped season: ${images.filter(src => !src.includes(`/season-visuals/${year}/`))}`);
      assert.equal(await js("document.querySelectorAll('.team-logo img').length"), year === 2026 || year === 2018 ? 11 : 10);
      if (year === 2025) {
        assert.match(await js("[...document.querySelectorAll('.standing-portrait')].find(i => i.alt.includes('Lewis Hamilton')).src"), /lewishamilton-ferrari/);
        assert.equal(await js("getComputedStyle([...document.querySelectorAll('.board.teams li')].find(li => /Sauber/i.test(li.textContent)).querySelector('.bar > i')).backgroundColor"), "rgb(82, 226, 82)");
      }
      if (year === 2024) assert.match(await js("[...document.querySelectorAll('.standing-portrait')].find(i => i.alt.includes('Lewis Hamilton')).src"), /lewishamilton-mercedes/);
      // 这里只验证数据布局；隐藏启动挡板，避免离屏窗口暂停动画遮住截图。
      await js("document.querySelector('.shutter')?.style.setProperty('visibility', 'hidden')");
      await new Promise(r => setTimeout(r, 300));
      writeFileSync(resolve(output, `standings-${year}.png`), (await win.webContents.capturePage()).toPNG());
      checks.push(`${year}: season portraits and logos loaded`);
    }
    await win.loadURL(`${base}/?page=profile&year=2018`);
    await wait("document.querySelector('h1')?.textContent === '介绍'");
    const profileImages = await js("[...document.querySelectorAll('img')].map(i => i.getAttribute('src')).filter(s => s?.includes('/2026/') && s.includes('right.webp'))");
    assert.ok(profileImages.length >= 22, "profile must remain current after selecting 2018");
    assert.ok(profileImages.some(src => src.includes('2026ferrarilewham01')));
    checks.push("profile retains current 2026 roster and Hamilton Ferrari photo after historical selection");
    finish(0);
  } catch (e) {
    writeFileSync(resolve(output, "failure.png"), (await win.webContents.capturePage()).toPNG());
    finish(1, String(e.stack || e));
  }
});
