import type { Race } from '../data/types';

export type RaceWeekendState = 'current' | 'future' | 'past' | 'unknown';

/** Session timestamps take priority over the broad Friday–Sunday calendar dates. */
export function raceWeekendBounds(race: Race): { start: number; end: number } | undefined {
  const starts = race.sessions.map(session => Date.parse(session.startUtc)).filter(Number.isFinite);
  if (starts.length) {
    const ends = race.sessions.map(session => Date.parse(session.endUtc)).filter(Number.isFinite);
    return { start: Math.min(...starts), end: Math.max(...starts, ...ends) };
  }
  const startDate = race.startDate || race.endDate;
  const endDate = race.endDate || race.startDate;
  const start = Date.parse(startDate);
  // Date-only fallback includes the whole last day; snapshots already carry explicit UTC bounds.
  const end = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(endDate) ? `${endDate}T23:59:59.999Z` : endDate);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? { start, end } : undefined;
}

/** An entire race weekend remains current between practice, qualifying and race sessions. */
export function raceWeekendState(race: Race, now = Date.now()): RaceWeekendState {
  const bounds = raceWeekendBounds(race);
  if (!bounds) return 'unknown';
  if (now < bounds.start) return 'future';
  if (now > bounds.end) return 'past';
  return 'current';
}

export function raceCalendar(races: readonly Race[], now = Date.now()) {
  const rounds = [...races].sort((a, b) => a.round - b.round);
  const current = rounds.find(race => raceWeekendState(race, now) === 'current');
  const next = rounds.find(race => raceWeekendState(race, now) === 'future' && (!current || race.round > current.round));
  const focus = current ?? next;
  const index = focus ? rounds.indexOf(focus) : -1;
  const ordered = index < 0 ? rounds : [...rounds.slice(index), ...rounds.slice(0, index)];
  return { current, next, focus, ordered };
}

/** Keep explicit intent even when a year is still loading or does not contain that race. */
export function selectedCalendarRace(races: readonly Race[], selectedSlug: string, now = Date.now()): Race | undefined {
  const key = selectedSlug.trim().toLowerCase();
  if (key) return races.find(race => race.slug.toLowerCase() === key) ?? races.find(race => race.title.toLowerCase().includes(key));
  const calendar = raceCalendar(races, now);
  return calendar.focus ?? calendar.ordered.at(-1);
}
