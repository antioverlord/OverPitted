import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: 'export { boot, probeSite, syncNow, f1 } from "./src/stores/f1"; export { loadSeason, season } from "./src/stores/season";', resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env.DEV': 'false' },
});
const state = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('hosted web pages use snapshots without claiming Formula 1 is offline', async t => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url);
    assert.equal(url, '/schedules/2025.json');
    return Response.json({ year: 2025, races: [], standings: { drivers: [], teams: [] } });
  });
  await state.boot();
  await state.probeSite();
  assert.equal(state.f1.sync.state, 'snapshot');
  await state.loadSeason(2025);
  assert.deepEqual(seen, ['/schedules/2025.json']);
  assert.match(state.season.error, /桌面客户端/);
  assert.doesNotMatch(state.season.error, /无法连接官网/);
});
