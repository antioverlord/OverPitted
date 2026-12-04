// F1 官方历史头像资源 + 名人堂照片。下载前检查状态、MIME 与图片签名。
import { load } from "cheerio";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const root = "public/drivers/history";
mkdirSync(root, { recursive: true });
mkdirSync(".cache/portrait-source", { recursive: true });
const catalogFile = "src/data/driver-portraits.json";
const catalog = existsSync(catalogFile) ? JSON.parse(readFileSync(catalogFile, "utf8")) : {};
const normalize = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const names = new Set();
for (const year of [1950,1960,1970,1980,1990,1995,2000,2005,2010,2015,2018,2019,2020,2021,2022,2023,2024,2025,2026]) {
  const file = `.cache/portrait-source/${year}.html`;
  const html = existsSync(file) ? readFileSync(file, "utf8") : await (await fetch(`https://www.formula1.com/en/results/${year}/drivers`)).text();
  writeFileSync(file, html);
  const $ = load(html);
  $("table tbody tr").each((_, tr) => {
    const name = $(tr).find("td").eq(1).text().replace(/\s+/g," ").trim().replace(/[A-Z]{3}$/, "").trim();
    if (name) names.add(name);
  });
}
const indexResponse = await fetch("https://www.formula1.com/en/drivers/hall-of-fame");
const $hall = load(await indexResponse.text());
const hall = new Map();
$hall('a[href*="drivers-hall-of-fame-"]').each((_, a) => {
  const name = $hall(a).text().trim();
  const url = $hall(a).parent().parent().find("img").attr("src");
  if (url) { names.add(name); hall.set(normalize(name), { url, source: "https://www.formula1.com" + $hall(a).attr("href") }); }
});
async function download(url, name, source) {
  const key = normalize(name);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) return false;
    const bytes = Buffer.from(await res.arrayBuffer());
    const png = bytes.subarray(1,4).toString() === "PNG";
    const webp = bytes.subarray(8,12).toString() === "WEBP";
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!png && !webp && !jpg) return false;
    const file = `${key}.${png ? 'png' : webp ? 'webp' : 'jpg'}`;
    writeFileSync(`${root}/${file}`, bytes);
    catalog[key] = { name, path: `/drivers/history/${file}`, url, source, fetchedAt: new Date().toISOString() };
    return true;
  } catch { return false; }
}
const special = {
  'Mick Schumacher': ['MICSCH02_Mick_Schumacher','micsch02'],
  'Nicholas Latifi': ['NICLAT01_Nicholas_Latifi','niclat01'],
  'Nyck De Vries': ['NYCDEV01_Nyck_De%20Vries','nycdev01'],
  'Zhou Guanyu': ['GUAZHO01_Guanyu_Zhou','guazho01'],
};
const all = [...names];
for (let i = 0; i < all.length; i += 6) {
  await Promise.all(all.slice(i,i+6).map(async name => {
    const key = normalize(name);
    if (catalog[key] && existsSync('public' + catalog[key].path)) return;
    const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const parts = ascii.split(" ");
    const code = (parts[0].slice(0,3) + parts.at(-1).slice(0,3) + '01').toUpperCase();
    const [folder, stem] = special[name] ?? [`${code}_${parts.join('_')}`,code.toLowerCase()];
    const url = `https://www.formula1.com/content/dam/fom-website/drivers/${folder[0]}/${folder}/${stem}.png.transform/1col/image.png`;
    if (await download(url,name,url)) return;
    const card = hall.get(key);
    if (card) await download(card.url.replace(/w_\d+/,'w_400'),name,card.source);
  }));
  writeFileSync(catalogFile, JSON.stringify(catalog,null,2)+'\n');
  console.log(`${Math.min(i+6,all.length)}/${all.length}: ${Object.keys(catalog).length} portraits`);
}
writeFileSync('.cache/completion-audit/missing-portraits.json',JSON.stringify(all.filter(n=>!catalog[normalize(n)]),null,2));
