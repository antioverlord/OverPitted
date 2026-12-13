import type { DrawBatch, DrawnCard } from '../data/gacha';

/** Presentation progress only. The matching purchase receipt owns every card and charge. */
export interface PackSession {
  batchId: string;
  packSize: 1 | 10;
  opened: number;
  boxOpened: boolean;
}

function presentableBatch(batch: DrawBatch | undefined): batch is DrawBatch {
  return !!batch && typeof batch.id === 'string' && batch.id.length > 0
    && ([1, 10, 100] as number[]).includes(batch.count)
    && Array.isArray(batch.cards) && batch.cards.length === batch.count
    && batch.cards.every(card => !!card && typeof card.key === 'string' && card.key.length > 0
      && typeof card.cardId === 'string' && card.cardId.length > 0)
    && new Set(batch.cards.map(card => card.key)).size === batch.count;
}

function validSession(value: unknown, batch: DrawBatch): value is PackSession {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const session = value as PackSession;
  if (session.packSize !== 1 && session.packSize !== 10) return false;
  const packs = batch.count / session.packSize;
  return session.batchId === batch.id && Number.isInteger(session.opened)
    && (packs === 1 || packs === 10)
    && session.opened >= 0 && session.opened < packs
    && typeof session.boxOpened === 'boolean'
    && (packs !== 1 || session.boxOpened)
    && (session.opened === 0 || session.boxOpened);
}

/** Ignore stale or corrupt progress instead of inventing a purchase or additional cards. */
export function readPackSession(raw: string | null, history: readonly DrawBatch[]): PackSession | null {
  if (!raw) return null;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    const batch = history.find(item => item.id === (saved as PackSession).batchId);
    // Before ten-card packs, saved presentation progress counted individual cards.
    const normalized = { ...saved, packSize: Object.hasOwn(saved, 'packSize') ? (saved as PackSession).packSize : 1 };
    if (!presentableBatch(batch) || !validSession(normalized, batch)) return null;
    return { batchId: batch.id, packSize: normalized.packSize, opened: normalized.opened, boxOpened: normalized.boxOpened };
  } catch { return null; }
}

/** Match the confirmed response to its ordered receipt, including duplicate card identities. */
export function createPackSession(history: readonly DrawBatch[], cards: readonly DrawnCard[], packSize: 1 | 10 = 10): PackSession | null {
  if (packSize !== 1 && packSize !== 10) return null;
  const batch = history.find(item => presentableBatch(item) && item.cards.length === cards.length
    && item.cards.every((card, index) => card.key === cards[index]?.key && card.cardId === cards[index]?.cardId));
  if (!batch) return null;
  const size = batch.count === 1 ? 1 : packSize;
  const packs = batch.count / size;
  return packs === 1 || packs === 10 ? { batchId: batch.id, packSize: size, opened: 0, boxOpened: packs === 1 } : null;
}

/** Call once after the current pack settles. Completion removes resumable presentation state. */
export function advancePackSession(session: PackSession, batch: DrawBatch): PackSession | null {
  if (!presentableBatch(batch) || !validSession(session, batch) || !session.boxOpened) return null;
  const opened = session.opened + 1;
  return opened === batch.count / session.packSize ? null : { batchId: batch.id, packSize: session.packSize, opened, boxOpened: session.boxOpened };
}
