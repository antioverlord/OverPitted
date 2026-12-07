// Refresh the official champions list, title years and locally bundled photographs.
// Biographies are independently written Chinese profiles, never copied article bodies.
import { load } from 'cheerio';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const HALL_SOURCE = 'https://www.formula1.com/en/drivers/hall-of-fame';
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseTitleYears(label) {
  const years = new Set();
  for (const match of label.matchAll(/\b((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)?\d{2}))?\b/g)) {
    const first = Number(match[1]);
    const last = match[2]?.length === 2 ? Math.floor(first / 100) * 100 + Number(match[2]) : Number(match[2] || match[1]);
    if (last < first || last - first > 20) throw new Error(`Invalid championship span: ${label}`);
    for (let year = first; year <= last; year++) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

export function parseHallIndex(html) {
  const $ = load(html);
  const seen = new Set();
  return $('a[href*="drivers-hall-of-fame-"]').toArray().flatMap(link => {
    const href = $(link).attr('href');
    const slug = href?.match(/drivers-hall-of-fame-([a-z-]+)\./)?.[1];
    if (!slug || seen.has(slug)) return [];
    seen.add(slug);
    return [{ slug, name: clean($(link).text()), source: new URL(href, HALL_SOURCE).href }];
  });
}

export function parseHallProfile(html, entry) {
  const $ = load(html);
  const label = $('main p').toArray().map(p => clean($(p).text())).find(text => /^HALL OF FAME\s*[-–—]/i.test(text)) || '';
  const titleYears = parseTitleYears(label);
  if (!titleYears.length) throw new Error(`No championship years for ${entry.name}`);
  const sources = new Set();
  const images = $('main [class*="ImageCard-module_imagecard"] img').toArray().flatMap(img => {
    const sourceUrl = $(img).attr('src');
    if (!sourceUrl?.startsWith('https://media.formula1.com/') || sources.has(sourceUrl)) return [];
    sources.add(sourceUrl);
    const card = $(img).closest('[class*="ImageCard-module_imagecard"]');
    const sourceCaption = clean(card.find('[class*="ImageCard-module_footer"]').text());
    const credit = /\(Photo by ([^)]+)\)/i.exec(sourceCaption)?.[1] || '';
    // Preserve provenance and available photographer credits without republishing article captions.
    return [{ sourceUrl, caption: '', alt: entry.name, credit }];
  }).slice(0, 3);
  if (!images.length) throw new Error(`No photographs for ${entry.name}`);
  return { ...entry, titleYears, images };
}

async function pool(items, limit, fn) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) { const index = cursor++; await fn(items[index], index); }
  }));
}

export async function syncHallOfFame({ cached = false } = {}) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const cacheDir = resolve(root, '.cache/hall-of-fame');
  const imageDir = resolve(root, 'public/hall-of-fame');
  await mkdir(cacheDir, { recursive: true });
  await mkdir(imageDir, { recursive: true });
  const editorial = JSON.parse(await readFile(resolve(root, 'src/data/hall-of-fame-zh.json'), 'utf8'));
  async function html(url, key) {
    const path = resolve(cacheDir, `${key}.html`);
    if (cached) { try { return await readFile(path, 'utf8'); } catch {} }
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`${response.status}: ${url}`);
    const body = await response.text();
    await writeFile(path, body);
    return body;
  }
  const entries = parseHallIndex(await html(HALL_SOURCE, 'index'));
  if (entries.length < 34) throw new Error('Official hall of fame list is incomplete; existing snapshot was retained.');
  const champions = new Array(entries.length);
  await pool(entries, 4, async (entry, index) => {
    const profile = parseHallProfile(await html(entry.source, entry.slug), entry);
    const translated = editorial[entry.slug];
    // New champions remain usable and clearly identified before an editorial summary is added.
    champions[index] = { ...profile, nameZh: translated?.nameZh || entry.name,
      summary: translated?.summary || `${entry.name} 于 ${profile.titleYears.join('、')} 年赢得 F1 车手世界冠军。`,
      biography: translated?.biography || [translated?.summary || `${entry.name} 于 ${profile.titleYears.join('、')} 年赢得 F1 车手世界冠军。`],
      summarySource: entry.source };
    console.log(`${index + 1}/${entries.length} ${entry.name}: ${profile.titleYears.join(', ')}`);
  });
  const jobs = champions.flatMap(champion => champion.images.map((image, index) => ({ champion, image, index })));
  await pool(jobs, 4, async ({ champion, image, index }) => {
    const imageUrl = image.sourceUrl.replace(/w_\d+/, 'w_960');
    const response = await fetch(imageUrl, { signal: AbortSignal.timeout(30000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error(`Invalid image: ${imageUrl}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const extension = bytes.subarray(8, 12).toString() === 'WEBP' ? 'webp'
      : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg'
      : bytes.subarray(1, 4).toString() === 'PNG' ? 'png' : '';
    if (!extension) throw new Error(`Unrecognized image signature: ${imageUrl}`);
    image.path = `/hall-of-fame/${champion.slug}-${index + 1}.${extension}`;
    await writeFile(resolve(root, `public${image.path}`), bytes);
  });
  const snapshot = { source: HALL_SOURCE, syncedAt: new Date().toISOString(),
    imageCredit: '图片由 Formula 1 官网提供，版权归原摄影师及权利人所有。', champions };
  await writeFile(resolve(root, 'src/data/hall-of-fame.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
  const sources = ['# Hall of Fame photographs', '', `Source: ${HALL_SOURCE}`, '',
    `Retrieved: ${snapshot.syncedAt}`, '',
    'Official Formula 1 Hall of Fame photographs. Copyright remains with the original photographers and rights holders; no additional redistribution licence is implied. The Chinese biographies are independently written factual profiles, not full translations of the official articles. Original profile URLs remain recorded as source metadata.', '',
    ...champions.flatMap(c => [`## ${c.name}`, '', c.source, '', ...c.images.map(i => `- ${i.path}: ${i.sourceUrl}`), ''])];
  await writeFile(resolve(imageDir, 'SOURCES.md'), `${sources.join('\n')}\n`);
  console.log(`Saved ${champions.length} champions and ${jobs.length} photographs.`);
  return snapshot;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await syncHallOfFame({ cached: process.argv.includes('--cached') });
}
