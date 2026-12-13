/** Snapshot the publicly rendered Grid Garage F1 checklists without inventing image variants.
 * Usage: node scripts/sync-gridgarage-checklists.mjs [--refresh] [--cache DIRECTORY]
 * HTML and parsed manifests are cached independently; no image files are downloaded here.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';

const ORIGIN = 'https://www.gridgarage.co';
const INDEX = `${ORIGIN}/zh/checklists`;
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const classHas = (value, name) => typeof value === 'string' && value.split(/\s+/).includes(name);

/** Next streams some card children separately from their <a>; resolve RSC references instead
 * of relying on the incomplete pre-hydration DOM. Only JSON is parsed; page scripts never run. */
export function flightRecords(html) {
  const $ = load(html);
  let stream = '';
  $('script').each((_i, element) => {
    const source = $(element).text();
    if (!source.startsWith('self.__next_f.push(')) return;
    try { const row = JSON.parse(source.slice(19, -1)); if (row[0] === 1) stream += row[1]; } catch {}
  });
  const records = new Map();
  for (const line of stream.split('\n')) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    try { records.set(line.slice(0, separator), JSON.parse(line.slice(separator + 1))); } catch {}
  }
  return records;
}

export function parseChecklist(html, sourceUrl) {
  const $ = load(html);
  const records = flightRecords(html);
  const deref = (value, trail = new Set()) => {
    if (typeof value !== 'string' || !/^\$L?[a-f0-9]+$/.test(value)) return value;
    const key = value.replace(/^\$L?/, '');
    if (!records.has(key) || trail.has(key)) return value;
    return deref(records.get(key), new Set([...trail, key]));
  };
  const textContent = (input, depth = 0) => {
    if (depth > 60) return '';
    const value = deref(input);
    if (typeof value === 'string') return /^\$[a-zA-Z0-9]+$/.test(value) ? '' : value;
    if (!value || typeof value !== 'object') return '';
    if (Array.isArray(value)) {
      if (value[0] === '$') return textContent(value[3]?.children, depth + 1);
      return value.map(child => textContent(child, depth + 1)).join('');
    }
    return textContent(value.children, depth + 1);
  };
  const findNodes = (input, predicate, depth = 0, output = []) => {
    if (depth > 60) return output;
    const value = deref(input);
    if (!value || typeof value !== 'object') return output;
    if (Array.isArray(value)) {
      if (value[0] === '$' && predicate(value)) output.push(value);
      const children = value[0] === '$' ? value[3]?.children : value;
      if (Array.isArray(children) && children[0] !== '$') children.forEach(child => findNodes(child, predicate, depth + 1, output));
      else if (children !== undefined) findNodes(children, predicate, depth + 1, output);
    } else for (const child of Object.values(value)) findNodes(child, predicate, depth + 1, output);
    return output;
  };
  const title = clean($('h1').first().text()).replace(/ Checklist(?: Guide)?$/, '');
  const facts = Object.fromEntries($('dl dt').toArray().map(dt => [clean($(dt).text()), clean($(dt).siblings('dd').text())]));
  const setSlug = basename(new URL(sourceUrl).pathname);
  const year = Number(facts.Year || /^(\d{4})/.exec(title)?.[1]) || null;
  const product = facts.Product || title.replace(/^\d{4}\s+/, '');
  const cards = new Map();
  const parallels = new Map();
  const allLinks = new Set();
  let anonymous = 0;
  const visit = (input, context = {}, depth = 0) => {
    if (depth > 60) return;
    const value = deref(input);
    if (!value || typeof value !== 'object') return;
    if (!Array.isArray(value)) { Object.values(value).forEach(child => visit(child, context, depth + 1)); return; }
    if (value[0] !== '$') { value.forEach(child => visit(child, context, depth + 1)); return; }
    const tag = value[1], props = value[3] || {};
    if (typeof props.href === 'string') allLinks.add(props.href);
    let next = context;
    if (tag === 'section' && props.id?.startsWith('subset-')) {
      const heading = findNodes(props.children, node => node[1] === 'h2')[0];
      next = { ...context, subset: clean(textContent(heading)), subsetId: props.id };
    }
    if (classHas(props.className, 'partile')) {
      const name = clean(textContent(findNodes(value, node => classHas(node[3]?.className, 'pn'))[0]));
      const serial = clean(textContent(findNodes(value, node => classHas(node[3]?.className, 'run'))[0]));
      if (name) parallels.set(`${name}|${serial}`, { name, serial: serial || null, printRun: /^\/(\d+)$/.test(serial) ? Number(serial.slice(1)) : null });
    }
    if (classHas(props.className, 'clrow')) {
      const name = clean(textContent(findNodes(value, node => classHas(node[3]?.className, 'clrow__name'))[0]));
      const subline = clean(textContent(findNodes(value, node => classHas(node[3]?.className, 'clrow__sub'))[0]));
      const tagText = clean(textContent(findNodes(value, node => classHas(node[3]?.className, 'clrow__tag'))[0]));
      const image = findNodes(value, node => typeof node[3]?.src === 'string')[0]?.[3]?.src || null;
      const href = props.href || null;
      const number = /^#([^·]+?)(?:\s*·|$)/.exec(subline)?.[1]?.trim() || null;
      const team = subline.includes('·') ? clean(subline.split('·').slice(1).join('·')) : null;
      const serial = /(?:^|\s)(?:\d+)?\/(\d+)\b/.exec(tagText)?.[0]?.trim() || null;
      const key = href || `${next.subset || ''}|${number || ''}|${name || ++anonymous}`;
      const rookie = findNodes(value, node => classHas(node[3]?.className, 'clrow__rc')).length > 0;
      const driver = rookie ? name.replace(/RC$/, '').trim() : name;
      const row = { slug: href ? basename(href) : null, name: driver, driver, number, team, subset: next.subset || null, subsetId: next.subsetId || null, parallel: null, printRun: serial ? Number(serial.split('/').at(-1)) : null, serial, tags: tagText || null, rookie, imageUrl: image, sourceUrl: href ? new URL(href, ORIGIN).href : sourceUrl, setSlug, year, product, missingImageReason: image ? null : 'No card-front image is published in this checklist row.' };
      const previous = cards.get(key);
      if (!previous || (!previous.subset && row.subset) || (!previous.imageUrl && row.imageUrl)) cards.set(key, row);
    }
    visit(props.children, next, depth + 1);
  };
  for (const value of records.values()) visit(value);
  // The rendered swatches provide exact source print-run text even when a section is not in RSC.
  $('.partile').each((_i, tile) => {
    const name=clean($(tile).find('.pn').text()), serial=clean($(tile).find('.run').text());
    if(name)parallels.set(`${name}|${serial}`, {name,serial:serial||null,printRun:/^\/(\d+)$/.test(serial)?Number(serial.slice(1)):null});
  });
  const list = [...cards.values()];
  const declaredCards = Number((facts['Base cards'] || '').replaceAll(',', '')) || null;
  const notice = clean($('main').text()).match(/Cards ([\s\S]*?) have not been announced by Topps yet\./)?.[0] || null;
  const unannouncedNumbers = notice ? [...notice.matchAll(/#([\w-]+)/g)].map(match => match[1]) : [];
  return { title, year, setSlug, product, sourceUrl, sourceStatus: 'available', facts, declaredCards, declaredParallels: Number(facts.Parallels) || 0, unannouncedNumbers, sourceNotice: notice, cards: list, parallels: [...parallels.values()], parallelLinks: [...allLinks].filter(href => /parallel/i.test(href) && !href.startsWith('/cards/')), coverage: { cards: list.length, withImages: list.filter(card => card.imageUrl).length, missingImages: list.filter(card => !card.imageUrl).length, missingNames: list.filter(card => !card.name).length, missingSubsets: list.filter(card => !card.subset).length, countMatches: declaredCards === null || declaredCards === list.length, countExplainedByUnannounced: declaredCards === list.length + unannouncedNumbers.length } };
}

async function download(url) {
  let last;
  for (let attempt=0;attempt<3;attempt++) {
    try { const response=await fetch(url,{headers:{'User-Agent':'OverPitted-ChecklistImporter/1.0'},signal:AbortSignal.timeout(60000)});if(!response.ok)throw new Error(`HTTP ${response.status}`);return await response.text(); }
    catch(error){last=error;if(attempt<2)await new Promise(done=>setTimeout(done,750*(attempt+1)));}
  }
  throw new Error(`${url}: ${last}`);
}
async function cachePage(path, url, refresh) {
  if(!refresh){try{return await readFile(path,'utf8')}catch(error){if(error.code!=='ENOENT')throw error;}}
  const html=await download(url);await writeFile(path,html);return html;
}
export async function syncChecklists({cache='.cache/gridgarage-import',refresh=false}={}) {
  const directory=resolve(cache);await mkdir(resolve(directory,'pages'),{recursive:true});await mkdir(resolve(directory,'sets'),{recursive:true});
  const html=await cachePage(resolve(directory,'index.html'),INDEX,refresh),$=load(html);
  let items=[];
  $('script[type="application/ld+json"]').each((_i,e)=>{try{const data=JSON.parse($(e).text());if(data['@type']==='ItemList'&&data.name==='F1 Card Checklists')items=data.itemListElement;}catch{}});
  if(!items.length)throw new Error('Public checklist index has no F1 Card Checklists ItemList');
  const results=new Array(items.length),errors=[];
  let cursor=0;
  await Promise.all(Array.from({length:4},async()=>{while(cursor<items.length){const i=cursor++,item=items[i],url=item.url,slug=basename(new URL(url).pathname);try{const page=await cachePage(resolve(directory,'pages',slug+'.html'),url,refresh);let set=parseChecklist(page,url);if(!set.title||!set.cards.length){if(page.includes('Checklist not found')&&page.includes('NEXT_HTTP_ERROR_FALLBACK;404'))set={...set,title:item.name.replace(/ Checklist$/, ''),sourceStatus:'not-found',sourceNotice:'Listed in the index, but the checklist page returns a Next.js 404: Checklist not found.'};else throw new Error('Checklist title/cards missing');}results[i]=set;await writeFile(resolve(directory,'sets',slug+'.json'),JSON.stringify(set,null,2)+'\n');console.log(`[${i+1}/${items.length}] ${slug}: ${set.coverage.cards} cards, ${set.coverage.withImages} images, ${set.parallels.length} parallel definitions${set.sourceStatus==='not-found'?' (source 404)':''}`);}catch(error){errors.push({slug,url,error:String(error)});console.error(`[${i+1}/${items.length}] FAILED ${slug}: ${error}`);}}}));
  const sets=results.filter(Boolean),cards=sets.flatMap(set=>set.cards),missing=cards.filter(card=>!card.imageUrl);
  const stats={setsExpected:items.length,sets:sets.length,availableSets:sets.filter(set=>set.sourceStatus==='available').length,unavailableSets:sets.filter(set=>set.sourceStatus==='not-found').map(set=>({setSlug:set.setSlug,sourceUrl:set.sourceUrl,reason:set.sourceNotice})),cards:cards.length,uniqueCardUrls:new Set(cards.map(card=>card.sourceUrl)).size,withImages:cards.length-missing.length,missingImages:missing.length,uniqueImageUrls:new Set(cards.map(card=>card.imageUrl).filter(Boolean)).size,missingNames:cards.filter(card=>!card.name).length,missingSubsets:cards.filter(card=>!card.subset).length,countMismatches:sets.filter(set=>!set.coverage.countMatches).map(set=>({setSlug:set.setSlug,expected:set.declaredCards,actual:set.cards.length,unannouncedNumbers:set.unannouncedNumbers,explained:set.coverage.countExplainedByUnannounced})),parallelDefinitions:sets.reduce((n,set)=>n+set.parallels.length,0),parallelLinks:[...new Set(sets.flatMap(set=>set.parallelLinks))]};
  const manifest={sourceUrl:INDEX,fetchedAt:new Date().toISOString(),stats,sets,errors,notes:['Rows are exactly the cards rendered on each public checklist; set-level parallel swatches are recorded separately and are not multiplied into invented cards or images.','Some card image URLs are scan sources at their original resolution; availability does not guarantee image quality.','No images are downloaded by this metadata-only command.']};
  await writeFile(resolve(directory,'checklists.json'),JSON.stringify(manifest,null,2)+'\n');
  await writeFile(resolve(directory,'coverage.json'),JSON.stringify({fetchedAt:manifest.fetchedAt,stats,sets:sets.map(set=>({setSlug:set.setSlug,title:set.title,...set.coverage,parallelDefinitions:set.parallels.length})),errors},null,2)+'\n');
  await writeFile(resolve(directory,'missing-images.json'),JSON.stringify(missing,null,2)+'\n');
  console.log(JSON.stringify(stats,null,2));if(errors.length)process.exitCode=1;return manifest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const index=process.argv.indexOf('--cache');await syncChecklists({cache:index>=0?process.argv[index+1]:undefined,refresh:process.argv.includes('--refresh')});
}
