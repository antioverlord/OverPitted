import { reactive, watch } from 'vue';
import builtin from '../data/topps-cards.json';
import type { CollectibleCard } from '../data/gacha';
import { publicCardCatalog, online, initializeOnline } from './multiplayer';
import { isDesktop } from './runtime';

export type CatalogCard = CollectibleCard & { enabled?: boolean };
const MAX_CATALOG_CARDS = 100_000;
export const hasCardImage = (card?: Pick<CollectibleCard, 'image' | 'imageStatus'>) =>
  !!card && card.imageStatus !== 'missing' && typeof card.image === 'string' && !!card.image.trim();
// The imported JSON also backs the offline pool. Never splice or edit that shared array.
const localCatalog = () => (builtin as CatalogCard[]).map(card => ({ ...card, enabled: card.enabled !== false && hasCardImage(card) }));
export const CARDS = reactive<CatalogCard[]>(localCatalog());
function replaceCatalog(cards: CatalogCard[]) {
  // Avoid exceeding the JavaScript argument limit when loading the full checklist archive.
  CARDS.splice(0, CARDS.length);
  for (let offset = 0; offset < cards.length; offset += 1000) CARDS.push(...cards.slice(offset, offset + 1000));
}
let generation = 0;
let etag = '';
let refreshing: Promise<void> | undefined;
export const activeCards = () => CARDS.filter(card => card.enabled !== false && hasCardImage(card));

export function resolveServerImage(value?: string): string {
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return value;
  if (!/^\/(?:media\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)|cards\/topps\/[a-zA-Z0-9_-]+\.webp)$/.test(value)) return '';
  return value.startsWith('/media/') && online.server ? online.server + value : value;
}

export async function refreshCardCatalog(options: { afterMutation?: boolean } = {}): Promise<void> {
  if (isDesktop && !online.server) await initializeOnline();
  if (isDesktop && !online.server) return;
  const current = generation, server = online.server;
  if (refreshing) {
    if (!options.afterMutation) return refreshing;
    // A GET already in flight may predate the confirmed save or newly drawn card.
    // Drain it, then revalidate once; concurrent confirmations share the next GET.
    await refreshing.catch(() => {});
    if (current !== generation || server !== online.server) return;
    return refreshCardCatalog();
  }
  const request = (async () => {
    const response = await publicCardCatalog<{ revision: number; cards: CatalogCard[] }>(etag);
    if (current !== generation || server !== online.server || response.notModified) return;
    const result = response.data;
    if (!Array.isArray(result.cards) || result.cards.length > MAX_CATALOG_CARDS || result.cards.some(card => !card || typeof card.id !== 'string'
      || (card.imageStatus !== undefined && !['available', 'missing'].includes(card.imageStatus))
      || (typeof card.image !== 'string' || (!resolveServerImage(card.image) && !(card.imageStatus === 'missing' && card.image === ''))))) throw new Error('服务器卡池信息不可用');
    const merged = new Map((builtin as CatalogCard[]).map(card => [card.id, { ...card, enabled: false }]));
    for (const card of result.cards) merged.set(card.id, { ...card, image: card.imageStatus === 'missing' ? '' : resolveServerImage(card.image), enabled: card.enabled !== false && hasCardImage(card) });
    replaceCatalog([...merged.values()]);
    etag = response.etag;
  })().finally(() => { if (refreshing === request) refreshing = undefined; });
  refreshing = request;
  return request;
}

watch(() => online.server, () => { generation++; etag = ''; refreshing = undefined; replaceCatalog(localCatalog()); }, { flush: 'sync' });
