import { reactive } from 'vue';
import { teamIdentity } from '../../plugins/team-colors.mjs';
import type { Race, Session } from './types';

export type SeasonImageKind = 'driver' | 'team-car' | 'team-logo';
export interface ScheduleOverride { season: number; slug: string; startDate: string; endDate: string; tz: string; sessions: Session[] }
export interface ImageOverride { season: number; kind: SeasonImageKind; name: string; key: string; image: string }
export interface SeasonContent { revision: number; schedules: ScheduleOverride[]; images: ImageOverride[] }
export const contentOverrides = reactive({ revision: 0, schedules: [] as ScheduleOverride[], images: [] as ImageOverride[], server: '' });
const normal = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const contentImageKey = (kind: SeasonImageKind, name: string): string => kind === 'driver'
  ? ({ alexalbon: 'alexanderalbon', guanyuzhou: 'zhouguanyu' }[normal(name)] ?? normal(name))
  : teamIdentity(name);
export function contentImage(year: number, kind: SeasonImageKind, name: string): string {
  const key = contentImageKey(kind, name);
  const url = contentOverrides.images.find(item => item.season === year && item.kind === kind && item.key === key)?.image ?? '';
  return url.startsWith('/media/') ? contentOverrides.server + url : url;
}
export function applyScheduleOverrides(year: number, races: Race[]): Race[] {
  if (!contentOverrides.schedules.some(item => item.season === year)) return races;
  return races.map(race => {
    const change = contentOverrides.schedules.find(item => item.season === year && item.slug === race.slug);
    if (!change) return race;
    return { ...race, startDate: change.startDate, endDate: change.endDate, tz: change.tz,
      sessions: change.sessions.map(session => ({ ...session })),
      sprint: change.sessions.some(session => ['sprint', 'sprintQualifying', 'sprint-qualifying', 'sprint-qualifying-shootout'].includes(session.key)),
      scheduleIncomplete: false };
  });
}
