import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { classifyCard, calibrateRates, POLICY_ID } from './gacha-realism.mjs';

const chrome = {setName:'2024 Topps Chrome Formula 1'};
test('physical type and serial limits determine tiers independently of driver fame', () => {
  const cases = [
    [{subset:'F1 Drivers'},'common'], [{subset:'F1 Legends'},'common'],
    [{subset:'Base',parallel:'Refractor'},'uncommon'], [{subset:'Base',parallel:'Purple/Green Refractor'},'uncommon'],
    [{subset:'Base',parallel:'Gold/Purple Refractor'},'uncommon'], [{subset:'Base',parallel:'Orange/Red Refractor'},'uncommon'],
    [{subset:'Base',parallel:'Red/Green Refractor'},'uncommon'], [{subset:'Base',parallel:'Mini Diamond Refractor'},'uncommon'],
    [{subset:'Base',parallel:'Aqua Sonar Refractor'},'epic'], [{subset:'Base',printRun:199},'epic'],
    [{subset:'Base',printRun:'/50'},'skin'], [{subset:'Base',printRun:10},'skin'],
    [{subset:'Base',printRun:'3/5'},'legendary'], [{subset:'Base',parallel:'SuperFractor'},'legendary'],
    [{subset:'Base',parallel:'Printing Plates Cyan'},'legendary'], [{subset:'Redemptions 1/1'},'legendary'],
    [{subset:'Speed Demons'},'rare'], [{subset:'Futuro'},'epic'], [{subset:'The Grid'},'legendary'],
    [{subset:'F1 Armour'},'skin'], [{subset:'Circuit Masters Signatures'},'skin'],
    [{subset:'Chrome Autographs',parallel:'Red Refractor'},'legendary'],
    [{subset:'Raceday Relics'},'skin'], [{subset:'Reliquia di Guanto'},'skin'],
    [{subset:'Manufactured Relics'},'rare'], [{subset:'Signature Style'},'rare'],
    [{subset:'Facsimile Signatures'},'rare'], [{subset:'Printed Signature'},'rare'],
  ];
  for (const [metadata,expected] of cases) for(const name of ['Lewis Hamilton','Test Rookie']) {
    assert.equal(classifyCard({...chrome,...metadata,name}).rarity,expected,JSON.stringify(metadata));
  }
});

test('edition-specific facts never turn all gold/red products into scarce numbered parallels', () => {
  for(const setName of ['2025 Topps Chrome Formula 1','2024 Topps Sapphire Edition Formula 1','2024 Topps Chrome Formula 1 Logofractor']) {
    assert.equal(classifyCard({setName,subset:'Base',parallel:'Red Refractor'}).rarity,'uncommon');
  }
  assert.equal(classifyCard({setName:'2024 Topps Finest Formula 1',subset:'Rare'}).rarity,'rare');
  assert.equal(classifyCard({setName:'2024 Topps Finest Formula 1',subset:'Uncommon'}).rarity,'uncommon');
  assert.equal(classifyCard({name:'Ayrton Senna',setName:'1991 Carms Formula 1'}).rarity,'common');
  assert.equal(classifyCard({setName:'2024 Topps NOW Formula 1',subset:'Base',printRun:99}).rarity,'common');
  assert.equal(classifyCard({setName:'2024 Topps NOW Formula 1',subset:'Base',printRun:5,serial:'/5'}).rarity,'legendary');
  assert.equal(classifyCard({setName:'2024 Topps NOW Formula 1',subset:'Base',sourceSlug:'2024-topps-now-black-zhou-guanyu-11'}).rarity,'uncommon');
  assert.equal(classifyCard({setName:'2025 Topps NOW Formula 1',subset:'Base',sourceSlug:'2025-topps-now-gold-foil-gabriel-bortoleto-16'}).rarity,'uncommon');
  assert.equal(classifyCard({setName:'2022 Topps Chrome Formula 1',subset:'F1 Drivers',sourceSlug:'2022-chrome-f1-drivers-checker-flag-esteban-ocon-31'}).rarity,'uncommon');
  assert.equal(classifyCard({setName:'2024 Topps Finest Formula 1',subset:'Finest Formulas',printRun:75}).rarity,'skin');
  assert.equal(classifyCard({setName:'2024 Topps Finest Formula 1',subset:'Finest Duos Signatures',sourceSlug:'2024-finest-finest-duos-signatures-superfractor-esteban-ocon-fds-alp'}).rarity,'legendary');
});

test('named base themes stay common while actual insert and signature types retain their grade', () => {
  for(const [setName,subset] of [
    ['2025 Topps Chrome Formula 1','Pole Position'],['2026 Topps Chrome Formula 1','F1 Team Principals'],
    ['2025 Topps Chrome Formula 1','F1 Duo Cards'],['2025 Topps Chrome Formula 1','F1 Team Logo Cards'],
    ['2024 Topps Paddock Pass Formula 1','F1 Closeups'],['2026 Topps Composite Formula 1','Topps Cosmic Chrome'],
    ['2024 Topps Eccellenza Formula One','La Passione'],['2025 Topps McLaren Racing','Behind the Wheel'],
    ['2022 Topps Turbo Attax Formula 1','F1 Live Action 2021'],['2026 Topps Turbo Attax Formula 1','McLaren Mastercard'],
    ['2026 Topps Now Formula 1','Grand Prix event'],
  ]) assert.equal(classifyCard({setName,subset}).rarity,'common',`${setName}: ${subset}`);
  assert.equal(classifyCard({setName:'2026 Topps Composite Formula 1',subset:'Gilded Collection'}).rarity,'rare');
  assert.equal(classifyCard({setName:'2025 Topps McLaren Racing',subset:'Behind the Wheel Autographs'}).rarity,'skin');
  assert.equal(classifyCard({setName:'2024 Topps Turbo Attax Formula 1',subset:'F1 Gladiator'}).rarity,'uncommon');
  assert.match(classifyCard(chrome).reason,/基础卡/);
});

test('reviewed legacy editions retain actual serial limits and year-specific variation odds', async () => {
  const editions = JSON.parse(await readFile(new URL('../docs/legacy-card-editions.json',import.meta.url),'utf8')).cards;
  assert.equal(editions.length,28);
  assert.equal(new Set(editions.map(card=>card.cardId)).size,28);
  for (const card of editions) {
    assert.ok(card.sourceUrl.startsWith('https://'));
    const expected = card.printRun === null || card.printRun <= 5 ? 'legendary' : card.printRun <= 50 ? 'skin' : 'epic';
    assert.equal(classifyCard(card).rarity,expected,card.cardId);
    if(card.printRun !== null) assert.equal(card.serial,`/${card.printRun}`);
    if(card.sampleSerial) assert.equal(Number(card.sampleSerial.split('/')[1]),card.printRun);
  }
  assert.equal(editions.find(card=>card.cardId==='chrome-2025-d75-8-gold').printRun,50);
  assert.equal(editions.find(card=>card.cardId==='chrome-2026-cac-mv-molten-mercury').printRun,15);
  assert.equal(classifyCard({setName:'2026 Topps Chrome Formula 1',subset:'Image Variations',parallel:'Refractor'}).rarity,'uncommon');
  assert.equal(classifyCard({setName:'2025 Topps Chrome Formula 1 Logofractor',subset:'Image Variations',parallel:'Refractor'}).rarity,'uncommon');
});

test('the 75 Hobby leaf rows reproduce defaults at 8 cards per pack and never mix box columns', async () => {
  const snapshot=JSON.parse(await readFile(new URL('../docs/gacha-realism-2024-odds.json',import.meta.url),'utf8'));
  const defaults=JSON.parse(await readFile(new URL('../src/data/gacha-realism.json',import.meta.url),'utf8'));
  const calculated=calibrateRates(snapshot);
  assert.equal(snapshot.rows.length,75);
  assert.equal(snapshot.cardsPerPack,8);
  assert.equal(snapshot.oddsColumn,'5807 - FOR-CHROME 2024 HOBBY DISTRIBUTOR');
  assert.equal(snapshot.rows.find(row=>row.label==='BASE CARDS PRINTING PLATES').packsPerHit,701);
  assert.equal(snapshot.rows.find(row=>row.label==='CIRCUIT MASTERS SIGNATURES').packsPerHit,3439);
  assert.equal(defaults.policyId,POLICY_ID);
  assert.deepEqual(calculated.rates,defaults.rates);
  assert.equal(Object.hasOwn(calculated,'pity'),false);
  assert.equal(Object.values(calculated.rates).reduce((sum,value)=>sum+Math.round(value*100),0),10000);
  assert.ok(Math.abs(Object.values(calculated.exactPercent).reduce((sum,value)=>sum+value,0)-100)<1e-8);
  assert.throws(()=>calibrateRates({...snapshot,cardsPerPack:4}),/snapshot/);
  assert.throws(()=>calibrateRates({...snapshot,rows:[...snapshot.rows,snapshot.rows[0]]}),/Duplicate/);
});

test('batch CLI preserves input order and emits only parseable classification JSON', () => {
  const result=spawnSync(process.execPath,['scripts/gacha-realism.mjs','--classify'],{input:JSON.stringify([{...chrome,subset:'Base'},{...chrome,subset:'Circuit Masters Signatures'}]),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).map(row=>row.rarity),['common','skin']);
});
