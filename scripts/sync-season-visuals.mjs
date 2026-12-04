// 固定赛季 + 车手 + 车队的资源；失败不借用现役或其它年份的队服。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { load } from 'cheerio';
import { teamIdentity, colorForTeam } from '../plugins/team-colors.mjs';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const manifestPath = 'src/data/season-visuals.json';
const manifest = existsSync(manifestPath) ? read(manifestPath) : {};
const current = read('src/data/f1.json');
const historical = read('src/data/driver-portraits.json');
const overrides = read('src/data/season-visual-sources.json');
const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const slugFor = (team, year) => ({
  'red bull': 'red-bull-racing', haas: year === 2025 ? 'haas-f1-team' : 'haas',
  'alfa romeo': year <= 2021 ? 'alfa-romeo-racing' : 'alfa-romeo',
  sauber: year >= 2024 ? 'kick-sauber' : 'sauber',
}[team] ?? team.replaceAll(' ', '-'));
mkdirSync('.cache/portrait-source', { recursive: true });
mkdirSync('.cache/season-visuals', { recursive: true });
async function download(url, path) {
  if (existsSync('public' + path)) return true;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok || r.headers.get('x-cld-error') || !r.headers.get('content-type')?.startsWith('image/')) return false;
    const bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.subarray(1, 4).toString() !== 'PNG' && bytes.subarray(8, 12).toString() !== 'WEBP' && !(bytes[0] === 255 && bytes[1] === 216)) return false;
    mkdirSync('public' + path.slice(0, path.lastIndexOf('/')), { recursive: true });
    writeFileSync('public' + path, bytes);
    return true;
  } catch { return false; }
}
const missing = [];
const start = Number(process.argv[2] ?? 2018);
const end = Number(process.argv[3] ?? current.season);
for (let year = start; year <= end; year++) {
  const htmlFile = `.cache/portrait-source/${year}.html`;
  if (!existsSync(htmlFile)) {
    const response = await fetch(`https://www.formula1.com/en/results/${year}/drivers`);
    if (!response.ok) throw Error(`Standings ${year}: HTTP ${response.status}`);
    writeFileSync(htmlFile, await response.text());
  }
  const $ = load(readFileSync(htmlFile, 'utf8'));
  const drivers = [];
  $('table tbody tr').each((_, tr) => {
    const td = $(tr).find('td');
    const name = td.eq(1).text().replace(/\s+/g, ' ').trim().replace(/[A-Z]{3}$/, '').trim();
    if (name) drivers.push({ name, team: teamIdentity(td.eq(3).text()) });
  });
  if (year === current.season) drivers.push(...current.drivers.map(d => ({ name: d.name, team: teamIdentity(d.team) })));
  // 同季换队、替补也有独立条目。
  drivers.push(...(overrides[year]?.drivers ?? []).map(d => ({ name: d.name, team: teamIdentity(d.team) })));
  const unique = [...new Map(drivers.map(d => [`${normalize(d.name)}:${d.team}`, d])).values()];
  const season = manifest[year] ??= { drivers: {}, teams: {} };
  const jobs = unique.map(d => async () => {
    const key = normalize(d.name), id = `${key}:${d.team}`;
    if (season.drivers[id] && existsSync('public' + season.drivers[id].path)) return;
    const explicit = overrides[year]?.drivers?.find(r => normalize(r.name) === key && teamIdentity(r.team) === d.team);
    const extension = explicit?.extension ?? (year >= 2024 ? 'webp' : 'png');
    const path = `/season-visuals/${year}/drivers/${key}-${normalize(d.team)}.${extension}`;
    let url = explicit?.url;
    if (!url && year < 2024) {
      const surname = ({ zhouguanyu: 'zhou', nyckdevries: 'devries' })[key] ?? normalize(d.name.split(' ').at(-1));
      url = `https://media.formula1.com/content/dam/fom-website/drivers/${year}Drivers/${surname}.png`;
    } else if (!url) {
      const active = current.drivers.find(r => normalize(r.name) === key);
      const code = /\/([a-z]{6}\d{2})\//.exec(active?.headshot ?? '')?.[1]
        ?? /\/([a-z]{6}\d{2})\.png/i.exec(historical[key]?.url ?? '')?.[1];
      if (!code) { missing.push({ year, ...d, reason: 'driver code unavailable' }); return; }
      const team = slugFor(d.team, year).replaceAll('-', '');
      url = `https://media.formula1.com/image/upload/c_fit,w_320/q_auto/common/f1/${year}/${team}/${code}/${year}${team}${code}right.webp`;
    }
    if (await download(url, path)) season.drivers[id] = { name: d.name, team: d.team, path, source: explicit?.source ?? url, ...(explicit?.source ? { download: url } : {}) };
    else missing.push({ year, ...d, source: url });
  });
  const teams = new Set([...unique.map(d => d.team), ...Object.keys(overrides[year]?.teams ?? {})]);
  for (const team of teams) jobs.push(async () => {
    const entry = season.teams[team] ??= {};
    entry.color = colorForTeam(team, year);
    if (entry.path && existsSync('public' + entry.path)) return;
    if (entry.extraction) {
      missing.push({ year, team, reason: 'Restore the FIA PDF crop with scripts/extract-season-logos.py' });
      return;
    }
    const slug = slugFor(team, year), asset = slug.replaceAll('-', '');
    const explicit = overrides[year]?.teams?.[team];
    const path = `/season-visuals/${year}/teams/${slug}.${explicit?.extension ?? (year >= 2024 ? 'webp' : 'png')}`;
    const url = explicit?.url ?? (year >= 2024
      ? `https://media.formula1.com/image/upload/c_fit,w_160/q_auto/common/f1/${year}/${asset}/${year}${asset}logowhite.webp`
      : `https://media.formula1.com/content/dam/fom-website/teams/${year}/${team === 'haas' ? 'haas-f1-team' : slug}-logo.png`);
    if (await download(url, path)) Object.assign(entry, { path, source: explicit?.source ?? url });
    else missing.push({ year, team, source: url });
  });
  for (let i = 0; i < jobs.length; i += 5) await Promise.all(jobs.slice(i, i + 5).map(fn => fn()));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(year, Object.keys(season.drivers).length, 'portraits', Object.values(season.teams).filter(t => t.path).length, 'logos');
}
writeFileSync('.cache/season-visuals/missing.json', JSON.stringify(missing, null, 2) + '\n');
console.log('Unavailable assets:', missing.length, '(see .cache/season-visuals/missing.json)');
