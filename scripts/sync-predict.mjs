import { mkdirSync, writeFileSync } from "node:fs";
import { fetchPrediction } from "../plugins/f1-predict.mjs";

const { schedule } = await fetchPrediction();
const games = {};
for (let i = 0; i < schedule.length; i += 4) {
  await Promise.all(schedule.slice(i, i + 4).map(async (round) => {
    const { game } = await fetchPrediction(round.id);
    games[round.id] = game;
  }));
}
mkdirSync("public/predict", { recursive: true });
writeFileSync("public/predict/snapshot.json", JSON.stringify({ schedule, games, updatedAt: new Date().toISOString() }));
console.log(`已同步 ${Object.keys(games).length} 站 F1 Predict 官网题库。`);
