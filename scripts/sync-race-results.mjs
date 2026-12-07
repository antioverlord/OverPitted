/** Refresh the bundled season's result tables without changing profile content. */
import { readFile, writeFile } from 'node:fs/promises';
import { fetchRaceSessionResults, SESSION_RESULTS_VERSION } from '../plugins/f1-fetch.mjs';

const path = new URL('../src/data/f1.json', import.meta.url);
const data = JSON.parse(await readFile(path, 'utf8'));
const cache = process.argv.includes('--cached');
const completed = [];
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < data.races.length) {
    const race = data.races[next++];
    const fetched = await fetchRaceSessionResults(data.season, race, { cache, existing: race.results, log: console.warn });
    race.results = fetched.results;
    race.resultSources = fetched.resultSources;
    race.resultHeaders = fetched.resultHeaders;
    race.resultNotes = fetched.resultNotes;
    race.resultsProvisional = fetched.resultsProvisional;
    race.raceResultCheckedAt = fetched.raceResultCheckedAt;
    race.raceResultIncomplete = fetched.raceResultIncomplete;
    race.resultsIncomplete = !fetched.complete;
    race.sprint ||= fetched.results.sprint.length > 0;
    completed.push(fetched.complete);
    console.log(`${data.season}/${race.slug}: ${JSON.stringify(Object.fromEntries(Object.entries(race.results).map(([key, rows]) => [key, rows.length])))}`);
  }
}));
data.resultsSyncedAt = new Date().toISOString();
if (completed.every(Boolean)) data.sessionResultsVersion = SESSION_RESULTS_VERSION;
else delete data.sessionResultsVersion;
await writeFile(path, JSON.stringify(data, null, 1) + '\n');
console.log(`Saved ${completed.filter(Boolean).length}/${data.races.length} complete rounds.`);
if (!completed.every(Boolean)) process.exitCode = 1;
