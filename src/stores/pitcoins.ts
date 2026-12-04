export const INITIAL_PITCOINS = 10_000;
const LEGACY_INITIAL_PITCOINS = 1280;
// Keep the historical migration independent of the starting balance for new saves.
const LEGACY_MIGRATED_PITCOINS = 500;
const LEGACY_KEY = 'overpitted.coins';
const WALLET_KEY = 'overpitted.pitcoins.v1';
type WalletStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function writePitcoins(storage: WalletStorage, coins: number): void {
  // A single authoritative record keeps initial-balance migration idempotent.
  storage.setItem(WALLET_KEY, JSON.stringify({ coins }));
  storage.setItem(LEGACY_KEY, String(coins));
}

export function readPitcoins(storage: WalletStorage): number {
  const wallet = storage.getItem(WALLET_KEY);
  if (wallet !== null) {
    try {
      const { coins } = JSON.parse(wallet);
      if (typeof coins === 'number' && Number.isFinite(coins) && coins >= 0) return coins;
    } catch { /* Fall back to the already migrated compatibility value. */ }
    const saved = storage.getItem(LEGACY_KEY);
    return saved !== null && Number.isFinite(Number(saved)) ? Math.max(0, Number(saved)) : INITIAL_PITCOINS;
  }
  const saved = storage.getItem(LEGACY_KEY);
  const coins = saved !== null && Number.isFinite(Number(saved))
    ? Math.max(0, Number(saved) - LEGACY_INITIAL_PITCOINS + LEGACY_MIGRATED_PITCOINS)
    : INITIAL_PITCOINS;
  try { writePitcoins(storage, coins); } catch { /* Keep the balance usable when storage is read-only. */ }
  return coins;
}
