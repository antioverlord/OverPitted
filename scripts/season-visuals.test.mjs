import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { build } from "esbuild";
import { colorForTeam, teamIdentity } from "../plugins/team-colors.mjs";

const compiled = await build({ entryPoints: ["src/data/season-visuals.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const visuals = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
const catalog = JSON.parse(readFileSync("src/data/season-visuals.json", "utf8"));

test("transfers select the season and team, including two teams within one year", () => {
  for (const [year, name, team] of [
    [2024, "Lewis Hamilton", "Mercedes"], [2025, "Lewis Hamilton", "Ferrari"],
    [2024, "Carlos Sainz", "Ferrari"], [2025, "Carlos Sainz", "Williams Mercedes"],
    [2025, "Liam Lawson", "Red Bull Racing Honda RBPT"], [2025, "Liam Lawson", "Racing Bulls Honda RBPT"],
    [2025, "Yuki Tsunoda", "Red Bull Racing"], [2025, "Yuki Tsunoda", "Racing Bulls"],
    [2024, "Oliver Bearman", "Ferrari"], [2024, "Oliver Bearman", "Haas Ferrari"],
    [2022, "Zhou Guanyu", "Alfa Romeo Ferrari"], [2022, "Guanyu Zhou", "Alfa Romeo"],
  ]) assert.ok(visuals.seasonPortrait(year, name, team).includes(`/season-visuals/${year}/`), `${year} ${name} ${team}`);
  assert.equal(visuals.seasonPortrait(2024, "Lewis Hamilton", "Ferrari"), "");
  assert.equal(visuals.seasonPortrait(2025, "Carlos Sainz", "Ferrari"), "");
});

test("missing historical photos never fall back to current or unversioned images", () => {
  const urls = ["https://media.formula1.com/common/f1/2026/ferrari/photo.webp", "https://example.com/driver.png"];
  assert.deepEqual(visuals.seasonPortraitCandidates(1996, "Michael Schumacher", "Ferrari", urls), []);
  const candidates = visuals.seasonPortraitCandidates(2024, "Lewis Hamilton", "Mercedes", urls);
  assert.equal(candidates.length, 1);
  assert.ok(candidates[0].includes("/2024/"));
  assert.deepEqual(visuals.seasonLogoCandidates(1996, "Unknown", urls), []);
  assert.equal(visuals.isSeasonTeamImage("https://media.formula1.com/common/f1/2025/redbullracing/lialaw01/photo.webp", 2025, "Racing Bulls"), false);
  assert.equal(visuals.isSeasonTeamImage("https://media.formula1.com/common/f1/2025/kicksauber/nichul01/photo.webp", 2025, "Kick Sauber Ferrari"), true);
  assert.equal(visuals.isSeasonTeamImage("https://media.formula1.com/d_common:f1:2024:fallback/common/f1/2026/mercedes/photo.webp", 2024, "Mercedes"), false);
});

test("sponsored and engine-suffixed team names retain their annual colors", () => {
  assert.equal(teamIdentity("Kick Sauber Ferrari"), "sauber");
  assert.equal(colorForTeam("Kick Sauber Ferrari", 2024), "#52e252");
  assert.equal(colorForTeam("Sauber Ferrari", 2025), "#52e252");
  assert.equal(colorForTeam("Sauber Ferrari", 2018), "#9b0000");
  assert.equal(colorForTeam("RB Honda RBPT", 2024), "#6692ff");
  assert.equal(colorForTeam("Haas Ferrari", 2019), "#bd9e57");
  assert.equal(colorForTeam("Haas Ferrari", 2020), "#787878");
  assert.equal(colorForTeam("Williams Mercedes", 2019), "#ffffff");
});

test("all catalog assets exist and 2018–2026 constructors have complete logos", () => {
  for (const [year, season] of Object.entries(catalog)) {
    assert.equal(Object.values(season.teams).filter(t => t.path).length, +year === 2026 || +year === 2018 ? 11 : 10, year);
    for (const asset of [...Object.values(season.drivers), ...Object.values(season.teams)]) {
      if (!asset.path) continue;
      assert.ok(existsSync("public" + asset.path), asset.path);
      if (asset.transparentPath) assert.ok(existsSync("public" + asset.transparentPath), asset.transparentPath);
      assert.ok(asset.source.startsWith("https://"), asset.path);
      const bytes = readFileSync("public" + asset.path);
      assert.ok(bytes.subarray(1, 4).toString() === "PNG" || bytes.subarray(8, 12).toString() === "WEBP" || (bytes[0] === 255 && bytes[1] === 216), asset.path);
    }
  }
});
