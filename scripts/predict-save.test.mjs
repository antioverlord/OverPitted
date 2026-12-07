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
  store.official.games["2026:23"] = structuredClone(snapshot.games[23]);
  const sourceRace = store.f1.data.races.find(r => r.slug === "abu-dhabi");
  // 固定为赛前场景，避免实时赛果快照更新后把这项提交测试判为已结算。
  const race = { ...sourceRace, results: { ...sourceRace.results, race: [] } };
  const qs = store.officialQuestions(snapshot.games[23]);
  const answers = Object.fromEntries(qs.map(q => [q.id, q.options.slice(0, q.multi).map(o => o.value).join("|")]));
  const deadline = Date.parse(store.deadlineOf(race));
  const clock = t.mock.method(Date, "now", () => deadline - 1000);
  assert.equal(store.saveOfficialEntry(race, {}, "", qs), false);
  assert.equal(store.saveOfficialEntry(race, { ...answers, [qs[0].id]: "Kimi Antonelli|Kimi Antonelli|Max Verstappen" }, "", qs), false);
  assert.equal(store.saveOfficialEntry(race, answers, qs[0].id, qs), true);
  answers[qs[0].id] = "changed after submit";
  assert.notEqual(store.predict.entries[race.slug].answers[qs[0].id], answers[qs[0].id]);
  clock.mock.mockImplementation(() => deadline);
  assert.equal(store.saveOfficialEntry(race, answers, "", qs), false);
  const before = store.predict.coins;
  assert.equal(store.settleAll(), 0);
  assert.equal(store.predict.entries[race.slug].settled, false);
  for (const q of store.official.games["2026:23"].questions) {
    q.Answer = q.Options.slice(0, q.Config.ChoiceLimit).map((o, i) => ({ ...o, Position: String(i + 1) }));
    q.Status = 4;
  }
  const reward = store.settleAll();
  assert.ok(reward > 0);
  assert.equal(store.predict.coins, before + reward);
  assert.equal(store.settleAll(), 0);
  assert.equal(store.predict.coins, before + reward);
  assert.equal(JSON.parse(storage.get("overpitted.predict")).entries[race.slug].settled, true);
});
