import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { load } from "cheerio";
import { build } from "esbuild";
import { backfillSchedule, backfillSeason } from "../plugins/schedule-backfill.mjs";
import { parseSchedule } from "../plugins/f1-fetch.mjs";
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const feed = json("public/predict/snapshot.json");
const schedules = json("plugins/race-schedules.json").seasons;
const portraits = json("src/data/driver-portraits.json");
const compiled = await build({ entryPoints:["src/data/predict-zh.ts"],bundle:true,write:false,format:"esm",platform:"node" });
const zh = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test("all 230 questions and every nonempty hint have Chinese translations", () => {
  let total=0;
  for(const game of Object.values(feed.games)) for(const q of game.questions) {
    total++;
    assert.match(zh.questionTitleZh(q.Text), /[\u3400-\u9fff]/, q.Text);
    if(q.SubText.trim()) assert.match(zh.questionHintZh(q.SubText), /[\u3400-\u9fff]/, q.SubText);
  }
  assert.equal(total,230);
  assert.match(zh.questionTitleZh("Where does Max Verstappen finish in The Sprint?\n"),/冲刺赛/);
  assert.equal(zh.choiceLabelZh("4th - 10th"),"第 4–10 名");
});
test("ten calendars have valid timezone-aware sessions; cancelled Imola is omitted", () => {
  assert.equal(Object.keys(schedules).length,10);
  for(const [year,races] of Object.entries(schedules)) for(const race of races) {
    assert.ok(race.source.startsWith(`https://www.formula1.com/en/racing/${year}/`));
    assert.notEqual(race.tz,'UTC',`${year} ${race.slug}`);
    assert.ok(race.sessions.some(s=>s.key==='race'));
    assert.ok(race.sessions.every(s=>Number.isFinite(Date.parse(s.startUtc))&&/Z$|[+-]\d\d:\d\d$/.test(s.startUtc)));
    assert.equal(new Set(race.sessions.map(s=>s.key)).size,race.sessions.length);
  }
  assert.equal(schedules[2023].some(r=>r.slug==='emilia-romagna'),false);
  assert.equal(schedules[2020].find(r=>r.slug==='emilia-romagna').sessions.length,3);
});
test("backfill repairs old caches without replacing fresher times or results", () => {
  const fresh={key:'race',startUtc:'2025-05-18T13:05:00Z',endUtc:'2025-05-18T15:05:00Z'};
  const race={slug:'emilia-romagna',sessions:[fresh],results:{race:[{driver:'test'}]},startDate:''};
  const updated=backfillSeason({races:[race]},2025).races[0];
  assert.equal(updated.sessions.length,5);
  assert.equal(updated.sessions.find(s=>s.key==='race').startUtc,fresh.startUtc);
  assert.equal(updated.tz,'Europe/Rome');
  assert.equal(updated.results,race.results);
  assert.equal(backfillSchedule({slug:'eifel',sessions:[]},2020).tz,'Europe/Berlin');
  assert.deepEqual(backfillSchedule(race,1999),race);
});
test("unnumbered practice is parsed for the 2020 Imola format", () => {
  const schedule=parseSchedule(load(`<script type="application/ld+json">${JSON.stringify({'@type':'SportsEvent',subEvent:[{name:'Practice - Emilia Romagna Grand Prix',startDate:'2020-10-31T09:00:00Z',endDate:'2020-10-31T10:30:00Z'}]})}</script>`));
  assert.equal(schedule.sessions[0].key,'fp1');
});
test("historical portrait files exist with image signatures and provenance", () => {
  assert.ok(Object.keys(portraits).length>=72);
  for(const name of ['sebastianvettel','michaelschumacher','mickschumacher','danielricciardo','kimiraikkonen','nicholaslatifi','nyckdevries','ryohirakawa']) assert.ok(portraits[name],name);
  for(const item of Object.values(portraits)) {
    assert.ok(existsSync('public'+item.path),item.name);
    assert.ok(item.source.startsWith('https://'));
    const bytes=readFileSync('public'+item.path);
    assert.ok(bytes.subarray(1,4).toString()==='PNG'||bytes.subarray(8,12).toString()==='WEBP'||(bytes[0]===255&&bytes[1]===216),item.name);
  }
  assert.notEqual(portraits.michaelschumacher.path,portraits.mickschumacher.path);
});
