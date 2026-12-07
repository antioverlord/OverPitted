import { watch } from 'vue';
import { api, online, initializeOnline } from './multiplayer';
import { isDesktop } from './runtime';
import { contentOverrides, type SeasonContent } from '../data/content-overrides';

let generation = 0;
export function applySeasonContent(content: SeasonContent, server = online.server): void {
  if (!content || !Number.isSafeInteger(content.revision) || content.revision < 1 || !Array.isArray(content.schedules) || !Array.isArray(content.images)) throw new Error('服务器日程与图片信息不可用');
  if (server !== online.server || (contentOverrides.server === server && content.revision < contentOverrides.revision)) return;
  contentOverrides.revision = content.revision;
  contentOverrides.schedules = content.schedules;
  contentOverrides.images = content.images;
  contentOverrides.server = server;
}
export async function refreshSeasonContent(): Promise<void> {
  if (isDesktop && !online.server) await initializeOnline();
  if (isDesktop && !online.server) return;
  const current = ++generation, server = online.server;
  const value = await api<SeasonContent>('/season-content');
  if (current === generation && server === online.server) applySeasonContent(value, server);
}
watch(() => online.server, () => {
  generation++;
  contentOverrides.revision = 0; contentOverrides.schedules = []; contentOverrides.images = []; contentOverrides.server = online.server;
}, { flush: 'sync' });
if (typeof window !== 'undefined') window.addEventListener('online', () => { void refreshSeasonContent().catch(() => {}); });
