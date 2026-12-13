/** Merge only pictured cards from a cached GridGarage extraction, preserving legacy IDs.
 * Run without --apply to stage/review; --apply copies only verified local WebP assets.
 * Prerequisites: sync-gridgarage-checklists.mjs, import-gridgarage-images.py, baseline.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { classifyCard, POLICY_ID } from './gacha-realism.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, '.cache/gridgarage-import');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const write = async (file, value) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const norm = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const number = value => /^\d+$/.test(value) ? String(Number(value)) : norm(value);
const source = await read(path.join(cache, 'checklists.json'));
const baseline = await read(path.join(cache, 'baseline/cards.json'));
const oldManifest = await read(path.join(cache, 'baseline/manifest.json'));
const editions = new Map((await read(path.join(root, 'docs/legacy-card-editions.json'))).cards.map(card => [card.cardId, card]));
const candidatesPath = path.join(cache, 'old-upgrades/upgrades-candidates.json');
const candidates = (await read(candidatesPath)).candidates;
const records = new Map();
for (const filename of await fs.readdir(path.join(cache, 'image-records'))) {
  if (!filename.endsWith('.json')) continue;
  const record = await read(path.join(cache, 'image-records', filename));
  records.set(record.sourceUrl, record);
}
const apply = process.argv.includes('--apply');
const incomplete = source.sets.flatMap(set => set.cards).filter(card => card.imageUrl && !records.has(card.sourceUrl));
const importReport = await read(path.join(cache, 'images.json')).catch(() => null);
const failures = new Map((importReport?.failures || []).map(entry => [entry.sourceUrl, entry.error]));
const quality = await read(path.join(cache, 'image-quality-audit.json')).catch(() => ({}));
const exclusions = new Map((quality.exclusions || []).map(entry => [entry.sourceUrl, entry.reason]));
if (apply && incomplete.some(card => !failures.has(card.sourceUrl))) throw new Error('Some source images have not been processed; finish image import first');

// Some NOW checklist rows carry the parallel only in their public card URL.
function parallelOf(card) {
  if (card.parallel) return card.parallel;
  const match = /^\d{4}-topps-now-(gold-foil|black|green|blue|purple|red|orange|gold|rainbow-foil)-/.exec(card.slug);
  return match ? match[1].split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ') : '';
}
function metadata(card, set) {
  return { setName: set.title, setSlug: set.setSlug, subset: card.subset || '', parallel: parallelOf(card),
    ...(card.printRun ? { printRun: card.printRun } : {}), ...(card.serial ? { serial: card.serial } : {}), sourceSlug: card.slug, checklistUrl: set.sourceUrl };
}
function legacyMatch(card, set) {
  const direct = set.cards.find(candidate => candidate.sourceUrl === card.sourceUrl);
  if (direct) return direct;
  // A parallel must never be merged into the matching base card merely by number.
  if (/refractor|superfractor|variation|sonar|mini.?diamond/i.test(card.series)) return null;
  const matches = set.cards.filter(candidate => number(candidate.number) === number(card.number)
    && !parallelOf(candidate));
  if (matches.length !== 1) return null;
  const candidate = matches[0];
  const driver = norm(card.driver).replace('formula1', 'formulaone').replace('team', '').replace(/hp$/, '');
  const name = norm(candidate.name).replace('formula1', 'formulaone').replace('team', '').replace(/hp$/, '');
  // GridGarage's #37 subject omits Norris; the official old source names all three.
  const reviewedAliases = { 'now-2024-037-british-trio': '2024-topps-now-base-base-george-russell-lewis-hamilton-37' };
  const groupMatch = reviewedAliases[card.id] === candidate.slug;
  if (driver !== name && !groupMatch) throw new Error(`Manual identity review required: ${card.id}: ${card.driver} / ${candidate.name}`);
  return candidate;
}
// Independent physical scans can be larger but noisier than existing digital masters.
const safeConfidence = new Set(['confirmed-same-source', 'same-image-resize-variant']);
const selectedUpgrades = new Map();
for (const candidate of candidates) {
  if (!safeConfidence.has(candidate.confidence)) continue;
  const previous = selectedUpgrades.get(candidate.cardId);
  const pixels = item => item.assetSize[0] * item.assetSize[1];
  if (!previous || pixels(candidate) > pixels(previous)) selectedUpgrades.set(candidate.cardId, candidate);
}
const manifest = structuredClone(oldManifest), catalog = [], aliases = [], upgrades = [], regrades = [], copies = [], omittedWithoutImages = [];
const matched = new Map();
const imageFields = (card, hash) => ({ sourceUrl: card.sourceUrl, imageUrl: card.imageUrl, image: card.image, assetSha256: hash });
for (const previous of baseline) {
  const card = structuredClone(previous);
  const set = source.sets.find(item => norm(item.title) === norm(card.series.split(' · ')[0]));
  const match = set ? legacyMatch(card, set) : null;
  if (match) {
    if (matched.has(match.sourceUrl)) throw new Error(`Two legacy IDs match ${match.sourceUrl}`);
    matched.set(match.sourceUrl, card.id);
    Object.assign(card, metadata(match, set));
    aliases.push({ sourceUrl: match.sourceUrl, cardId: card.id, reason: 'Existing set, number, subject and parallel identity' });
  } else if (set) Object.assign(card, { setName: set.title, setSlug: set.setSlug });
  const edition = editions.get(card.id);
  if (edition) {
    for (const key of ['subset', 'parallel', 'printRun', 'serial', 'checklistUrl']) {
      if (edition[key] !== null && edition[key] !== undefined) card[key] = edition[key];
    }
  }
  card.imageStatus = 'available';
  const upgrade = selectedUpgrades.get(card.id);
  if (upgrade) {
    const old = imageFields(card, manifest[card.id].assetSha256);
    card.sourceUrl = upgrade.sourceUrl;
    card.imageUrl = upgrade.imageUrl;
    manifest[card.id] = imageManifest(upgrade);
    upgrades.push({ cardId: card.id, old, new: imageFields(card, upgrade.assetSha256),
      reason: upgrade.basis, oldDimensions: upgrade.oldDimensions, newDimensions: upgrade.newDimensions });
    copies.push({ source: upgrade.localAssetPath, target: path.join(root, 'public', card.image) });
  }
  const classification = classifyCard(card);
  card.rarity = classification.rarity;
  card.rarityReason = classification.reason;
  if (card.rarity !== previous.rarity) regrades.push({ cardId: card.id, oldRarity: previous.rarity, newRarity: card.rarity, reason: classification.reason });
  catalog.push(card);
}
function imageManifest(record) {
  const keys = ['sourceSha256', 'assetSha256', 'assetSize', 'nativeSize', 'pillowVersion', 'maxSize', 'quality', 'crop'];
  return Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]]));
}
for (const set of source.sets) for (const original of set.cards) {
  if (matched.has(original.sourceUrl)) continue;
  const id = `gg-${sha(original.sourceUrl).slice(0, 20)}`;
  const record = exclusions.has(original.sourceUrl) ? undefined : records.get(original.sourceUrl);
  if (!record) {
    // Keep source checklist evidence in the import cache without publishing placeholders.
    omittedWithoutImages.push({ id, sourceUrl: original.sourceUrl, reason: exclusions.get(original.sourceUrl) || failures.get(original.sourceUrl)
      || (original.imageUrl ? 'Image download pending' : original.missingImageReason) });
    continue;
  }
  const meta = metadata(original, set);
  const suffix = [original.subset, meta.parallel].filter(value => value && !/^(?:base|uncategorized)$/i.test(value));
  const card = { id, name: [original.name, ...suffix].join(' · '), driver: original.driver,
    team: original.team || '', series: [set.title, ...suffix].join(' · '), number: original.number || '未标注',
    rarity: 'common', image: `/cards/topps/${id}.webp`,
    sourceUrl: original.sourceUrl, imageUrl: original.imageUrl,
    imageStatus: 'available', ...meta };
  if (record.assetSize[0] > record.assetSize[1]) card.orientation = 'landscape';
  manifest[id] = imageManifest(record);
  copies.push({ source: path.resolve(root, record.localAssetPath), target: path.join(root, 'public', card.image) });
  const classification = classifyCard(card);
  card.rarity = classification.rarity;
  card.rarityReason = classification.reason;
  catalog.push(card);
}
const output = path.join(cache, 'merged');
await fs.mkdir(output, { recursive: true });
const counts = Object.fromEntries(['common', 'uncommon', 'rare', 'epic', 'skin', 'legendary'].map(rarity => [rarity, {
  catalog: catalog.filter(card => card.rarity === rarity).length,
  drawable: catalog.filter(card => card.rarity === rarity && card.imageStatus === 'available').length,
}]));
const report = { policyId: POLICY_ID, sourceUrl: source.sourceUrl, sourceFetchedAt: source.fetchedAt,
  listedSets: source.stats.setsExpected, availableSets: source.stats.availableSets,
  unavailableSets: source.stats.unavailableSets, sourceCards: source.stats.cards,
  catalogCards: catalog.length, originalCards: baseline.length, mergedExisting: aliases.length,
  newCards: catalog.length - baseline.length, availableImages: catalog.filter(card => card.imageStatus === 'available').length,
  missingImages: catalog.filter(card => card.imageStatus === 'missing').length,
  omittedWithoutImages: omittedWithoutImages.length,
  upgradedOriginals: upgrades.length, regradedOriginals: regrades.length,
  pendingDownloads: incomplete.filter(card => !failures.has(card.sourceUrl)).length,
  failedDownloads: [...failures].map(([sourceUrl, reason]) => ({ sourceUrl, reason })),
  excludedImages: [...exclusions].map(([sourceUrl, reason]) => ({ sourceUrl, reason })),
  counts, aliases, unavailableNumbers: source.stats.countMismatches };
await write(path.join(output, 'cards.json'), catalog);
await write(path.join(output, 'manifest.json'), manifest);
await write(path.join(output, 'omitted-without-images.json'), omittedWithoutImages);
await write(path.join(output, 'upgrades.json'), { version: 1, upgrades });
await write(path.join(output, 'regrades.json'), { version: 1, changes: regrades });
await write(path.join(output, 'coverage.json'), report);
await write(path.join(output, 'baseline.json'), { cards: baseline, sha256: Object.fromEntries(baseline.map(card => [card.id, oldManifest[card.id].assetSha256])) });
if (apply) {
  // Validate every planned copy before mutating any live catalog or assets.
  for (const copy of copies) {
    const target = path.resolve(copy.target);
    if (path.dirname(target) !== path.join(root, 'public/cards/topps')) throw new Error(`Unsafe target ${target}`);
    const bytes = await fs.readFile(copy.source);
    const id = path.basename(target, '.webp');
    if (bytes.length >= 1_000_000 || sha(bytes) !== manifest[id].assetSha256) throw new Error(`Invalid staged asset ${id}`);
  }
  for (const copy of copies) await fs.copyFile(copy.source, copy.target);
  await write(path.join(root, 'src/data/topps-cards.json'), catalog);
  await write(path.join(root, 'scripts/topps-image-manifest.json'), manifest);
}
console.log(JSON.stringify({ applied: apply, ...report, aliases: undefined }, null, 2));
