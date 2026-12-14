import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
const compiled = await build({ entryPoints: ["src/stores/predict-official.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { officialQuestions, completeQuestion, scoreOfficial, selections, initOfficial, refreshOfficial, official, gameFor } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);

const snapshot = JSON.parse(readFileSync(new URL("../public/predict/snapshot.json", import.meta.url), "utf8"));
const questions = officialQuestions(snapshot.games[23]);

test("Abu Dhabi uses all 10 official questions, actual option points and slider bounds", () => {
  assert.equal(questions.length, 10);
  assert.deepEqual(questions.map(q => q.presentation), ["podium", "picker", "duel", "choices", "picker", "picker", "choices", "range", "choices", "duel"]);
  assert.equal(questions[0].options[0].points, 5);
  assert.equal(questions[1].options[0].points, 10);
  assert.equal(questions[5].options[0].value, "Racing Bulls");
  assert.deepEqual(questions[7].options.map(o => o.value), ["<15", "15", "16", "17", "18", "19", ">19"]);
  assert.ok(questions.every(q => q.answer.length >= q.multi));
});

test("podium completeness requires three distinct valid drivers and preserves empty positions", () => {
  const q = questions[0];
  assert.equal(completeQuestion(q, "Kimi Antonelli||Max Verstappen"), false);
  assert.deepEqual(selections("|George Russell|Max Verstappen"), ["", "George Russell", "Max Verstappen"]);
  assert.equal(completeQuestion(q, "Kimi Antonelli|Kimi Antonelli|Max Verstappen"), false);
  assert.equal(completeQuestion(q, "Kimi Antonelli|George Russell|invented"), false);
  assert.equal(completeQuestion(q, "Kimi Antonelli|George Russell|Max Verstappen"), true);
});

test('podium answers require three valid positions and follow the published order', () => {
  const game = structuredClone(snapshot.games[23]);
  assert.deepEqual(officialQuestions(game)[0].answer, ['Max Verstappen', 'Oscar Piastri', 'Kimi Antonelli']);
  game.questions[0].Answer[0].Position = '1';
  assert.deepEqual(officialQuestions(game)[0].answer, []);
});

test("podium awards top-three points and exact-position bonus, chip affects only its question", () => {
  const q = { ...questions[0], answer: ["Kimi Antonelli", "George Russell", "Max Verstappen"] };
  const second = { ...questions[1], answer: ["Kimi Antonelli"] };
  const answers = { [q.id]: "George Russell|Kimi Antonelli|Max Verstappen", [second.id]: "Kimi Antonelli" };
  assert.deepEqual(scoreOfficial([q, second], answers, ""), { score: 4, total: 4, reward: 43 * 50 });
  assert.equal(scoreOfficial([q, second], answers, q.id).reward, 76 * 50);
  assert.equal(scoreOfficial([q], { [q.id]: "Kimi Antonelli|George Russell|Max Verstappen" }, "").reward, 46 * 50);
  assert.equal(scoreOfficial([q], { [q.id]: "Kimi Antonelli|Kimi Antonelli|Kimi Antonelli" }, "").score, 1);
});

test("all archived rounds retain published answers and supported option layouts", () => {
  assert.equal(Object.keys(snapshot.games).length, 23);
  for (const game of Object.values(snapshot.games)) {
    const qs = officialQuestions(game);
    assert.equal(qs.length, 10);
    assert.equal(new Set(qs.map(q => q.id)).size, 10);
    for (const q of qs) {
      assert.ok(q.options.length > 0);
      assert.ok(q.options.every(o => Number.isFinite(o.points)));
      assert.ok(q.answer.length >= q.multi);
      assert.ok(q.answer.every(a => q.options.some(o => o.value === a)));
    }
  }
  const qatar = officialQuestions(snapshot.games[22]);
  assert.equal(qatar[0].answer[0], "Kimi Antonelli");
  assert.ok(qatar.every(q => q.locked));
});

test("offline startup keeps bundled questions usable and a later refresh recovers", async (t) => {
  const race = { slug: "abu-dhabi", startDate: "2026-12-04" };
  let connected = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "/predict/snapshot.json") return Response.json(snapshot);
    if (!connected) throw new Error("offline");
    return Response.json({ schedule: snapshot.schedule, game: snapshot.games[23], updatedAt: snapshot.updatedAt });
  });
  await initOfficial();
  assert.equal(gameFor(race).questions.length, 10);
  assert.equal(official.live, false);
  assert.equal(official.error, "offline");
  connected = true;
  await refreshOfficial(race);
  assert.equal(official.live, true);
  assert.equal(official.error, "");
  const partial = structuredClone(snapshot.games[23]);
  partial.questions[0].Answer.shift();
  partial.questions[1].Answer = [];
  partial.questions[2].Answer = [{ Value: 'unknown' }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ schedule: snapshot.schedule, game: partial, updatedAt: snapshot.updatedAt }));
  await refreshOfficial(race);
  assert.deepEqual(officialQuestions(gameFor(race)), questions, 'a partial response cannot erase published answers');
  assert.equal(gameFor({ ...race, startDate: "2027-12-04" }), undefined);
});
