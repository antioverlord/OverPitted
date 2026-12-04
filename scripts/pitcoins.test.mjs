import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled = await build({ entryPoints: ['src/stores/pitcoins.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { readPitcoins, writePitcoins } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const storageFor = (entries = []) => {
  const values = new Map(entries);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test('new players start with 10,000 Pitcoins once and rewards persist', () => {
  const storage = storageFor();
  assert.equal(readPitcoins(storage), 10000);
  assert.equal(readPitcoins(storage), 10000);
  writePitcoins(storage, 10000 + 198);
  assert.equal(readPitcoins(storage), 10198);
});

test('existing wallets retain their saved balance without receiving another starting grant', () => {
  for (const coins of [0, 500, 698, 12000]) {
    const storage = storageFor([['overpitted.pitcoins.v1', JSON.stringify({ coins })], ['overpitted.coins', String(coins)]]);
    assert.equal(readPitcoins(storage), coins);
    writePitcoins(storage, coins + 47);
    assert.equal(readPitcoins(storage), coins + 47);
  }
});

test('legacy 1280 baseline becomes 500 once without removing earned rewards', () => {
  for (const earned of [0, 120, 198]) {
    const storage = storageFor([['overpitted.coins', String(1280 + earned)]]);
    assert.equal(readPitcoins(storage), 500 + earned);
    assert.equal(readPitcoins(storage), 500 + earned);
    writePitcoins(storage, readPitcoins(storage) + 47);
    assert.equal(readPitcoins(storage), 547 + earned);
  }
});

test('partial compatibility write cannot repeat initial-balance migration', () => {
  const storage = storageFor([['overpitted.coins', '1400']]);
  const set = storage.setItem;
  storage.setItem = (key, value) => { if (key === 'overpitted.coins') throw Error('quota'); set(key, value); };
  assert.equal(readPitcoins(storage), 620);
  assert.equal(readPitcoins(storage), 620);
});
