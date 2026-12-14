import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as serverRules from '../server/lib/gacha-rules.mjs';

const cards = ['common', 'rare', 'epic', 'legendary', 'uncommon', 'skin'].map((rarity, index) => ({
  id: `card-${index}`, name: `Card ${index}`, driver: 'Test driver', team: 'Test team', series: 'Test series',
  number: String(index), rarity, image: `/cards/${index}.webp`, sourceUrl: 'https://example.com', imageUrl: 'https://example.com/image.webp',
}));
const bundle = async options => {
  const result = await build({ bundle: true, write: false, format: 'esm', platform: 'node', ...options });
  return result.outputFiles[0].text;
};
const pureCode = await bundle({ entryPoints: ['src/data/gacha.ts'] });
const rules = await import(`data:text/javascript;base64,${Buffer.from(pureCode).toString('base64')}`);
const { GACHA_KEY, HISTORY_LIMIT, RECYCLE_COINS, effectiveRates, emptyGacha, parseGacha, pickCard, prepareDraw, spendable } = rules;
const wallet = (local = 500, online = 0, account = null) => ({ local, online, account });
function legacySave() {
  const collection = Object.fromEntries(cards.slice(0, 4).map((card, index) => [card.id, { count: 2, firstAt: index + 1, lastAt: index + 5 }]));
  const history = Array.from({ length: 8 }, (_, index) => ({
    id: `old-${index}`, at: index + 1, count: 1, cost: 50,
    cards: [{ key: `old-${index}:0`, cardId: cards[index % 4].id, isNew: index < 4 }],
  })).reverse();
  return { version: 1, revision: 8, collection, totalDraws: 8, history, favorites: ['card-0'], localSpent: 100, onlineSpent: { 'server:user-a': 300 } };
}

// The rule/store fixtures deliberately stay small, but must never conceal a missing real card pool.
test('the shipped catalog has complete metadata, all rarity groups and distinct local image files', async t => {
  const catalog = JSON.parse(await readFile(new URL('../src/data/topps-cards.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(catalog) && catalog.length > 0, 'the real card catalog must not be empty');
  const imageRoot = await realpath(fileURLToPath(new URL('../public/cards/topps/', import.meta.url)));
  const ids = new Set();
  const rarities = new Set(rules.RARITIES.map(item => item.id));
  const foundRarities = new Set();
  const imageHashes = new Map();
  for (const card of catalog) {
    assert.ok(card && typeof card === 'object', 'each catalog entry must be a card object');
    assert.match(card.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/i, 'card IDs must be stable, safe identifiers');
    assert.equal(ids.has(card.id), false, `duplicate card ID: ${card.id}`);
    ids.add(card.id);
    for (const field of ['name', 'driver', 'series', 'number']) {
      assert.ok(typeof card[field] === 'string' && card[field].trim().length > 0, `${card.id}: missing ${field}`);
    }
    assert.equal(typeof card.team, 'string', `${card.id}: team may be empty when the source provides none`);
    assert.ok(rarities.has(card.rarity), `${card.id}: unknown rarity ${card.rarity}`);
    assert.equal(card.imageStatus, 'available', `${card.id}: the shipped catalog includes only verified card images`);
    for (const field of card.imageStatus === 'missing' ? ['sourceUrl'] : ['sourceUrl', 'imageUrl']) {
      assert.equal(typeof card[field], 'string', `${card.id}: missing ${field}`);
      const url = new URL(card[field]);
      assert.equal(url.protocol, 'https:', `${card.id}: ${field} must point to an HTTPS source`);
      assert.ok(url.hostname.includes('.') && !url.username && !url.password, `${card.id}: invalid ${field}`);
    }
    if (card.imageStatus === 'missing') {
      assert.equal(card.image, '', `${card.id}: missing cards must not use a substitute image`);
      assert.equal(card.imageUrl, '', `${card.id}: missing cards must not invent an image URL`);
      continue;
    }
    foundRarities.add(card.rarity);
    assert.match(card.image, /^\/cards\/topps\/[a-z0-9-]+\.(webp|png|jpe?g)$/i, `${card.id}: image must be a safe bundled card path`);
    const localImage = await realpath(resolve(imageRoot, card.image.slice('/cards/topps/'.length)));
    const insideRoot = relative(imageRoot, localImage);
    assert.ok(insideRoot && !insideRoot.startsWith('..') && !insideRoot.includes(':'), `${card.id}: image resolves outside the card directory`);
    const bytes = await readFile(localImage);
    assert.ok(bytes.length > 128, `${card.id}: empty or truncated card image`);
    assert.ok(bytes.length < 1_000_000, `${card.id}: card image must be smaller than 1 MB`);
    if (/\.webp$/i.test(card.image)) {
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', `${card.id}: invalid WebP signature`);
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', `${card.id}: invalid WebP format`);
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, `${card.id}: incomplete WebP file`);
    } else if (/\.png$/i.test(card.image)) {
      assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `${card.id}: invalid PNG signature`);
      assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', `${card.id}: missing PNG image header`);
    } else {
      assert.ok(bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])), `${card.id}: invalid JPEG signature`);
      assert.ok(bytes.subarray(-2).equals(Buffer.from([255, 217])), `${card.id}: incomplete JPEG file`);
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.equal(imageHashes.has(hash), false, `${card.id}: image duplicates ${imageHashes.get(hash)}`);
    imageHashes.set(hash, card.id);
  }
  assert.deepEqual(foundRarities, rarities, 'every draw probability group must have real cards');
  t.diagnostic(`${catalog.length} cards, ${imageHashes.size} distinct bundled images, ${foundRarities.size} rarity groups`);
});


// Exercise the actual reactive store, stubbing only prediction/network dependencies and the card catalog.
const storeCode = await bundle({
  stdin: { contents: 'export * from "./src/stores/gacha.ts"; export { predict } from "./src/stores/predict"; export { online } from "./src/stores/multiplayer";', resolveDir: process.cwd() },
  plugins: [{ name: 'gacha-test-dependencies', setup(plugin) {
    plugin.onResolve({ filter: /(?:^|\/)stores\/(predict|multiplayer)$|^\.\/(predict|multiplayer)$/ }, args => ({ path: /predict$/.test(args.path) ? 'predict' : 'multiplayer', namespace: 'mock-store' }));
    plugin.onLoad({ filter: /.*/, namespace: 'mock-store' }, args => ({ resolveDir: process.cwd(), contents: args.path === 'predict'
      ? 'import {reactive} from "vue"; export const predict = reactive({coins:500});'
      : 'import {reactive} from "vue"; export const online = reactive({user:null,state:null,server:"",token:"",connected:false}); export const currentOnlineSession = () => JSON.stringify([online.server,online.token]); export const hasCurrentOnlineState = () => false; export const applyEconomy = () => false; export const api = async () => { throw new Error("online disabled"); }; export const refreshOnline = async () => {}; export const initializeOnline = async () => {};' }));
    plugin.onResolve({ filter: /^\.\/card-catalog$/ }, () => ({path:'catalog-store',namespace:'mock-catalog-store'}));
    plugin.onLoad({filter:/.*/, namespace:'mock-catalog-store'}, () => ({contents: `export const CARDS = ${JSON.stringify(cards)}; export const activeCards = () => CARDS; export const hasCardImage = card => !!card && card.imageStatus !== 'missing' && typeof card.image === 'string' && !!card.image.trim(); export const refreshCardCatalog = async () => {};` }));
    plugin.onResolve({ filter: /topps-cards\.json$/ }, () => ({ path: 'catalog', namespace: 'mock-catalog' }));
    plugin.onLoad({ filter: /.*/, namespace: 'mock-catalog' }, () => ({ contents: JSON.stringify(cards), loader: 'json' }));
  } }],
});
let storeIndex = 0;
function environment(t, values = new Map([['overpitted.pitcoins.v1', '{"coins":500}']])) {
  t.mock.method(Math, 'random', () => 0.9);
  const globals = ['localStorage', 'location', 'window', 'navigator'];
  const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const events = new EventTarget();
  const queues = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const properties = {
    localStorage: storage, location: { origin: 'https://overpitted.test' }, window: events,
    navigator: { locks: { request: (key, operation) => {
      const pending = (queues.get(key) ?? Promise.resolve()).then(operation);
      queues.set(key, pending.catch(() => {}));
      return pending;
    } } },
  };
  for (const [key, value] of Object.entries(properties)) Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => { for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { values, storage, events, store: () => import(`data:text/javascript;base64,${Buffer.from(storeCode).toString('base64')}#${storeIndex++}`) };
}

test('a box indexes the pool once and preserves independent tier and face rolls', () => {
  let reads = 0, calls = 0;
  const pool = [...cards, { ...cards[0], id: 'last-common' }].map(card => ({
    ...card, get imageStatus() { reads++; return 'available'; },
  }));
  const { batch } = prepareDraw(emptyGacha(), 100, pool, wallet(3000), () => [0.9, 0, 0.9, 0.99][calls++ % 4]);
  assert.equal(reads, pool.length);
  assert.equal(calls, 200);
  assert.deepEqual(batch.cards.map(card => card.cardId), Array.from({ length: 100 }, (_, i) => i % 2 ? 'last-common' : 'card-0'));
});

test('calibrated six-tier boundaries use the current pack price without pity', () => {
  for (const [roll, rarity] of [[0,'legendary'],[0.000999,'legendary'],[0.001,'skin'],[0.014399,'skin'],[0.0144,'epic'],
    [0.037099,'epic'],[0.0371,'rare'],[0.151599,'rare'],[0.1516,'uncommon'],[0.248299,'uncommon'],[0.2483,'common'],[0.999999,'common']]) {
    const values=[roll,0]; assert.equal(pickCard(cards,()=>values.shift()).rarity,rarity);
  }
  assert.equal(rules.SINGLE_COST,30); assert.equal(rules.TEN_COST,300);
  assert.equal(Object.hasOwn(rules.defaultGachaConfig(),'pity'),false);
  assert.deepEqual(rules.RARITIES.map(r=>r.id),['common','uncommon','rare','epic','skin','legendary']);
  assert.equal(pickCard(cards,()=>0.9,{}, {...rules.defaultGachaConfig(),pity:{legendary:1,skin:1}}).rarity,'common');
  assert.equal(rules.RARITIES.find(r=>r.id==='uncommon').color,'#a8b4c2');
  assert.equal(rules.RARITIES.reduce((sum,r)=>sum+Math.round(r.weight*100),0),10000);
  for(const bad of [-0.1,1,NaN,Infinity]) {
    assert.throws(()=>pickCard(cards,()=>bad),/随机/);
    const values=[0.9,bad]; assert.throws(()=>pickCard(cards,()=>values.shift()),/随机/);
  }
  assert.throws(()=>pickCard(cards.slice(1)),/卡池/);
});

test('historical cost and refund evidence remains distinct from the current calibrated odds', async () => {
  const source=JSON.parse(await readFile(new URL('../docs/asoultappo-resonance.json',import.meta.url),'utf8'));
  assert.equal(source.resonance.cost,160);
  assert.deepEqual(source.resonance.pity,{legendary:400,skin:200});
  assert.deepEqual(source.resonance.rates,{legendary:0.1,skin:0.2,epic:4.5,rare:3,uncommon:6,common:86.2});
  assert.notDeepEqual(rules.baseRates(),source.userOverride.rates);
  assert.deepEqual(source.userOverride.refunds,{common:20,uncommon:180,rare:360,epic:360,skin:360,legendary:360});
  assert.equal(source.userOverride.id,'fixed-v1');
  assert.match(source.userOverride.refundSource.highTierAdaptation,/not an official/);
  for(const [tier,sourceKey] of [['common','normal'],['uncommon','holo'],['rare','small'],['epic','dance']]) {
    assert.equal(source.userOverride.refunds[tier],source.resonance.duplicateRefund[sourceKey]);
  }
});

test('empty, partial and complete collections have identical fixed tier probabilities', () => {
  const owned=Object.fromEntries(cards.map(c=>[c.id,{count:1,firstAt:0,lastAt:0}]));
  const expected={common:75.17,uncommon:9.67,rare:11.45,epic:2.27,skin:1.34,legendary:0.1};
  for(const collection of [{},{'card-0':owned['card-0']},owned]) {
    assert.deepEqual(effectiveRates(cards,collection),expected);
    const counts=Object.fromEntries(rules.RARITIES.map(r=>[r.id,0]));
    for(let i=0;i<10000;i++) {
      const values=[(i+0.5)/10000,0];
      counts[pickCard(cards,()=>values.shift(),collection).rarity]++;
    }
    assert.deepEqual(counts,Object.fromEntries(Object.entries(expected).map(([tier,weight])=>[tier,Math.round(weight*100)])));
  }
  const copy=rules.baseRates(); copy.common=0; assert.equal(rules.baseRates().common,75.17);
});

test('selection is uniform across all owned and unowned faces within every tier', () => {
  for (const [roll, rarity] of [[0.9,'common'],[0.2,'uncommon'],[0.1,'rare'],[0.02,'epic'],[0.002,'skin'],[0,'legendary']]) {
    const original=cards.find(c=>c.rarity===rarity);
    const pool=[...cards,...[1,2,3].map(i=>({...original,id:rarity+'-'+i}))];
    const ids=[original.id,...[1,2,3].map(i=>rarity+'-'+i)];
    const owned=Object.fromEntries(ids.slice(0,2).map(id=>[id,{count:1,firstAt:0,lastAt:0}]));
    for(const [itemRoll,index] of [[0,0],[0.249999,0],[0.25,1],[0.499999,1],[0.5,2],[0.749999,2],[0.75,3],[0.999999,3]]) {
      for(const collection of [{},owned,Object.fromEntries(ids.map(id=>[id,{count:1,firstAt:0,lastAt:0}]))]) {
        const values=[roll,itemRoll]; assert.equal(pickCard(pool,()=>values.shift(),collection).id,ids[index]);
      }
    }
  }
});

test('missing-image checklist records cannot be drawn, even with legacy pity configuration', () => {
  const missing = cards.map(card => ({...card, id: `missing-${card.id}`, imageStatus: 'missing', image: '', imageUrl: ''}));
  const pool = [...missing, ...cards];
  for (const roll of [0, .002, .02, .1, .2, .9]) {
    for (const face of [0, .5, .99999]) {
      const random = [roll, face];
      assert.equal(pickCard(pool,()=>random.shift()).imageStatus, undefined);
    }
  }
  const config = {...rules.defaultGachaConfig(), pity: {legendary:1,skin:1}};
  assert.equal(pickCard(pool,()=>0,{},config).id,'card-3');
  assert.throws(()=>pickCard(missing),/卡池/);
  assert.throws(()=>pickCard([...cards.filter(card=>card.rarity!=='legendary'), ...missing],()=>0),/卡池/);
});

test('new receipts preserve their actual default configuration after future defaults change', () => {
  const {batch} = prepareDraw(emptyGacha(),1,cards,wallet(),()=>.9);
  assert.deepEqual(batch.gachaConfig, rules.defaultGachaConfig());
});

test('legacy counters and configured guarantees cannot override probabilities or resume counting', () => {
  const configured = {...rules.defaultGachaConfig(), pity: {legendary:400,skin:200}};
  const previous=emptyGacha();
  previous.collection=Object.fromEntries(cards.map(card=>[card.id,{count:1,firstAt:0,lastAt:0}]));
  previous.totalDraws=399; previous.recycledCount=393; previous.recycledCoins=7860; previous.localSpent=63840;
  previous.pity={legendary:399,skin:199};
  const current=parseGacha(JSON.stringify(previous));
  assert.equal(Object.hasOwn(current,'pity'),false);
  for(const field of ['collection','history','localSpent','onlineSpent','recycledCoins','totalDraws']) assert.deepEqual(current[field],previous[field]);
  const first=prepareDraw(previous,1,cards,wallet(100000),()=>0.9,400,'legacy-guarantee',configured);
  assert.equal(first.batch.cards[0].cardId,'card-0'); assert.equal(first.batch.cards[0].recycledCoins,20);
  assert.equal(Object.hasOwn(first.next,'pity'),false);
  assert.equal(Object.hasOwn(first.batch.gachaConfig,'pity'),false);
  const restored=parseGacha(JSON.stringify(first.next));
  const second=prepareDraw(restored,1,cards,wallet(100000),()=>0.9,401,'after-reload',configured);
  assert.equal(second.batch.cards[0].cardId,'card-0'); assert.equal(second.batch.cards[0].recycledCoins,20);
  assert.equal(Object.hasOwn(second.next,'pity'),false);
});

test('one ten-card pack costs 300; duplicate refunds commit together after upfront affordability', () => {
  const current=emptyGacha();
  const {next,batch}=prepareDraw(current,10,cards,wallet(300),()=>0.9,100,'ten');
  assert.equal(next.localSpent,300); assert.equal(batch.cost,300); assert.equal(next.totalDraws,10);
  assert.equal(next.collection['card-0'].count,1); assert.equal(next.recycledCount,9);
  assert.equal(next.recycledCoins,180); assert.equal(batch.recycledCoins,180);
  assert.equal(batch.economy,'fixed-v2'); assert.equal(batch.cards.filter(c=>c.isNew).length,1);
  assert.equal(new Set(batch.cards.map(c=>c.key)).size,10);
  assert.equal(spendable(next,wallet(300)),180); assert.equal(Object.hasOwn(next,'pity'),false);
  assert.deepEqual(parseGacha(JSON.stringify(next)),next); assert.deepEqual(current,emptyGacha());
  assert.throws(()=>prepareDraw(current,10,cards,wallet(299),()=>0.9),/不足/);
  assert.throws(()=>prepareDraw(current,2,cards,wallet(2000)),/购买/);
});

test('all six tier duplicates recycle once and preserve their tier instead of redirecting', () => {
  assert.deepEqual(RECYCLE_COINS,{common:20,uncommon:180,rare:360,epic:720,skin:1440,legendary:3000});
  for(const [roll,id,amount] of [[0.9,'card-0',20],[0.02,'card-2',720],[0.1,'card-1',360],[0.2,'card-4',180],[0,'card-3',3000],[0.002,'card-5',1440]]) {
    const first=prepareDraw(emptyGacha(),1,cards,wallet(2000),()=>roll,1,'first');
    assert.equal(first.batch.cards[0].cardId,id); assert.equal(first.batch.cards[0].recycledCoins,0);
    const second=prepareDraw(first.next,1,cards,wallet(2000),()=>roll,3,'repeat');
    assert.equal(second.batch.cards[0].cardId,id); assert.equal(second.batch.cards[0].isNew,false);
    assert.equal(second.batch.cards[0].recycledCoins,amount); assert.equal(second.batch.recycledCoins,amount);
    assert.equal(second.next.recycledCoins,amount); assert.equal(second.next.collection[id].count,1);
    assert.equal(second.next.recycledCount,1); assert.equal(second.next.localSpent,60);
    assert.equal(spendable(second.next,wallet(2000)),1940+amount);
    assert.deepEqual(parseGacha(JSON.stringify(second.next)),second.next);
  }
});

test('old 360 receipts coexist with new high-tier refunds on both client and server', () => {
  for (const engine of [rules, serverRules]) {
    for (const [roll, amount] of [[0.02, 720], [0.002, 1440], [0, 3000]]) {
      const first = engine.prepareDraw(emptyGacha(), 1, cards, wallet(), () => roll, 1, 'first').next;
      const old = engine.prepareDraw(first, 1, cards, wallet(), () => roll, 2, 'old').next;
      old.recycledCoins = old.history[0].recycledCoins = old.history[0].cards[0].recycledCoins = 360;
      const restored = engine.parseGacha(JSON.stringify(old), cards);
      assert.deepEqual(restored, old);
      const updated = engine.prepareDraw(restored, 1, cards, wallet(), () => roll, 3, 'new').next;
      assert.deepEqual(updated.history.map(batch => batch.recycledCoins), [amount, 360, 0]);
      assert.equal(updated.recycledCoins, amount + 360);
      assert.equal(updated.recycledCount, 2);
      assert.deepEqual(parseGacha(JSON.stringify(updated)), updated);
      assert.deepEqual(serverRules.parseGacha(JSON.stringify(updated)), updated);
    }
  }
});

test('one box commits 100 cards at 3000 with results matching ten successive packs', () => {
  assert.equal(rules.PACK_SIZE, 10); assert.equal(rules.BOX_PACKS, 10);
  assert.equal(rules.PACK_COST, 300); assert.equal(rules.BOX_COST, 3000);
  const current = emptyGacha();
  const config = { ...rules.defaultGachaConfig(), pity: { legendary: 17, skin: 11 } };
  const whole = prepareDraw(current, 100, cards, wallet(3000), () => 0.9, 100, 'whole-box', config);
  assert.equal(whole.batch.cards.length, 100); assert.equal(new Set(whole.batch.cards.map(c => c.key)).size, 100);
  assert.equal(whole.batch.cost, 3000); assert.equal(whole.next.localSpent, 3000);
  assert.equal(whole.next.totalDraws, 100); assert.equal(whole.next.revision, 1); assert.equal(whole.next.history.length, 1);
  let sequential = current;
  const packCards = [];
  for (let n = 0; n < 10; n++) {
    const nextPack = prepareDraw(sequential, 10, cards, wallet(3000), () => 0.9, 100, `pack-${n}`, config);
    packCards.push(...nextPack.batch.cards); sequential = nextPack.next;
  }
  const withoutKey = ({ key, ...card }) => card;
  assert.deepEqual(whole.batch.cards.map(withoutKey), packCards.map(withoutKey));
  for (const field of ['collection', 'localSpent', 'recycledCount', 'recycledCoins', 'totalDraws']) assert.deepEqual(whole.next[field], sequential[field]);
  assert.deepEqual(parseGacha(JSON.stringify(whole.next)), whole.next);
  assert.deepEqual(current, emptyGacha());
  assert.throws(() => prepareDraw(current, 100, cards, wallet(2999), () => 0.9), /不足/);
  for (const mutate of [
    saved => { saved.history[0].cost = 300; },
    saved => { saved.history[0].cards.pop(); },
    saved => { saved.history[0].cards[99].key = saved.history[0].cards[0].key; },
    saved => { delete saved.history[0].economy; saved.history[0].cost = 450; },
  ]) {
    const invalid = structuredClone(whole.next); mutate(invalid);
    assert.throws(() => parseGacha(JSON.stringify(invalid)), /存档/);
  }
});

function legacyV2() {
  const old=legacySave(), refunds={'card-0':10,'card-1':20,'card-2':30,'card-3':40};
  return {version:2,revision:9,collection:Object.fromEntries(Object.entries(old.collection).map(([id,c])=>[id,{...c,count:1}])),
    totalDraws:8,history:old.history.map(b=>({...b,cards:b.cards.map(c=>({...c,recycledCoins:c.isNew?0:refunds[c.cardId]})),
      recycledCoins:b.cards[0].isNew?0:refunds[b.cards[0].cardId]})),localSpent:100,onlineSpent:old.onlineSpent,recycledCount:4,recycledCoins:100};
}

test('v1 extras use original refunds; v2 credits, history and spending retain exact historical values', () => {
  const old=legacySave(), migrated=parseGacha(JSON.stringify(old),cards);
  assert.equal(migrated.version,3); assert.equal(migrated.recycledCoins,100); assert.equal(migrated.recycledCount,4);
  assert.equal(migrated.totalDraws,8); assert.equal(Object.hasOwn(migrated,'pity'),false);
  assert.equal(migrated.localSpent,old.localSpent); assert.deepEqual(migrated.onlineSpent,old.onlineSpent);
  assert.ok(Object.values(migrated.collection).every(c=>c.count===1)); assert.equal(Object.hasOwn(migrated,'favorites'),false);
  assert.deepEqual(parseGacha(JSON.stringify(migrated),cards),migrated);
  assert.throws(()=>parseGacha(JSON.stringify(old),cards.slice(1)),/缺少卡池资料/);
  const recategorized=cards.map(c=>c.id==='card-1'?{...c,rarity:'uncommon'}:c.id==='card-3'?{...c,rarity:'skin'}:c);
  assert.equal(parseGacha(JSON.stringify(old),recategorized).recycledCoins,100);
  const v2=legacyV2(), upgraded=parseGacha(JSON.stringify(v2),cards);
  assert.deepEqual(upgraded,{...v2,version:3,revision:10});
  const future=prepareDraw(upgraded,1,cards,wallet(500),()=>0.9,100,'new-price').next;
  assert.equal(future.localSpent,130); assert.equal(future.recycledCoins,120);
  assert.deepEqual(future.history.slice(1),v2.history); assert.deepEqual(parseGacha(JSON.stringify(future)),future);
});

test('regrading a shipped card does not alter historical v1 duplicate credits', () => {
  const old=legacySave(), originalId='chrome-2024-7';
  old.collection[originalId]=old.collection['card-0']; delete old.collection['card-0'];
  old.favorites=[originalId];
  for(const batch of old.history) for(const card of batch.cards) if(card.cardId==='card-0')card.cardId=originalId;
  const recategorized=[...cards.slice(1),{...cards[0],id:originalId,rarity:'legendary'}];
  assert.equal(parseGacha(JSON.stringify(old),recategorized).recycledCoins,100);
});

test('historical v3 purchases retain their original charges alongside new pack and box prices', () => {
  for (const [economy,count] of [['resonance-v1',1],['resonance-v1',10],['fixed-v1',10],['fixed-v1',100]]) {
    const previous=prepareDraw(emptyGacha(),count,cards,wallet(20000),()=>0.9,1,'historical').next;
    previous.localSpent=count*160;
    previous.history=previous.history.map(batch=>({...batch,economy,cost:count*160}));
    const raw=JSON.stringify(previous),restored=parseGacha(raw,cards);
    assert.equal(JSON.stringify(restored),raw);
    assert.equal(Object.hasOwn(restored,'pity'),false);
    const pack=prepareDraw(restored,10,cards,wallet(20000),()=>0.9,2,'new-pack').next;
    const updated=prepareDraw(pack,100,cards,wallet(20000),()=>0.9,3,'new-box').next;
    assert.deepEqual(updated.history.slice(2),previous.history);
    assert.equal(updated.localSpent,previous.localSpent+3300);
    assert.equal(updated.recycledCoins,previous.recycledCoins+2200);
    assert.equal(Object.hasOwn(updated,'pity'),false);
    assert.deepEqual(updated.history.slice(0,2).map(({economy,cost})=>({economy,cost})),[
      {economy:'fixed-v2',cost:3000},{economy:'fixed-v2',cost:300},
    ]);
    assert.deepEqual(parseGacha(JSON.stringify(updated)),updated);
    let trimmed=updated;
    for(let i=0;i<HISTORY_LIMIT;i++) trimmed=prepareDraw(trimmed,1,cards,wallet(20000),()=>0.9,4+i,`new-${i}`).next;
    assert.ok(trimmed.history.every(batch=>batch.economy==='fixed-v2'));
    assert.equal(trimmed.localSpent,previous.localSpent+3300+HISTORY_LIMIT*30);
    assert.deepEqual(parseGacha(JSON.stringify(trimmed)),trimmed,'old charges survive after old receipts leave bounded history');
    for(const wrongCost of [count*30,count*50]) {
      const corrupted=structuredClone(previous); corrupted.history[0].cost=wrongCost;
      assert.throws(()=>parseGacha(JSON.stringify(corrupted)),/存档/);
    }
  }
});

test('history is bounded while lifetime spending, draw totals and credits remain intact', () => {
  let current=emptyGacha();
  for(let i=0;i<70;i++) current=prepareDraw(current,1,cards,wallet(20000),()=>0.9,i,`batch-${i}`).next;
  assert.equal(current.history.length,HISTORY_LIMIT); assert.equal(current.history[0].id,'batch-69');
  assert.equal(current.totalDraws,70); assert.equal(current.localSpent,2100); assert.equal(current.recycledCoins,1380);
  assert.equal(current.collection['card-0'].count,1); assert.deepEqual(parseGacha(JSON.stringify(current)),current);
});

test('salvage spending never creates coins when gross balance falls or online accounts switch', () => {
  const old=legacyV2(); old.localSpent=400; old.onlineSpent={};
  const migrated=parseGacha(JSON.stringify(old),cards);
  assert.equal(spendable(migrated,wallet(400)),100);
  const next=prepareDraw(migrated,1,cards,wallet(320,1000,'a'),()=>0.9,100,'cross-wallet').next;
  assert.equal(next.localSpent,420); assert.equal(next.onlineSpent.a,10);
  assert.equal(spendable(next,wallet(320)),20); assert.equal(spendable(next,wallet(220)),0);
  assert.equal(spendable(next,wallet(320,1000,'a')),1010); assert.equal(spendable(next,wallet(320,1000,'b')),1020);
  assert.throws(()=>prepareDraw(next,1,cards,wallet(320),()=>0.9),/不足/);
});

test('corrupt saves cannot silently reset cost or refunds', () => {
  const valid=prepareDraw(emptyGacha(),1,cards,wallet(),()=>0.9,1,'valid').next;
  for(const bad of ['{','null','[]',JSON.stringify({...valid,version:4}),JSON.stringify({...valid,totalDraws:0}),
    JSON.stringify({...valid,localSpent:-1}),JSON.stringify({...valid,localSpent:0}),JSON.stringify({...valid,recycledCoins:20}),
    JSON.stringify({...valid,favorites:[]}),
    JSON.stringify({...valid,history:[{...valid.history[0],cost:50}]}),JSON.stringify({...valid,onlineSpent:{a:'NaN'}})]) assert.throws(()=>parseGacha(bad),/存档/);
});

test('store commits refunds with cost; failure gives no result, refund or cost change', async t => {
  const env=environment(t,new Map([['overpitted.pitcoins.v1','{"coins":2000}']])), store=await env.store();
  store.predict.coins=2000; const set=env.storage.setItem;
  env.storage.setItem=()=>{throw new Error('quota');};
  assert.equal((await store.drawCards(1)).ok,false); assert.equal(store.availableCoins.value,2000); assert.equal(env.values.has(GACHA_KEY),false);
  env.storage.setItem=set; assert.equal((await store.drawCards(10)).ok,true);
  assert.equal(store.availableCoins.value,1880); assert.equal(store.gacha.recycledCoins,180); assert.equal(store.predict.coins,2000);
  const saved=env.values.get(GACHA_KEY); env.storage.setItem=()=>{throw new Error('quota');};
  assert.equal((await store.drawCards(1)).ok,false); assert.equal(env.values.get(GACHA_KEY),saved);
  assert.equal(Object.hasOwn(store.gacha,'pity'),false); assert.equal(store.availableCoins.value,1880);
  const restored=await env.store(); assert.equal(restored.gacha.totalDraws,10); assert.equal(restored.gacha.recycledCoins,180);
});

test('the real store atomically credits all six duplicate refunds and restores them on reload', async t => {
  const env=environment(t,new Map([['overpitted.pitcoins.v1','{"coins":3000}']]));
  const store=await env.store(); const rolls=[0.9,0.2,0.1,0.02,0.002,0];
  for(let pass=0;pass<2;pass++) {
    for(const roll of rolls) {
      const values=[roll,0]; t.mock.method(Math,'random',()=>values.shift());
      const result=await store.drawCards(1); assert.equal(result.ok,true);
      assert.equal(result.cards[0].isNew,pass===0);
      const card=cards.find(card=>card.id===result.cards[0].cardId);
      assert.equal(result.cards[0].recycledCoins,pass===0?0:RECYCLE_COINS[card.rarity]);
    }
  }
  assert.equal(store.gacha.totalDraws,12); assert.equal(Object.keys(store.gacha.collection).length,6);
  assert.equal(store.gacha.recycledCount,6); assert.equal(store.gacha.recycledCoins,5720);
  assert.equal(store.gacha.localSpent,360); assert.equal(store.availableCoins.value,8360);
  const saved=JSON.parse(env.values.get(GACHA_KEY)); assert.deepEqual(saved,JSON.parse(JSON.stringify(store.gacha)));
  const reload=await env.store(); reload.predict.coins=3000; assert.equal(reload.availableCoins.value,8360);
  assert.deepEqual(JSON.parse(JSON.stringify(reload.gacha)),saved);
});

test('a local 100-card box saves once, cannot double-submit and restores all cards after reload', async t => {
  const env = environment(t, new Map([['overpitted.pitcoins.v1', '{"coins":20000}']]));
  const store = await env.store(); store.predict.coins = 20000;
  const set = env.storage.setItem;
  env.storage.setItem = () => { throw new Error('quota'); };
  const failed = await store.drawCards(100);
  assert.equal(failed.ok, false); assert.equal(env.values.has(GACHA_KEY), false);
  assert.equal(store.gacha.totalDraws, 0); assert.equal(store.availableCoins.value, 20000);
  let writes = 0;
  env.storage.setItem = (key, value) => { if (key === GACHA_KEY) writes++; set(key, value); };
  const [result, duplicate] = await Promise.all([store.drawCards(100), store.drawCards(100)]);
  assert.equal(result.ok, true); assert.equal(result.cards.length, 100);
  assert.equal(duplicate.ok, false); assert.match(duplicate.error, /稍候/);
  assert.equal(writes, 1); assert.equal(store.gacha.localSpent, 3000);
  assert.equal(store.gacha.totalDraws, 100); assert.equal(store.gacha.history.length, 1);
  assert.equal(store.gacha.recycledCoins, 1980); assert.equal(store.availableCoins.value, 18980);
  const saved = parseGacha(env.values.get(GACHA_KEY));
  const reload = await env.store(); reload.predict.coins = 20000;
  assert.deepEqual(JSON.parse(JSON.stringify(reload.gacha)), saved); assert.equal(reload.availableCoins.value, 18980);
});

test('concurrent windows serialize draw cost and refunds', async t => {
  const env=environment(t,new Map([['overpitted.pitcoins.v1','{"coins":400}']]));
  const a=await env.store(),b=await env.store();
  const [first,second,repeated]=await Promise.all([a.drawCards(10),b.drawCards(10),a.drawCards(1)]);
  assert.equal(first.ok,true); assert.equal(second.ok,false); assert.match(second.error,/不足/);
  assert.equal(repeated.ok,false); assert.match(repeated.error,/稍候/);
  const [x,y]=await Promise.all([a.drawCards(1),b.drawCards(1)]); assert.equal(x.ok,true); assert.equal(y.ok,true);
  const saved=parseGacha(env.values.get(GACHA_KEY)); assert.equal(saved.totalDraws,12); assert.equal(saved.localSpent,360);
  assert.equal(saved.recycledCoins,220); assert.equal(Object.hasOwn(saved,'pity'),false); assert.equal(b.availableCoins.value,260);
});

test('legacy online reward snapshots cannot fund local draws when an account is active', async t => {
  const env=environment(t),store=await env.store();
  store.online.server='https://a.test'; store.online.user={id:'alice'}; store.online.state={user:{id:'alice'},points:2000,redemptionCoins:1000};
  assert.equal(store.availableCoins.value,0);
  assert.equal((await store.drawCards(1)).ok,false);
  assert.equal(env.values.has(GACHA_KEY),false);
  store.online.user=null; assert.equal(store.availableCoins.value,500);
  assert.equal((await store.drawCards(1)).ok,true);
  assert.equal(store.gacha.totalDraws,1);
});

test('v1/v2 upgrades save once across concurrent windows without recrediting after reload', async t => {
  const env=environment(t);
  for(const old of [legacySave(),legacyV2()]) {
    env.values.set(GACHA_KEY,JSON.stringify(old)); let writes=0; const set=env.storage.setItem;
    env.storage.setItem=(key,value)=>{if(key===GACHA_KEY)writes++;set(key,value);};
    const [a,b]=await Promise.all([env.store(),env.store()]); await Promise.all([a.gachaReady,b.gachaReady]);
    assert.equal(writes,1); assert.equal(a.gacha.recycledCoins,100); assert.equal(b.gacha.recycledCoins,100);
    assert.equal(a.gacha.totalDraws,8); assert.equal(Object.hasOwn(a.gacha,'pity'),false); assert.equal(a.gacha.localSpent,100);
    const reload=await env.store(); await reload.gachaReady; assert.equal(writes,1); assert.equal(reload.gacha.recycledCoins,100);
    assert.equal(reload.toggleFavorite,undefined); env.storage.setItem=set;
  }
});

test('failed upgrades preserve old save and expose no migration credit until a successful retry', async t => {
  const env=environment(t),original=JSON.stringify(legacySave()); env.values.set(GACHA_KEY,original);
  const set=env.storage.setItem; env.storage.setItem=()=>{throw new Error('quota');};
  const store=await env.store(); await store.gachaReady;
  assert.equal(env.values.get(GACHA_KEY),original); assert.equal(store.availableCoins.value,0); assert.equal(store.gacha.recycledCoins,0);
  assert.match(store.storageError.value,/转换保存失败/); env.storage.setItem=set;
  assert.equal((await store.drawCards(1)).ok,true); assert.equal(store.gacha.recycledCoins,120); assert.equal(store.gacha.localSpent,130);
  assert.equal(store.availableCoins.value,490); assert.equal(Object.hasOwn(store.gacha,'pity'),false);
});

test('corrupt saves and unavailable locks fail without replacing saved data', async t => {
  const env=environment(t); env.values.set(GACHA_KEY,'{damaged'); const store=await env.store();
  assert.match(store.storageError.value,/存档/); assert.equal((await store.drawCards(1)).ok,false); assert.equal(env.values.get(GACHA_KEY),'{damaged');
  env.values.delete(GACHA_KEY); navigator.locks=undefined; assert.equal((await store.drawCards(1)).ok,false); assert.equal(env.values.has(GACHA_KEY),false);
});

