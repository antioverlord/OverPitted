/** Evidence-based digital tier policy; these tier names are not manufacturer grades.
 * Batch classification: node scripts/gacha-realism.mjs --classify < cards.json
 * Reproduce defaults: node scripts/gacha-realism.mjs --rates
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIER_ORDER = ['common', 'uncommon', 'rare', 'epic', 'skin', 'legendary'];
export const POLICY_ID = 'chrome-hobby-2024-v1';
const normalize = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[®™]/g, '').replace(/[-_–—]+/g, ' ').replace(/\s+/g, ' ').trim();
const result = (rarity, rule, reason) => ({ rarity, rule, reason });
const chrome2024 = value => /(?:2024.*chrome|chrome.*2024)/.test(value) && !/sapphire|logofractor/.test(value);
const rareChromeInserts = new Map([
  ['inside trax', 432], ['futuro', 289], ['turn up the lights', 289], ['ultrasonic', 720], ['the grid', 1442],
]);
const compositeBase = new Set(['paddock pass','paddock pass chrome','topps chrome black','allen & ginter','allen and ginter','topps cosmic chrome','topps midnight','world on wheels','resurgence']);
const eccellenzaBase = new Set(['eccellenza','la passione','la squadra','supremo','trionfo','veterano']);
const mclarenBase = new Set(['mclaren formula 1 team',"2025 constructors' world champions","2025 drivers' world champion",'behind the scenes','behind the wheel','born to race','engineering excellence','vintage mclaren','indy heritage','mclaren shadow f1 sim racing team']);
const turboBase = new Set(['strategy','strategy card','strategy cards','epic moment','epic moments','f1 epic moment','f1 epic moments','f2 hero','f3 hero','f2 turning point','f2 speedster','f1 speedster','f1 winners','f1 race winner','f1 race winners','f1 sprint race winners','sprint winners','track profiles','circuit chronicles','number cruncher','psa','qualifying master','turning point','sprint superstar','sprint superstars','meme mayhem']);
const turbo2024Foil = new Set(['f1 team logo','f1 team logos','f1 team logo cards','f1 champion','f2 champion','f3 champion','topps awards','f1 topps awards','f1 race winners','stars of tomorrow','5th anniversary','f1 gladiator','f1 legends','unstoppable','100 club','circuit art']);
const turboTeam = /^(?:oracle red bull racing|scuderia ferrari(?: hp)?|mclaren(?: f1 team| mastercard)?|mercedes(?: amg(?: petronas)?)?|atlassian williams f1 team|williams racing|visa cash app racing bulls|aston martin(?: aramco)?|tgr haas f1 team|moneygram haas|audi revolut f1 team|bwt alpine(?: formula one)?|cadillac formula 1 team|kick sauber|vcarb)$/;

function serialLimit(card, detail) {
  const product = normalize([card.setName, card.series, card.sourceSlug].join(' '));
  const nowBase = /\btopps now\b/.test(product) && !card.parallel && !card.serial && !/\/\d+\b|\bnumbered (?:to|out of)\b/.test(detail);
  // Topps NOW also publishes the order total of made-to-order base cards.
  // That total is not an explicitly numbered parallel and cannot establish a pack rarity.
  if (nowBase) return null;
  const explicit = typeof card.printRun === 'number' ? card.printRun
    : /^\s*(?:\d+\s*)?\/(\d+)\s*$/.exec(String(card.printRun ?? ''))?.[1]
      ?? (/^\d+$/.test(String(card.printRun ?? '')) ? card.printRun : undefined);
  if (Number.isSafeInteger(Number(explicit)) && Number(explicit) > 0) return { count: Number(explicit), source: '来源标明的单款限量' };
  const serial = /(?:^|\s)(?:\d+)?\/(\d+)\b|\bnumbered (?:to|out of) (\d+)\b/.exec(detail);
  if (serial) return { count: Number(serial[1] || serial[2]), source: '卡片明确标注的限量编号' };
  // Color meanings vary by product and year. Only this verified edition has inferred limits.
  if (chrome2024(product)) {
    if (/\bf1 armour\b/.test(detail)) return { count: 50, source: '2024 Topps 官方产品说明' };
    const dual = /\b(?:purple\s*\/?\s*green|gold\s*\/?\s*purple|orange\s*\/?\s*red|red\s*\/?\s*green)\b/.test(detail);
    if (!dual) {
      const verified = [[/\bmini diamonds?\b/, 299], [/\b(?:fuchsia|fuschia) lava\b/, 225], [/\bpurple checker/, 199], [/\baqua sonar\b/, 150],
        [/\bgreen (?:refractor|raywave)\b/, 99], [/\bpink (?:refractor|raywave)\b/, 75],
        [/\bgold (?:refractor|checker|raywave)\b/, 50], [/\borange (?:refractor|checker|raywave)\b/, 25],
        [/\bblack refractor\b/, 10], [/\bred (?:refractor|checker|raywave)\b/, 5]];
      for (const [pattern, count] of verified) if (pattern.test(detail)) return { count, source: '2024 Topps 官方产品说明' };
    }
  }
  return null;
}

/** Input metadata is descriptive; never pass a driver's fame as a rarity signal.
 * printRun means a stated per-card edition limit, not a catalog size or sale count.
 * setName/series identify the edition; subset and parallel identify the card type.
 */
export function classifyCard(card = {}) {
  const product = normalize([card.setName, card.series, card.sourceSlug].join(' '));
  const seriesParts = String(card.series ?? '').split(/\s*[·|]\s*/).slice(1);
  const nameParts = String(card.name ?? '').split(/\s*·\s*/).slice(1);
  const subset = normalize(card.subset || seriesParts.join(' ') || nameParts.join(' '));
  const nowVariant = /(?:^|-)topps-now-(gold-foil|black|red|blue|purple|orange|green|gold)(?:-|$)/i.exec(String(card.sourceSlug ?? ''))?.[1];
  // Source rows sometimes omit parallel metadata while identifying the finish in their card URL.
  // Read only unambiguous finish tokens, never infer a numbered color from a whole URL.
  const sourceFinish = normalize(card.sourceSlug).match(/\b(?:superfractor|printing plates?|refractors?|raywaves?|checker flag|gold foil)\b/g)?.join(' ');
  const detail = normalize([subset, card.parallel, card.serial, nowVariant, sourceFinish, ...seriesParts, ...nameParts].join(' '));
  if (/\bsuperfractor\b|\bprinting plates?\b|\b1\s*(?:\/|of)\s*1\b|\bone of one\b/.test(detail)) {
    return result('legendary', 'one-of-one', '明确标注 1/1、SuperFractor 或印刷版卡。');
  }
  const limit = serialLimit(card, detail);
  if (limit?.count <= 5) return result('legendary', 'serial-up-to-5', `限量 /${limit.count}；依据：${limit.source}。`);
  const printed = /\bfacsimile\b|\bprinted (?:auto|signature)|\breproduction (?:auto|signature)|\bsignature style\b/.test(detail);
  const manufactured = /\bmanufactured (?:relic|patch)/.test(detail);
  const autograph = !printed && /\bautographs?\b|\bautographed\b|\bautos?\b|\bsignatures?\b/.test(detail);
  const memorabilia = !manufactured && (/\brelics?\b|\breliquia\b|\bpatch(?:es)?\b|\bmemorabilia\b|\brace worn\b|\btrack used\b/.test(detail)
    || (/2024.*finest/.test(product) && subset === 'finest formulas'));
  if (autograph || memorabilia) return result('skin', autograph ? 'autograph' : 'memorabilia', autograph ? '来源归类为签名卡；印刷签名不按亲笔签名分级。' : '来源归类为实物切片或纪念物卡；人造装饰切片另计。');
  if (limit?.count <= 50) return result('skin', 'serial-up-to-50', `限量 /${limit.count}；依据：${limit.source}。`);
  if (limit?.count <= 199) return result('epic', 'serial-up-to-199', `限量 /${limit.count}；依据：${limit.source}。`);
  if (/\bsuper short print\b|\bssp\b/.test(detail)) return result('legendary', 'explicit-ssp', '来源明确标注为超短印（SSP）。');
  if (/\bshort print\b|\bsp\b/.test(detail)) return result('epic', 'explicit-sp', '来源明确标注为短印（SP）。');
  if (chrome2024(product)) {
    for (const [insert, packs] of rareChromeInserts) if (subset === insert) {
      return result(packs >= 1000 ? 'legendary' : 'epic', '2024-hobby-insert', `2024 Chrome Hobby 官方出率：平均每 ${packs} 包一张此类插卡。`);
    }
  }
  if (/2025.*chrome/.test(product) && !/sapphire|logofractor/.test(product)
    && /^(?:base card )?image variations?$/.test(subset)) {
    return result('legendary', '2025-hobby-image-variation', '2025 Chrome Hobby 官方出率：平均每 2881 包一张变图版；未公布限量编号。');
  }
  if (limit || nowVariant || /\brefractors?\b|\braywaves?\b|\bx fractor\b|\blogofractor\b|\bfoil\b|\bholo(?:graphic)?\b|\bchecker flag\b|\bmini diamonds?\b|\baqua sonar\b|\blava\b/.test(detail)) {
    return result('uncommon', limit ? 'higher-print-run' : 'foil-parallel', limit ? `限量 /${limit.count}；依据：${limit.source}。` : '明确的闪面或平行版本；未据颜色推断更低的限量。');
  }
  if (/\bfinest\b/.test(product)) {
    if (subset === 'uncommon') return result('uncommon', 'finest-base-tier', 'Finest 原始清单标为 Uncommon 基础子组。');
    if (subset === 'rare') return result('rare', 'finest-base-tier', 'Finest 原始清单标为 Rare 基础子组。');
    if (subset === 'super rare') return result('epic', 'finest-base-tier', 'Finest 原始清单标为 Super Rare 基础子组。');
  }
  if (/2024.*turbo attax/.test(product) && turbo2024Foil.has(subset)) return result('uncommon','2024-turbo-foil','2024 Turbo Attax 清单中的镜面或彩虹闪面子组。');
  if (printed || manufactured) return result('rare', printed ? 'printed-signature-insert' : 'manufactured-relic-insert', printed ? '印刷签名主题卡，不视为亲笔签名。' : '人造装饰切片主题卡，不视为比赛实物。');
  const productBase = /\btopps now\b/.test(product)
    || (/\bcomposite\b/.test(product) && compositeBase.has(subset))
    || (/\beccellenza\b/.test(product) && eccellenzaBase.has(subset))
    || (/2025.*mclaren racing/.test(product) && mclarenBase.has(subset))
    || (/\bturbo attax\b/.test(product) && (turboBase.has(subset) || turboTeam.test(subset) || /^f1 live action(?: \d{4})?$/.test(subset)))
    || (/\b(?:chrome|sapphire)\b/.test(product) && subset === 'pole position');
  const base = !subset || /^(?:base(?: cards?)?(?:\s|$)|common$|uncategorized$|(?:f[123]\s+)?(?:drivers?|cars?|teams?|crew(?: team)?|legends?|award winners?|team logos?(?: cards?| boxes)?|team princip(?:al|le)s?|duo(?: cards?)?|team duos?|team cars?|on the move|closeups)$|grand prix (?:winners?|driver of the day)$)/.test(subset);
  if (productBase || base) return result('common', 'base', '基础卡或基础主题子组；没有据人物名气提高等级。');
  return result('rare', 'named-insert', '命名主题子组；暂无已核实的短印或低编号依据，按普通插卡分组。');
}

/** Aggregate expected card frequencies, not independent pack hit events.
 * Distinct card-type rows contribute 1/N expected cards per pack; divide by 8.
 */
export function calibrateRates(snapshot) {
  if (snapshot.cardsPerPack !== 8 || !Array.isArray(snapshot.rows) || !snapshot.rows.length) throw new Error('Invalid 2024 Hobby odds snapshot');
  const rates = Object.fromEntries(TIER_ORDER.map(tier => [tier, 0]));
  const seen = new Set();
  for (const row of snapshot.rows) {
    if (seen.has(row.label) || !Number.isSafeInteger(row.packsPerHit) || row.packsPerHit <= 0) throw new Error('Duplicate or invalid odds row');
    seen.add(row.label);
    const { rarity } = classifyCard({ setName: snapshot.setName, subset: row.label, printRun: row.printRun });
    if (rarity === 'common') throw new Error(`Non-base odds row was not classified: ${row.label}`);
    rates[rarity] += 100 / (snapshot.cardsPerPack * row.packsPerHit);
  }
  rates.common = 100 - Object.values(rates).reduce((sum, rate) => sum + rate, 0);
  if (rates.common < 0) throw new Error('Odds rows exceed pack capacity');
  // Largest remainders preserve 100.00% without systematically biasing common.
  const units = Object.fromEntries(TIER_ORDER.map(tier => [tier, Math.floor(rates[tier] * 100)]));
  let remainder = 10000 - Object.values(units).reduce((sum, rate) => sum + rate, 0);
  const order = [...TIER_ORDER].sort((a, b) => (rates[b] * 100 - units[b]) - (rates[a] * 100 - units[a]));
  for (const tier of order) if (remainder-- > 0) units[tier]++;
  return { policyId: POLICY_ID, exactPercent: rates, rates: Object.fromEntries(TIER_ORDER.map(tier => [tier, units[tier] / 100])) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--classify') {
    let input = ''; for await (const chunk of process.stdin) input += chunk;
    const cards = JSON.parse(input);
    if (!Array.isArray(cards)) throw new Error('Expected a JSON array of card metadata');
    process.stdout.write(JSON.stringify(cards.map(classifyCard)) + '\n');
  } else if (process.argv[2] === '--rates') {
    const snapshot = JSON.parse(await readFile(new URL('../docs/gacha-realism-2024-odds.json', import.meta.url), 'utf8'));
    process.stdout.write(JSON.stringify(calibrateRates(snapshot), null, 2) + '\n');
  } else throw new Error('Usage: gacha-realism.mjs --classify < cards.json | --rates');
}
