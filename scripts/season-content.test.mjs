import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { createGameServer } from '../server/app.mjs';

const schedule = { season: 2026, slug: 'china', tz: 'Asia/Shanghai', startDate: '2026-03-13T00:00:00.000Z', endDate: '2026-03-15T23:59:59.999Z',
  sessions: [
    { key: 'race', label: '正赛', name: 'Race', startUtc: '2026-03-15T07:00:00.000Z', endUtc: '2026-03-15T09:00:00.000Z' },
    { key: 'fp1', label: '练习赛 1', name: 'Practice 1', startUtc: '2026-03-13T03:00:00.000Z', endUtc: '2026-03-13T04:00:00.000Z' },
  ] };
const picture = { season: 2026, kind: 'driver', name: 'Alex Albon', image: 'https://example.com/albon.webp' };
async function fixture(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ovp-season-content-'));
  let server, base;
  const start = async () => {
    server = createGameServer({ dataDir, distDir: resolve('dist'), adminKey: 'content-test-key' });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server?.listening) await new Promise(done => server.close(done)); };
  t.after(async () => { await stop(); rmSync(dataDir, { recursive: true, force: true }); });
  await start();
  const request = async (path, method = 'GET', body, authorized = true, status = 200) => {
    const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(authorized ? { Authorization: 'Bearer content-test-key' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await res.json(); assert.equal(res.status, status, JSON.stringify(value)); return value;
  };
  return { request, start, stop };
}

test('admin edits schedule and image; public content survives restart; delete restores defaults', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.request('/season-content', 'GET', undefined, false), { revision: 1, schedules: [], images: [] });
  await f.request('/admin/season-content', 'GET', undefined, false, 401);
  await f.request('/admin/season-content/schedule', 'PUT', { ...schedule, revision: 1 }, false, 401);
  let saved = await f.request('/admin/season-content/schedule', 'PUT', { ...schedule, revision: 1 });
  assert.deepEqual(saved.schedules[0].sessions.map(item => item.key), ['fp1', 'race']);
  assert.deepEqual(saved.schedules[0].sessions.map(item => item.order), [1, 2]);
  await f.request('/admin/season-content/image', 'PUT', { ...picture, revision: 1 }, true, 409);
  saved = await f.request('/admin/season-content/image', 'PUT', { ...picture, revision: 2 });
  assert.equal(saved.images[0].key, 'alexanderalbon');
  await f.stop(); await f.start();
  assert.deepEqual(await f.request('/season-content', 'GET', undefined, false), saved);
  saved = await f.request('/admin/season-content/image', 'PUT', { ...picture, name: 'Alexander Albon', image: 'https://example.com/new.webp', revision: 3 });
  assert.equal(saved.images.length, 1, 'aliases replace the same image');
  assert.equal(saved.images[0].image, 'https://example.com/new.webp');
  saved = await f.request('/admin/season-content/image', 'DELETE', { season: 2026, kind: 'driver', name: 'Alex Albon', revision: 4 });
  assert.equal(saved.images.length, 0);
  saved = await f.request('/admin/season-content/schedule', 'DELETE', { season: 2026, slug: 'china', revision: 5 });
  assert.deepEqual(saved, { revision: 6, schedules: [], images: [] });
});

test('invalid timestamps, ranges, duplicate sessions and unsafe media leave saved content intact', async t => {
  const f = await fixture(t);
  for (const patch of [
    { season: 2026.5 }, { slug: '../china' }, { tz: 'Bad/Zone' }, { startDate: '2026-02-30T00:00:00.000Z' },
    { endDate: '2026-03-12T00:00:00.000Z' }, { endDate: '2026-05-15T00:00:00.000Z' },
    { sessions: [schedule.sessions[0], schedule.sessions[0]] },
    { sessions: [{ ...schedule.sessions[0], endUtc: schedule.sessions[0].startUtc }] },
    { sessions: [{ ...schedule.sessions[0], startUtc: '2026-03-15T07:00' }] },
  ]) await f.request('/admin/season-content/schedule', 'PUT', { ...schedule, ...patch, revision: 1 }, true, 400);
  for (const image of ['javascript:alert(1)', 'http://example.com/x.png', '/private/x.png', 'https://user:pass@example.com/x.png']) {
    await f.request('/admin/season-content/image', 'PUT', { ...picture, image, revision: 1 }, true, 400);
  }
  assert.deepEqual(await f.request('/season-content'), { revision: 1, schedules: [], images: [] });
});

test('season overlays keep underlying results intact and restore original data without refetching', async () => {
  const built = await build({ entryPoints: ['src/data/content-overrides.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
  const { contentOverrides, applyScheduleOverrides, contentImage, contentImageKey } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
  const race = { slug: 'china', startDate: 'old', endDate: 'old', sessions: [], sprint: true, results: { race: [{ driver: 'Driver A', points: '25' }] } };
  contentOverrides.schedules = [schedule];
  const applied = applyScheduleOverrides(2026, [race]);
  assert.equal(applied[0].startDate, schedule.startDate);
  assert.deepEqual(applied[0].results, race.results);
  assert.equal(race.startDate, 'old');
  assert.equal(race.sessions.length, 0);
  assert.equal(applied[0].sprint, false);
  assert.equal(applyScheduleOverrides(2025, [race])[0], race);
  contentOverrides.schedules = [];
  assert.equal(applyScheduleOverrides(2026, [race])[0], race);
  contentOverrides.server = 'https://server.example';
  contentOverrides.images = [
    { ...picture, key: 'alexanderalbon', image: '/media/' + 'a'.repeat(64) + '.webp' },
    { season: 2025, kind: 'team-logo', name: 'Sauber Ferrari', key: contentImageKey('team-logo', 'Sauber Ferrari'), image: 'https://example.com/sauber.webp' },
  ];
  assert.equal(contentImage(2026, 'driver', 'Alexander Albon'), 'https://server.example/media/' + 'a'.repeat(64) + '.webp');
  assert.equal(contentImage(2025, 'driver', 'Alexander Albon'), '');
  assert.equal(contentImage(2025, 'team-logo', 'Kick Sauber Ferrari'), 'https://example.com/sauber.webp');
  assert.equal(contentImage(2026, 'team-logo', 'Kick Sauber Ferrari'), '');
});

test('desktop initializes server before loading overrides; stale responses and outages preserve the right data', async () => {
  const built = await build({
    stdin: { contents: "export * from './src/stores/season-content.ts'; export * from './src/data/content-overrides.ts'; export * from './src/stores/multiplayer.ts';", resolveDir: resolve('.') },
    bundle: true, write: false, platform: 'node', format: 'esm', define: { __OVP_DESKTOP__: 'true' },
    plugins: [{ name: 'content-client-service', setup(plugin) {
      plugin.onResolve({ filter: /(?:^|\/)multiplayer(?:\.ts)?$/ }, () => ({ path: 'multiplayer', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ resolveDir: resolve('.'), contents: `
        import {reactive} from 'vue';
        export const online=reactive({server:''});
        export let initialized=0;
        export async function initializeOnline(){initialized++;online.server='https://first.example';}
        let handler=()=>({revision:1,schedules:[],images:[]});
        export function setHandler(value){handler=value;}
        export async function api(){return handler();}
      ` }));
    } }],
  });
  const store = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
  await store.refreshSeasonContent();
  assert.equal(store.initialized, 1);
  assert.equal(store.contentOverrides.server, 'https://first.example');
  assert.equal(store.contentOverrides.revision, 1, 'the first configured-server response must be accepted');
  let release;
  store.setHandler(() => new Promise(done => { release = done; }));
  const pending = store.refreshSeasonContent();
  store.online.server = 'https://second.example';
  release({ revision: 9, schedules: [schedule], images: [] });
  await pending;
  assert.equal(store.contentOverrides.schedules.length, 0, 'previous server cannot reintroduce overrides after switching');
  store.setHandler(() => ({ revision: 2, schedules: [schedule], images: [] }));
  await store.refreshSeasonContent();
  assert.equal(store.contentOverrides.schedules.length, 1);
  store.setHandler(() => { throw new Error('offline'); });
  await assert.rejects(store.refreshSeasonContent(), /offline/);
  assert.equal(store.contentOverrides.revision, 2);
  assert.equal(store.contentOverrides.schedules.length, 1, 'temporary connection errors keep the last successful content');
});
