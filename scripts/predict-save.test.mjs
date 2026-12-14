import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

// 将实际 store 打包到内存，测试存档/结算，不依赖 Vite 的扩展名解析。
const compiled = await build({
  stdin: { contents: 'export * from "./src/stores/predict.ts"; export * from "./src/stores/predict-official.ts"; export { f1 } from "./src/stores/f1.ts";', resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "esm",
});
const store = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const snapshot = JSON.parse(readFileSync("public/predict/snapshot.json", "utf8"));

test("submission enforces deadline, all answers and unique podium; settlement is awarded once", (t) => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "localStorage", previous); else delete globalThis.localStorage; });
  store.official.schedule = snapshot.schedule;
  const fixture = structuredClone(snapshot.games[23]);
  for (const q of fixture.questions) { q.Status = 2; q.Answer = []; }
  store.official.games["2026:23"] = fixture;
  const sourceRace = store.f1.data.races.find(r => r.slug === "abu-dhabi");
  // 固定为赛前场景，避免实时赛果快照更新后把这项提交测试判为已结算。
  const race = { ...sourceRace, results: { ...sourceRace.results, race: [] } };
  const qs = store.officialQuestions(fixture);
  const answers = Object.fromEntries(qs.map(q => [q.id, q.options.slice(0, q.multi).map(o => o.value).join("|")]));
  const deadline = Date.parse(store.deadlineOf(race));
  const clock = t.mock.method(Date, "now", () => deadline - 1000);
  assert.equal(store.saveOfficialEntry(race, {}, ""), false);
  assert.equal(store.saveOfficialEntry(race, { ...answers, [qs[0].id]: "Kimi Antonelli|Kimi Antonelli|Max Verstappen" }, ""), false);
  assert.equal(store.saveOfficialEntry(race, answers, qs[0].id), true);
  const saved = JSON.parse(storage.get('overpitted.predict')).entries[race.slug];
  assert.deepEqual(saved.officialQuestions, qs);
  const expected = 50 * qs.reduce((sum, q) => sum + q.options.slice(0, q.multi)
    .reduce((points, o) => points + o.points, 0) * (q.ordered ? 2 : 1) * (q.id === saved.boost ? 2 : 1), 0);
  answers[qs[0].id] = "changed after submit";
  assert.notEqual(store.predict.entries[race.slug].answers[qs[0].id], answers[qs[0].id]);
  clock.mock.mockImplementation(() => deadline);
  assert.equal(store.saveOfficialEntry(race, saved.answers, ""), false);
  const before = store.predict.coins;
  assert.equal(store.settleAll(), 0);
  assert.equal(store.predict.entries[race.slug].settled, false);
  for (const q of store.official.games["2026:23"].questions) {
    q.Options[0].Points = '999';
    q.Answer = q.Options.slice(0, q.Config.ChoiceLimit).map((o, i) => ({ ...o, Position: String(i + 1) }));
    q.Status = 4;
  }
  const podium = store.official.games['2026:23'].questions[0];
  const first = podium.Answer.shift();
  assert.equal(store.settleAll(), 0);
  assert.deepEqual(store.reviewQuestions(race)[0].answer, []);
  assert.ok(store.reviewQuestions(race)[1].answer.length);
  podium.Answer.push(first);
  const reward = store.settleAll();
  assert.equal(reward, expected);
  assert.deepEqual(store.reviewQuestions(race)[0].answer, saved.answers[qs[0].id].split('|'));
  assert.equal(store.reviewQuestions(race)[0].options[0].points, 5);
  assert.equal(store.predict.coins, before + reward);
  assert.equal(store.settleAll(), 0);
  assert.equal(store.predict.coins, before + reward);
  assert.equal(JSON.parse(storage.get("overpitted.predict")).entries[race.slug].settled, true);
  store.predict.entries[race.slug].officialQuestions[1].answer = [];
  assert.deepEqual(store.reviewQuestions(race)[1].answer, [saved.answers[qs[1].id]]);
  assert.equal(store.settleAll(), 0);
  assert.equal(store.predict.coins, before + reward);
  delete store.official.games['2026:23'];
  assert.deepEqual(store.reviewQuestions(race)[0].answer, saved.answers[qs[0].id].split('|'));
});
