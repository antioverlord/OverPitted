import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/lib/live-room-library.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { LIVE_ROOM_LIBRARY_KEY, MAX_FAVORITE_ROOMS, normalizeRoomUrl, readRoomLibrary, writeRoomLibrary,
  addFavoriteRoom, parseRoomMetadata, unknownRoom, LiveRoomProbeQueue } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const empty = () => ({ version: 1, autoDetect: true, rooms: [] });
const room = id => ({ url: `https://live.bilibili.com/${id}`, name: `Room ${id}`, addedAt: 123 });
const tick = () => new Promise(resolve => setImmediate(resolve));
const memoryStorage = value => ({ value, getItem(key) { assert.equal(key, LIVE_ROOM_LIBRARY_KEY); return this.value; }, setItem(key, next) { assert.equal(key, LIVE_ROOM_LIBRARY_KEY); this.value = next; } });

test('canonical room links deduplicate tracking variants while signed media URLs retain their identity', () => {
  assert.equal(normalizeRoomUrl(' 22632424 '), 'https://live.bilibili.com/22632424');
  assert.equal(normalizeRoomUrl('http://m.live.bilibili.com/22632424/?from=share#live'), 'https://live.bilibili.com/22632424');
  assert.equal(normalizeRoomUrl('https://qie.tv/10000?from=share'), 'https://www.qie.tv/10000');
  assert.equal(normalizeRoomUrl('https://cdn.example/main.m3u8?token=a%2Bb&channel=2#view'), 'https://cdn.example/main.m3u8?token=a%2Bb&channel=2');
  for (const input of ['', 'file:///tmp/main.m3u', 'javascript:alert(1)', 'https://user:secret@example.com/live', 'https://[', null, {}]) assert.equal(normalizeRoomUrl(input), null);
  const first = addFavoriteRoom(empty(), { url: '22632424', name: ' 中文解说 ' });
  const duplicate = addFavoriteRoom(first.library, { url: 'https://live.bilibili.com/22632424?from=share', name: 'Other' });
  assert.equal(first.room.name, '中文解说');
  assert.equal(duplicate.added, false);
  assert.equal(duplicate.library.rooms.length, 1);
  assert.equal(duplicate.room.name, '中文解说');
});

test('favorites and detection preference survive storage and recover from corrupt or unavailable data', () => {
  const storage = memoryStorage(JSON.stringify({ version: 1, autoDetect: false, rooms: [
    { ...room(100), url: 'http://live.bilibili.com/100?source=share' }, room(100), { url: 'file:///bad' }, null,
    ...Array.from({ length: 50 }, (_, index) => ({ ...room(200 + index), name: 'n'.repeat(100) })),
  ] }));
  const library = readRoomLibrary(storage);
  assert.equal(library.autoDetect, false);
  assert.equal(library.rooms.length, MAX_FAVORITE_ROOMS);
  assert.equal(library.rooms[0].url, room(100).url);
  assert.equal(library.rooms[1].name.length, 80);
  assert.equal(writeRoomLibrary(library, storage), true);
  assert.deepEqual(readRoomLibrary(storage), library);
  for (const value of ['{bad', 'null', '{"version":2,"rooms":[]}', '{"version":1,"rooms":"bad","autoDetect":"false"}']) assert.deepEqual(readRoomLibrary(memoryStorage(value)), empty());
  const unavailable = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); } };
  assert.deepEqual(readRoomLibrary(unavailable), empty());
  assert.equal(writeRoomLibrary(library, unavailable), false);
  assert.equal(addFavoriteRoom(library, { url: '99999' }).error, `最多收藏 ${MAX_FAVORITE_ROOMS} 个直播间`);
  assert.equal(addFavoriteRoom(library, { url: '100' }).added, false);
});

test('metadata reports offline only when explicit and ignores malformed status and quality fields', () => {
  const favorite = room(100);
  for (const value of [null, {}, { live: false }, { error: 'timeout' }, { live: 'disconnected' }]) assert.equal(parseRoomMetadata(value, favorite).live, 'unknown');
  const info = parseRoomMetadata({ platform: 'bilibili', live: 'offline', title: 'Race', anchor: 'Host', checkedAt: 1234,
    url: 'https://wrong.example/', qualities: [null, {}, { id: 10000, label: '原画', available: true }, { id: 'auto', label: '自动', available: 'true' }] }, favorite);
  assert.equal(info.live, 'offline');
  assert.equal(info.url, favorite.url);
  assert.equal(info.checkedAt, 1234);
  assert.deepEqual(info.qualities, [{ id: '10000', label: '原画', available: true }, { id: 'auto', label: '自动', available: false }]);
});

test('status detection keeps at most two requests active, deduplicates, and marks network failures unknown', async () => {
  const calls = [], results = [];
  const queue = new LiveRoomProbeQueue((favorite, signal) => new Promise((resolve, reject) => calls.push({ favorite, signal, resolve, reject })), (favorite, result) => results.push({ favorite, result }));
  const favorites = [room(100), room(200), room(300), room(400)];
  queue.enqueue(favorites);
  queue.enqueue(favorites);
  assert.deepEqual(calls.map(call => call.favorite.url), favorites.slice(0, 2).map(item => item.url));
  calls[0].resolve({ ...unknownRoom(favorites[0]), live: 'live' });
  await tick();
  assert.equal(calls.length, 3);
  calls[1].reject(new Error('network down'));
  await tick();
  assert.equal(calls.length, 4);
  assert.equal(results[1].result.live, 'unknown');
  calls[2].resolve(unknownRoom(favorites[2]));
  calls[3].resolve(unknownRoom(favorites[3]));
  await tick();
  assert.equal(results.length, 4);
  queue.dispose();
});

test('removal cancels in-flight detection and skips queued removed rooms', async () => {
  const calls = [], results = [];
  const queue = new LiveRoomProbeQueue((favorite, signal) => new Promise(resolve => calls.push({ favorite, signal, resolve })), favorite => results.push(favorite));
  const favorites = [room(100), room(200), room(300), room(400)];
  queue.enqueue(favorites);
  queue.remove(favorites[2].url);
  queue.remove(favorites[0].url);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[2].favorite.url, favorites[3].url);
  calls[0].resolve(unknownRoom(favorites[0]));
  calls[1].resolve(unknownRoom(favorites[1]));
  calls[2].resolve(unknownRoom(favorites[3]));
  await tick();
  assert.deepEqual(results.map(item => item.url), [favorites[1].url, favorites[3].url]);
  queue.dispose();
});

test('visibility cancellation rejects late responses even after the same room is requested again; disposal stops all work', async () => {
  const calls = [], results = [], pending = new Set();
  const queue = new LiveRoomProbeQueue((favorite, signal) => new Promise(resolve => calls.push({ favorite, signal, resolve })), (_favorite, result) => results.push(result), (url, active) => active ? pending.add(url) : pending.delete(url));
  const favorite = room(100);
  queue.enqueue([favorite, room(200), room(300)]);
  queue.cancel();
  assert.equal(calls.length, 2);
  assert.equal(calls.every(call => call.signal.aborted), true);
  assert.equal(pending.size, 0);
  queue.enqueue([favorite]);
  calls[0].resolve({ ...unknownRoom(favorite), title: 'stale' });
  calls[1].resolve(unknownRoom(room(200)));
  await tick();
  assert.equal(results.length, 0);
  assert.equal(pending.size, 1);
  calls[2].resolve({ ...unknownRoom(favorite), title: 'fresh' });
  await tick();
  assert.equal(results[0].title, 'fresh');
  assert.equal(pending.size, 0);
  queue.enqueue([favorite, room(200), room(300)]);
  queue.dispose();
  queue.enqueue([room(400)]);
  calls[3].resolve(unknownRoom(favorite));
  calls[4].resolve(unknownRoom(room(200)));
  await tick();
  assert.equal(calls.length, 5);
  assert.equal(results.length, 1);
  assert.equal(pending.size, 0);
});
