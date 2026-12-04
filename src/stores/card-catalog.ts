import { reactive, watch } from 'vue';
import builtin from '../data/topps-cards.json';
import type { CollectibleCard } from '../data/gacha';
import { api, online, initializeOnline } from './multiplayer';
import { isDesktop } from './runtime';

export type CatalogCard = CollectibleCard & { enabled?: boolean };
// The imported JSON also backs the offline pool. Never splice or edit that shared array.
const localCatalog = () => (builtin as CatalogCard[]).map(card => ({ ...card }));
export const CARDS = reactive<CatalogCard[]>(localCatalog());
let generation = 0;
export const activeCards = () => CARDS.filter(card => card.enabled !== false);

export function resolveServerImage(value?: string): string {
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return value;
  if (!/^\/(?:media\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)|cards\/topps\/[a-zA-Z0-9_-]+\.webp)$/.test(value)) return '';
  return value.startsWith('/media/') && online.server ? online.server + value : value;
}

export async function refreshCardCatalog(): Promise<void> {
  if (isDesktop && !online.server) await initializeOnline();
  if (isDesktop && !online.server) return;
  const current = ++generation, server = online.server;
  const result = await api<{ revision: number; cards: CatalogCard[] }>('/cards');
  if (current !== generation || server !== online.server) return;
  if (!Array.isArray(result.cards) || result.cards.length > 5000 || result.cards.some(card => !card || typeof card.id !== 'string' || !resolveServerImage(card.image))) throw new Error('服务器卡池信息不可用');
  const merged = new Map((builtin as CatalogCard[]).map(card => [card.id, { ...card, enabled: false }]));
  for (const card of result.cards) merged.set(card.id, { ...card, image: resolveServerImage(card.image), enabled: card.enabled !== false });
  CARDS.splice(0, CARDS.length, ...merged.values());
}

watch(() => online.server, () => { generation++; CARDS.splice(0, CARDS.length, ...localCatalog()); }, { flush: 'sync' });
