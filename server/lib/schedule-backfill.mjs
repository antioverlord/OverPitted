import snapshot from "./race-schedules.json" with { type: "json" };

/** 仅按赛季和确切赛站匹配，不用轮次猜测（取消/增补赛事会改变轮次）。 */
export function backfillSchedule(race, year) {
  const known = snapshot.seasons[year]?.find((r) => r.slug === race.slug);
  if (!known) return race;
  const byKey = new Map((race.sessions ?? []).filter((s) => Number.isFinite(Date.parse(s.startUtc))).map((s) => {
    const corrected = known.sessions.find((k) => k.name === s.name && Date.parse(k.startUtc) === Date.parse(s.startUtc));
    const session = corrected && corrected.key !== s.key ? { ...s, key: corrected.key, label: corrected.label, order: corrected.order } : s;
    return [session.key, session];
  }));
  for (const session of known.sessions) if (!byKey.has(session.key)) byKey.set(session.key, { ...session });
  const sessions = [...byKey.values()].sort((a,b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
  return {
    ...race, sessions, sprint: sessions.some((s) => s.key === "sprint"),
    startDate: race.startDate || known.startDate, endDate: race.endDate || known.endDate,
    city: race.city || known.city, country: race.country || known.country,
    image: race.image || known.image,
    title: !race.title || race.title === race.slug ? known.title : race.title,
    officialName: !race.officialName || race.officialName === race.slug ? known.officialName : race.officialName,
    tz: known.tz, scheduleSource: known.source,
  };
}
export function backfillSeason(data, year) {
  return { ...data, races: data.races.map((race) => backfillSchedule(race, year)) };
}
