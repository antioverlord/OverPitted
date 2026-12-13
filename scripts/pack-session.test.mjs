import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/ui/pack-session.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { readPackSession, createPackSession, advancePackSession } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const receipt = (id, count = 100) => ({
  id, at: 123, count, cost: count * 160, recycledCoins: 20 * (count - 1), economy: 'fixed-v1',
  cards: Array.from({ length: count }, (_, i) => ({ key: `${id}:${i}`, cardId: 'same-card', isNew: i === 0, recycledCoins: i === 0 ? 0 : 20 })),
});
const box = receipt('confirmed-box');
const single = receipt('confirmed-single', 10);
const legacySingle = receipt('legacy-single', 1);
const legacyBox = receipt('legacy-box', 10);
const history = [box, single, legacySingle, legacyBox];
const state = (batch, packSize, opened = 0, boxOpened = batch.count / packSize === 1) => ({ batchId: batch.id, packSize, opened, boxOpened });

test('confirmed receipts create a ten-card pack or a ten-pack box, while legacy single cards remain readable', () => {
  assert.deepEqual(createPackSession(history, box.cards), state(box, 10));
  assert.deepEqual(createPackSession(history, single.cards), state(single, 10));
  assert.deepEqual(createPackSession(history, legacySingle.cards), state(legacySingle, 1));
  assert.deepEqual(createPackSession(history, legacyBox.cards, 1), state(legacyBox, 1));
  assert.equal(createPackSession(history, box.cards, 1), null);
  assert.equal(createPackSession(history, box.cards, 5), null);
  // Duplicate card identities are distinguished by receipt keys, not removed or redrawn.
  assert.equal(new Set(box.cards.map(card => card.cardId)).size, 1);
  assert.equal(createPackSession(history, [...box.cards].reverse()), null);
  assert.equal(createPackSession(history, box.cards.slice(1)), null);
  assert.equal(createPackSession(history, box.cards.map((card, i) => i ? card : { ...card, cardId: 'forged-card' })), null);
  assert.equal(createPackSession([], box.cards), null);
});

test('closed and partly opened boxes restore only against their confirmed receipt', () => {
  for (const saved of [state(box, 10), state(box, 10, 0, true), state(box, 10, 7, true), state(single, 10), state(legacyBox, 1, 7, true), state(legacySingle, 1)]) {
    assert.deepEqual(readPackSession(JSON.stringify(saved), history), saved);
    assert.equal(readPackSession(JSON.stringify(saved), []), null);
  }
  const contaminated = { ...state(box, 10, 3, true), cards: [{ cardId: 'forged' }], cost: 0 };
  assert.deepEqual(readPackSession(JSON.stringify(contaminated), history), state(box, 10, 3, true));
});

test('old progress without packSize still means one card per pack, never ten cards per pack', () => {
  for (const saved of [
    { batchId: legacyBox.id, opened: 0, boxOpened: false },
    { batchId: legacyBox.id, opened: 7, boxOpened: true },
    { batchId: legacySingle.id, opened: 0, boxOpened: true },
  ]) assert.deepEqual(readPackSession(JSON.stringify(saved), history), { ...saved, packSize: 1 });
  assert.equal(readPackSession(JSON.stringify({ batchId: box.id, opened: 0, boxOpened: false }), history), null);
});

test('corrupt, completed or incompatible progress cannot resume another pack', () => {
  for (const raw of [null, '', '{', 'null', 'true', '[]', '1', '"saved"']) assert.equal(readPackSession(raw, history), null);
  const valid = state(box, 10, 0, true);
  for (const opened of [-1, .5, 10, 11, 100, '0', null]) assert.equal(readPackSession(JSON.stringify({ ...valid, opened }), history), null);
  for (const boxOpened of [0, 1, 'true', null, undefined]) assert.equal(readPackSession(JSON.stringify({ ...valid, boxOpened }), history), null);
  for (const packSize of [0, 1, 2, 5, 20, 100, -10, 1.5, '10', null, {}, true]) assert.equal(readPackSession(JSON.stringify({ ...valid, packSize }), history), null);
  assert.equal(readPackSession(JSON.stringify({ ...valid, batchId: 'missing' }), history), null);
  assert.equal(readPackSession(JSON.stringify(state(box, 10, 2, false)), history), null);
  assert.equal(readPackSession(JSON.stringify(state(single, 10, 0, false)), history), null);
  assert.equal(readPackSession(JSON.stringify(state(single, 10, 1, true)), history), null);
  assert.equal(readPackSession(JSON.stringify(state(legacySingle, 10, 0, true)), history), null);
});

test('only one-, ten- or hundred-card receipts with complete unique card keys back presentation', () => {
  const saved = JSON.stringify(state(box, 10, 0, true));
  for (const malformed of [
    { ...box, count: 5, cards: box.cards.slice(0, 5) },
    { ...box, count: 20, cards: box.cards.slice(0, 20) },
    { ...box, cards: box.cards.slice(0, 99) },
    { ...box, cards: [...box.cards, box.cards[0]] },
    { ...box, cards: box.cards.map(() => box.cards[0]) },
    { ...box, cards: box.cards.map((card, i) => i ? card : { ...card, key: '' }) },
    { ...box, cards: box.cards.map((card, i) => i ? card : { ...card, cardId: '' }) },
  ]) {
    assert.equal(readPackSession(saved, [malformed]), null);
    assert.equal(createPackSession([malformed], malformed.cards), null);
  }
});

test('each settled ten-card pack advances one step and ten packs finish exactly one hundred cards', () => {
  let session = { ...createPackSession(history, box.cards), boxOpened: true };
  const seen = [];
  for (let opened = 0; opened < 10; opened++) {
    seen.push(...box.cards.slice(session.opened * session.packSize, (session.opened + 1) * session.packSize).map(card => card.key));
    const before = { ...session };
    const next = advancePackSession(session, box);
    assert.deepEqual(next, opened === 9 ? null : state(box, 10, opened + 1, true));
    assert.deepEqual(session, before);
    assert.notEqual(next, session);
    session = next;
  }
  assert.deepEqual(seen, box.cards.map(card => card.key));
  assert.equal(advancePackSession(createPackSession(history, single.cards), single), null);
  assert.equal(advancePackSession(createPackSession(history, legacySingle.cards), legacySingle), null);
  assert.equal(advancePackSession(state(box, 10), box), null);
  assert.equal(advancePackSession(state(legacySingle, 1), box), null);
  assert.equal(advancePackSession(state(box, 10, 10, true), box), null);
});

test('legacy ten-card boxes still finish in ten one-card steps', () => {
  let session = readPackSession(JSON.stringify({ batchId: legacyBox.id, opened: 7, boxOpened: true }), history);
  assert.deepEqual(advancePackSession(session, legacyBox), state(legacyBox, 1, 8, true));
  session = advancePackSession(advancePackSession(session, legacyBox), legacyBox);
  assert.deepEqual(session, state(legacyBox, 1, 9, true));
  assert.equal(advancePackSession(session, legacyBox), null);
});

test('presentation progress never changes cards, charges, refunds or receipts', () => {
  const frozen = structuredClone(history);
  for (const batch of frozen) {
    batch.cards.forEach(Object.freeze);
    Object.freeze(batch.cards);
    Object.freeze(batch);
  }
  Object.freeze(frozen);
  const before = JSON.stringify(frozen);
  const session = Object.freeze({ ...createPackSession(frozen, frozen[0].cards), boxOpened: true });
  assert.deepEqual(readPackSession(JSON.stringify(session), frozen), session);
  assert.equal(advancePackSession(session, frozen[0]).opened, 1);
  assert.equal(JSON.stringify(frozen), before);
});
