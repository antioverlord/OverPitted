import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkF1, fetchF1, fetchRaceClassification, fetchRaceSessionResults, fetchSeason, SESSION_RESULTS_VERSION } from '../plugins/f1-fetch.mjs';

const table = (head, cells) => `<table><thead><tr>${head.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody><tr>${cells.map(x => `<td>${x}</td>`).join('')}</tr></tbody></table>`;
const result = table(['Pos', 'No', 'Driver', 'Team', 'Time', 'Pts'], ['1', '44', 'Lewis HamiltonHAM', 'Mercedes', '1:20:00.000', '25']);
const qualifying = table(['Pos', 'No', 'Driver', 'Team', 'Q1', 'Q2', 'Q3'], ['1', '44', 'Lewis HamiltonHAM', 'Mercedes', '1:20.100', '1:19.100', '1:18.100']);
const base = 'https://www.formula1.com/en/results/2023/races/1207/azerbaijan/';
const race = { raceId: 1207, slug: 'azerbaijan' };
const links = ['qualifying', 'sprint-results', 'sprint-qualifying'].map(k => `<a href="${base}${k}">${k}</a>`).join('');

test('discovers qualifying and both sprint sessions from the race page, not the season index', async () => {
  const seen = [];
  const { results, complete } = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => {
    seen.push(url);
    return url.endsWith('race-result') ? result + links + '<a href="/en/results/2024/races/999/other/qualifying">Other year</a>' : url.endsWith('sprint-results') ? result : qualifying;
  } });
  assert.equal(complete, true);
  assert.equal(seen.length, 4);
  assert.equal(results.qualifying[0].q3, '1:18.100');
  assert.equal(results.sprintQualifying[0].q1, '1:20.100');
  assert.equal(results.sprint[0].points, '25');
});
test('old cache is supplemented without losing existing results; failures remain retryable', async () => {
  const existing = { race: [{ driver: 'Saved', pos: '1' }], sprint: [{ driver: 'Saved sprint', pos: '2' }] };
  const first = await fetchRaceSessionResults(2023, race, { existing, fetchHtml: async url => {
    if (url.endsWith('race-result')) return links;
    if (url.endsWith('sprint-qualifying')) throw Error('offline');
    return qualifying;
  } });
  assert.equal(first.complete, false);
  assert.deepEqual(first.results.race, existing.race);
  assert.deepEqual(first.results.sprint, existing.sprint);
  assert.equal(first.results.qualifying.length, 1);
  const seen = [];
  const second = await fetchRaceSessionResults(2023, { ...race, resultHeaders: first.resultHeaders }, { existing: first.results, fetchHtml: async url => {
    seen.push(url); return url.endsWith('race-result') ? result + links : qualifying;
  } });
  assert.equal(second.complete, true);
  assert.deepEqual(seen, [base + 'race-result', base + 'sprint-qualifying']);
});
test('cancelled rounds do not invent results; historical single-session times are retained', async () => {
  const cancelled = await fetchRaceSessionResults(2023, race, { fetchHtml: async () => '<table><tbody><tr><td>No results available</td></tr></tbody></table>' });
  assert.equal(cancelled.results.race.length, 0);
  assert.equal(cancelled.complete, true);
  const interrupted = await fetchRaceSessionResults(2023, race, { fetchHtml: async () => '<main>Temporarily unavailable</main>' });
  assert.equal(interrupted.complete, false);
  const old = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => url.endsWith('race-result') ? result + `<a href="${base}qualifying/0">Qualifying</a>` : table(['Pos', 'Driver', 'Team', 'Time'], ['1', 'Driver A', 'Team A', '1:22.340']) });
  assert.equal(old.results.qualifying[0].time, '1:22.340');
  assert.equal(old.results.qualifying[0].q1, '');
  assert.equal(old.resultSources.qualifying, base + 'qualifying/0');
  assert.deepEqual(old.resultHeaders.qualifying, ['Pos', 'Driver', 'Team', 'Time']);
});

test('discovers official practice/1–3 links and grid tables without inventing sprint practices', async () => {
  const sessions = ['practice/1', 'practice/2', 'practice/3', 'starting-grid', 'sprint-grid'];
  const practice = table(['Pos.', 'No.', 'Driver', 'Team', 'Time / Gap', 'Laps'], ['2', '44', 'Lewis HamiltonHAM', 'Mercedes', '+0.469s', '30']);
  const grid = table(['Pos.', 'No.', 'Driver', 'Team', 'Time'], ['5', '44', 'Lewis HamiltonHAM', 'Mercedes', '1:19.478']);
  const seen = [];
  const all = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => {
    seen.push(url);
    if (url.endsWith('race-result')) return result + sessions.map(key => `<a href="${base}${key}">Session</a>`).join('');
    return url.includes('practice/') ? practice : grid;
  } });
  assert.equal(all.complete, true);
  assert.equal(all.results.practice1[0].laps, '30');
  assert.equal(all.results.practice2[0].time, '+0.469s');
  assert.equal(all.results.practice3[0].points, '');
  assert.deepEqual(all.results.practice, all.results.practice1);
  assert.equal(all.results.startingGrid[0].pos, '5');
  assert.equal(all.results.sprintStartingGrid[0].time, '1:19.478');
  assert.equal(seen.length, 6);

  const sprint = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => url.endsWith('race-result')
    ? result + `<a href="${base}practice/1">Practice 1</a><a href="${base}sprint-grid">Sprint Grid</a>` : practice });
  assert.equal(sprint.results.practice1.length, 1);
  assert.deepEqual(sprint.results.practice2, []);
  assert.deepEqual(sprint.results.practice3, []);
});

test('fastest laps preserve every driver and distinguish duration from local time of day', async () => {
  const fastest = table(['Pos.', 'No.', 'Driver', 'Team', 'Lap', 'Time of Day', 'Time', 'Avg. Speed'], ['1', '3', 'Max VerstappenVER', 'Red Bull Racing', '43', '16:06:43', '1:22.091', '231.460']);
  const row = fastest.match(/<tr><td>.*<\/tr>/)[0];
  const fullGrid = fastest.replace(row, Array.from({ length: 22 }, (_, i) => row.replace('<td>1</td>', `<td>${i + 1}</td>`)).join(''));
  const { results, resultHeaders } = await fetchRaceSessionResults(2026, {raceId:1279, slug:'australia'}, { fetchHtml: async url => url.endsWith('race-result')
    ? result + '<a href="/en/results/2026/races/1279/australia/fastest-laps">Fastest Laps</a>' : fullGrid });
  assert.equal(results.fastestLaps.length, 22, 'the field is not capped at the historic 20-car grid');
  assert.equal(results.fastestLaps[0].time, '1:22.091');
  assert.equal(results.fastestLaps[0].timeOfDay, '16:06:43');
  assert.equal(results.fastestLaps[0].lap, '43');
  assert.equal(results.fastestLaps[0].laps, '');
  assert.equal(results.fastestLaps[0].avgSpeed, '231.460');
  assert.equal(results.fastestLaps.at(-1).pos, '22');
  assert.deepEqual(resultHeaders.fastestLaps, ['Pos.', 'No.', 'Driver', 'Team', 'Lap', 'Time of Day', 'Time', 'Avg. Speed']);
});

test('pit-stop summary keeps repeated stops, durations and totals without treating stops as positions', async () => {
  const pit = table(['Stops', 'No.', 'Driver', 'Team', 'Lap', 'Time of Day', 'Time', 'Total'], ['1', '43', 'Franco ColapintoCOL', 'Alpine', '9', '15:16:40', '27.733', '27.733']);
  const second = '<tr><td>2</td><td>43</td><td>Franco ColapintoCOL</td><td>Alpine</td><td>38</td><td>15:58:40</td><td>18.267</td><td>46.000</td></tr>';
  const { results } = await fetchRaceSessionResults(2023, race, { fetchHtml: async url => url.endsWith('race-result')
    ? result + `<a href="${base}pit-stop-summary">Pit Stops</a>` : pit.replace('</tbody>', second + '</tbody>') });
  assert.equal(results.pitStops.length, 2);
  assert.equal(results.pitStops[0].pos, '');
  assert.equal(results.pitStops[0].stops, '1');
  assert.equal(results.pitStops[0].lap, '9');
  assert.equal(results.pitStops[0].timeOfDay, '15:16:40');
  assert.equal(results.pitStops[0].time, '27.733');
  assert.equal(results.pitStops[1].stops, '2');
  assert.equal(results.pitStops[1].total, '46.000');
});

test('version-one disk caches gain supplemental tables and persist the upgraded result schema', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-results-upgrade-'));
  const previous = process.env.OVP_CACHE_DIR;
  process.env.OVP_CACHE_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.OVP_CACHE_DIR;
    else process.env.OVP_CACHE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'season'));
  const cachedRace = {raceId:42, slug:'historic-test', sessions:[], results:{race:[{driver:'Saved',pos:'1'}],qualifying:[{driver:'Saved pole',pos:'1'}],sprint:[],sprintQualifying:[],practice:[]}};
  writeFileSync(join(directory, 'season/1952.json'), JSON.stringify({ at:Date.now(), data:{year:1952, sessionResultsVersion:1, races:[cachedRace],standings:{drivers:[],teams:[]}}}));
  const historicBase = 'https://www.formula1.com/en/results/1952/races/42/historic-test/';
  const seen = [];
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url);
    if (url.endsWith('race-result')) return new Response(result.replace('Lewis HamiltonHAM', 'Saved') + `<a href="${historicBase}qualifying">Qualifying</a><a href="${historicBase}starting-grid">Grid</a><a href="${historicBase}fastest-laps">Fastest</a>`);
    return new Response(table(['Pos.', 'Driver', 'Team', 'Time'], ['1','Historic Driver','Historic Team','1:50.100']));
  });
  const upgraded = await fetchSeason(1952);
  assert.equal(upgraded.races[0].results.race[0].driver, 'Saved');
  assert.equal(upgraded.races[0].results.qualifying[0].driver, 'Saved pole');
  assert.equal(upgraded.races[0].results.fastestLaps[0].time, '1:50.100');
  assert.equal(upgraded.races[0].results.startingGrid.length, 1);
  assert.equal(upgraded.sessionResultsVersion, SESSION_RESULTS_VERSION);
  assert.deepEqual(seen, [historicBase+'race-result',historicBase+'qualifying',historicBase+'starting-grid',historicBase+'fastest-laps']);
  assert.deepEqual(upgraded.races[0].resultHeaders.fastestLaps, ['Pos.', 'Driver', 'Team', 'Time']);
  assert.equal(JSON.parse(readFileSync(join(directory, 'season/1952.json'), 'utf8')).data.sessionResultsVersion, SESSION_RESULTS_VERSION);
});

test('stale current-season HTML refreshes while settled historical result HTML stays cached', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-results-freshness-'));
  const previous = process.env.OVP_CACHE_DIR;
  process.env.OVP_CACHE_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.OVP_CACHE_DIR;
    else process.env.OVP_CACHE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'f1'));
  const year = new Date().getFullYear();
  const currentUrl = `https://www.formula1.com/en/results/${year}/races/42/freshness-test/race-result`;
  const historicUrl = 'https://www.formula1.com/en/results/1950/races/42/freshness-test/race-result';
  for (const url of [currentUrl, historicUrl]) {
    const file = join(directory, 'f1', createHash('sha1').update(url).digest('hex').slice(0, 16) + '.html');
    writeFileSync(file, url === currentUrl ? '<main>No results yet</main>' : result);
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(file, old, old);
  }
  const seen = [];
  t.mock.method(globalThis, 'fetch', async url => { seen.push(url); return new Response(result); });
  const current = await fetchRaceSessionResults(year, {raceId:42,slug:'freshness-test'});
  const historic = await fetchRaceSessionResults(1950, {raceId:42,slug:'freshness-test'});
  assert.equal(current.results.race.length, 1);
  assert.equal(historic.results.race.length, 1);
  assert.deepEqual(seen, [currentUrl]);
});

test('partial season caches retry immediately and replace an empty cached HTML response', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-results-retry-'));
  const previous = process.env.OVP_CACHE_DIR;
  process.env.OVP_CACHE_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.OVP_CACHE_DIR;
    else process.env.OVP_CACHE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  mkdirSync(join(directory, 'season'));
  const historicBase = 'https://www.formula1.com/en/results/1953/races/43/retry-test/';
  writeFileSync(join(directory, 'season/1953.json'), JSON.stringify({ at:Date.now(), data:{year:1953,sessionResultsVersion:1,races:[{raceId:43,slug:'retry-test',sessions:[],results:{race:[{driver:'Saved',pos:'1'}]}}],standings:{drivers:[],teams:[]}}}));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('race-result')) return new Response(result + `<a href="${historicBase}fastest-laps">Fastest Laps</a>`);
    attempts++;
    return new Response(attempts === 1 ? '<main>Temporarily unavailable</main>' : table(['Pos.', 'Driver', 'Time'], ['1','Recovered Driver','1:20.100']));
  });
  const partial = await fetchSeason(1953);
  assert.equal(partial.races[0].resultsIncomplete, true);
  assert.notEqual(partial.sessionResultsVersion, SESSION_RESULTS_VERSION);
  const retried = await fetchSeason(1953);
  assert.equal(retried.races[0].resultsIncomplete, false);
  assert.equal(retried.sessionResultsVersion, SESSION_RESULTS_VERSION);
  assert.equal(retried.races[0].results.fastestLaps[0].driver, 'Recovered Driver');
  assert.equal(attempts, 2);
  const html = join(directory, 'f1', createHash('sha1').update(historicBase + 'fastest-laps').digest('hex').slice(0,16) + '.html');
  assert.match(readFileSync(html, 'utf8'), /Recovered Driver/);
});

test('2021–22 Sprint Qualifying legacy links describe a race, while 2023 Shootout describes qualifying', async () => {
  for (const year of [2021, 2022, 2023, 2024]) {
    const prefix = `https://www.formula1.com/en/results/${year}/races/42/sprint-test/`;
    const old = year < 2023;
    const fetched = await fetchRaceSessionResults(year, {raceId:42,slug:'sprint-test'}, { fetchHtml: async url => {
      if (url.endsWith('race-result')) return result + `<a href="${prefix}sprint-qualifying">${old ? 'Sprint Qualifying' : 'Sprint Shootout'}</a>`;
      return old ? result : qualifying;
    } });
    assert.equal(fetched.results.sprint.length, old ? 1 : 0);
    assert.equal(fetched.results.sprintQualifying.length, old ? 0 : 1);
    assert.equal(fetched.resultSources[old ? 'sprint' : 'sprintQualifying'], prefix + 'sprint-qualifying');
    if (old) assert.equal(fetched.resultSources.sprintQualifying, undefined);
  }
  const prefix = 'https://www.formula1.com/en/results/2023/races/42/sprint-test/';
  const shootout = await fetchRaceSessionResults(2023, {raceId:42,slug:'sprint-test'}, { fetchHtml: async url => url.endsWith('race-result')
    ? result + `<a href="${prefix}sprint-shootout">Sprint Shootout</a>` : qualifying });
  assert.equal(shootout.resultSources.sprintQualifying, prefix + 'sprint-shootout');
  assert.equal(shootout.results.sprintQualifying[0].q3, '1:18.100');
});

test('older incorrectly classified sprint caches are corrected without losing race rows', async () => {
  const prefix = 'https://www.formula1.com/en/results/2021/races/42/sprint-test/';
  const fetched = await fetchRaceSessionResults(2021, {raceId:42,slug:'sprint-test',resultSources:{sprintQualifying:prefix+'sprint-qualifying'}}, {
    existing:{race:[{driver:'Saved race winner',laps:'52',points:'25'}],sprintQualifying:[{driver:'Saved sprint winner',laps:'17',points:'3'}]},
    fetchHtml:async () => result + `<a href="${prefix}sprint-results">Sprint</a>`,
  });
  assert.equal(fetched.results.sprint[0].driver, 'Saved sprint winner');
  assert.deepEqual(fetched.results.sprintQualifying, []);
  assert.equal(fetched.resultSources.sprint, prefix + 'sprint-results');
  assert.equal(fetched.resultSources.sprintQualifying, undefined);
});

test('historical fourth practice, warm-up and separate qualifying sessions preserve their distinct tables and URLs', async () => {
  const prefix = 'https://www.formula1.com/en/results/2005/races/42/historic-sessions/';
  const sessions = {'practice/0':'warmup','practice/4':'practice4','qualifying/0':'qualifying','qualifying/1':'qualifying1','qualifying/2':'qualifying2'};
  const fetched = await fetchRaceSessionResults(2005, {raceId:42,slug:'historic-sessions'}, {fetchHtml:async url => {
    if (url.endsWith('race-result')) return result + Object.keys(sessions).map(path=>`<a href="${prefix}${path}">${path}</a>`).join('');
    const path = url.slice(prefix.length);
    return table(['Pos.', 'Driver', 'Team', 'Time / Gap', 'Laps'], ['1', sessions[path]+' Driver', 'Historic Team', '1:22.300', '12']);
  }});
  assert.equal(fetched.complete, true);
  for (const [path, key] of Object.entries(sessions)) {
    assert.equal(fetched.results[key][0].driver, key+' Driver');
    assert.equal(fetched.resultSources[key], prefix+path);
    assert.equal(fetched.results[key][0].time, '1:22.300');
  }
  assert.equal(fetched.results.warmup[0].laps, '12');
});

function isolatedCache(t, label) {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-' + label + '-'));
  const previous = process.env.OVP_CACHE_DIR;
  process.env.OVP_CACHE_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.OVP_CACHE_DIR;
    else process.env.OVP_CACHE_DIR = previous;
    rmSync(directory, {recursive:true,force:true});
  });
  mkdirSync(join(directory, 'season'));
  return directory;
}

async function completedRound(year, raceId = 42, slug = 'finished-test') {
  const prefix = `https://www.formula1.com/en/results/${year}/races/${raceId}/${slug}/`;
  const fetched = await fetchRaceSessionResults(year, {raceId,slug}, {fetchHtml:async url => url.endsWith('race-result')
    ? result + `<a href="${prefix}qualifying">Qualifying</a>` : qualifying});
  return {raceId,slug,round:1,sessions:[{key:'race',startUtc:new Date(Date.now()-2*86400000).toISOString(),endUtc:new Date(Date.now()-86400000).toISOString()}],results:fetched.results,resultSources:fetched.resultSources,resultHeaders:fetched.resultHeaders,resultsIncomplete:false,sessionResultsVersion:SESSION_RESULTS_VERSION,resultsCheckedAt:new Date().toISOString()};
}

test('completed current-year rounds and schedules survive expiry and a backend restart; explicit refresh still replaces them', async t => {
  const directory = isolatedCache(t, 'settled');
  const year = new Date().getFullYear();
  const finished = await completedRound(year);
  const data = {year,races:[finished],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[{name:'Winner'}],teams:[{team:'Winner team'}]},standingsCheckedAt:new Date().toISOString(),standingsIncomplete:false};
  const file = join(directory, 'season', `${year}.json`);
  writeFileSync(file, JSON.stringify({at:Date.now()-86400000,data}));
  const seen = [];
  const prefix = `https://www.formula1.com/en/results/${year}/races/42/finished-test/`;
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url);
    if (url.endsWith('/races')) return new Response(`<a href="${prefix}race-result">Finished</a>`);
    if (url.endsWith('race-result')) return new Response(result.replace('Lewis Hamilton', 'Refreshed Winner') + `<a href="${prefix}qualifying">Qualifying</a>`);
    return new Response(qualifying);
  });
  assert.equal((await fetchSeason(year)).races[0].results.race[0].driver, 'Lewis Hamilton');
  const restarted = await import('../plugins/f1-fetch.mjs?restart=settled');
  assert.equal((await restarted.fetchSeason(year)).races[0].sessions[0].endUtc, finished.sessions[0].endUtc);
  assert.equal(seen.length, 0, 'same-year final data must not expire or need a first-start network fetch');
  const updated = await restarted.fetchSeason(year, {force:true});
  assert.equal(updated.races[0].results.race[0].driver, 'Refreshed Winner');
  assert.ok(seen.includes(prefix + 'race-result'));
  assert.ok(seen.includes(prefix + 'qualifying'));
  assert.ok(seen.some(url => url.includes('/en/racing/')), 'manual sync also refreshes the schedule');
  const count = seen.length;
  const restartedAgain = await import('../plugins/f1-fetch.mjs?restart=settled-again');
  assert.equal((await restartedAgain.fetchSeason(year)).races[0].results.race[0].driver, 'Refreshed Winner');
  assert.equal(seen.length, count, 'manual refresh is saved durably');
});

test('a live season refreshes pending rounds after TTL without refetching finished rounds or their schedules', async t => {
  const directory = isolatedCache(t, 'active');
  const year = new Date().getFullYear();
  const finished = await completedRound(year);
  const upcoming = {raceId:43,slug:'upcoming-test',sessions:[{key:'race',endUtc:new Date(Date.now()+86400000).toISOString()}],results:{race:[]},resultsIncomplete:false,sessionResultsVersion:SESSION_RESULTS_VERSION};
  const data = {year,races:[finished,upcoming],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[],teams:[]}};
  writeFileSync(join(directory, 'season', `${year}.json`),JSON.stringify({at:Date.now()-86400000,data}));
  const seen = [];
  const upcomingPrefix = `https://www.formula1.com/en/results/${year}/races/43/upcoming-test/`;
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url);
    if (url.endsWith('/races')) return new Response(`<a href="/en/results/${year}/races/42/finished-test/race-result">Final</a><a href="${upcomingPrefix}race-result">Upcoming</a>`);
    if (url.endsWith('race-result')) return new Response('<h1>Race Result</h1>No results available');
    return new Response('<main>No results available</main>');
  });
  await fetchSeason(year);
  assert.ok(seen.includes(upcomingPrefix+'race-result'));
  assert.equal(seen.some(url => /finished-test\//.test(url) || /racing\/\d+\/finished-test/.test(url)), false);
  const count = seen.length;
  await fetchSeason(year);
  assert.equal(seen.length, count, 'pending rounds reuse their short TTL');
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 10 * 60 * 1000);
  await fetchSeason(year);
  assert.equal(seen.filter(url => url === upcomingPrefix+'race-result').length, 2);
  assert.equal(seen.some(url => url.includes('/finished-test')), false);
});

test('an ended date and schema marker cannot freeze missing result headers', async t => {
  const directory = isolatedCache(t, 'missing-headers');
  const year = new Date().getFullYear();
  const finished = await completedRound(year);
  delete finished.resultHeaders.qualifying;
  writeFileSync(join(directory,'season',`${year}.json`),JSON.stringify({at:Date.now()-86400000,data:{year,races:[finished],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[],teams:[]}}}));
  const seen=[];
  const prefix=`https://www.formula1.com/en/results/${year}/races/42/finished-test/`;
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    return new Response(url.endsWith('race-result') ? result+`<a href="${prefix}qualifying">Qualifying</a>` : qualifying);
  });
  const repaired=await fetchSeason(year);
  assert.ok(seen.includes(prefix+'qualifying'));
  assert.deepEqual(repaired.races[0].resultHeaders.qualifying,['Pos','No','Driver','Team','Q1','Q2','Q3']);
  const count=seen.length;
  await fetchSeason(year);
  assert.equal(seen.length,count);
});

test('current-data startup uses the complete bundled snapshot and a persisted restart without any network requests', async t => {
  const directory=isolatedCache(t,'current-data');
  const snapshot=JSON.parse(readFileSync(new URL('../src/data/f1.json',import.meta.url),'utf8'));
  const latestEnd=Math.max(...snapshot.races.flatMap(r=>r.sessions.map(s=>Date.parse(s.endUtc))));
  const now=Date.now();
  t.mock.method(Date,'now',()=>Math.max(now,latestEnd+86400000));
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{seen.push(url);throw Error('No network expected');});
  const first=await fetchF1();
  assert.equal(first.races.length,snapshot.races.length);
  assert.equal(seen.length,0);
  assert.ok(readFileSync(join(directory,'data',`${snapshot.season}.json`),'utf8').includes('resultHeaders'));
  const restarted=await import('../plugins/f1-fetch.mjs?restart=current-data');
  const second=await restarted.fetchF1();
  assert.equal(second.races.at(-1).results.race.length,snapshot.races.at(-1).results.race.length);
  assert.equal(seen.length,0);
});

test('failed forced result refresh preserves old rows but cannot mark them final', async () => {
  const year=new Date().getFullYear();
  const saved=await completedRound(year);
  const failed=await fetchRaceSessionResults(year,saved,{force:true,fetchHtml:async()=>'<h1>Race Result</h1><p>No results available</p>'});
  assert.equal(failed.complete,false);
  assert.deepEqual(failed.results.race,saved.results.race);
});

test('crossing the race end time requires a final read of tables previously captured during the race', async () => {
  const year=new Date().getFullYear();
  const saved=await completedRound(year);
  saved.resultsCheckedAt=new Date(Date.parse(saved.sessions[0].endUtc)-60000).toISOString();
  saved.results.qualifying[0].q3='PRELIMINARY';
  const prefix=`https://www.formula1.com/en/results/${year}/races/42/finished-test/`;
  const seen=[];
  const fetched=await fetchRaceSessionResults(year,saved,{fetchHtml:async url=>{
    seen.push(url);
    return url.endsWith('race-result') ? result+`<a href="${prefix}qualifying">Qualifying</a>` : qualifying;
  }});
  assert.equal(fetched.results.qualifying[0].q3,'1:18.100');
  assert.deepEqual(seen,[prefix+'race-result',prefix+'qualifying']);
});

test('failed final standings stay retryable while completed race pages are never re-fetched', async t => {
  const directory=isolatedCache(t,'standings-final');
  const year=new Date().getFullYear();
  const finished=await completedRound(year);
  const data={year,races:[finished],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[{name:'Old standings'}],teams:[{team:'Old team'}]},standingsCheckedAt:new Date(Date.parse(finished.sessions[0].endUtc)-60000).toISOString()};
  writeFileSync(join(directory,'season',`${year}.json`),JSON.stringify({at:Date.now()-86400000,data}));
  const seen=[];
  let available=false;
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    assert.match(url,/\/(drivers|team)$/);
    if(!available)return new Response('<main>Temporarily unavailable</main>');
    return new Response(url.endsWith('/drivers') ? table(['Pos','Driver','Nationality','Team','Points'],['1','Final WinnerWIN','GBR','Final Team','400']) : table(['Pos','Team','Points'],['1','Final Team','800']));
  });
  const failed=await fetchSeason(year);
  assert.equal(failed.standingsIncomplete,true);
  assert.equal(failed.standings.drivers[0].name,'Old standings');
  available=true;
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+10*60000);
  const updated=await fetchSeason(year);
  assert.equal(updated.standingsIncomplete,false);
  assert.equal(updated.standings.drivers[0].name,'Final Winner');
  const count=seen.length;
  const restarted=await import('../plugins/f1-fetch.mjs?restart=final-standings');
  await restarted.fetchSeason(year);
  assert.equal(seen.length,count);
});

test('an ordinary season read waits for an already running forced refresh', async t => {
  const directory=isolatedCache(t,'concurrent');
  const year=new Date().getFullYear();
  const finished=await completedRound(year);
  const upcoming={raceId:43,slug:'pending-lock',sessions:[{key:'race',endUtc:new Date(Date.now()+86400000).toISOString()}],results:{race:[]}};
  writeFileSync(join(directory,'season',`${year}.json`),JSON.stringify({at:0,data:{year,races:[finished,upcoming],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[],teams:[]}}}));
  const prefix=`https://www.formula1.com/en/results/${year}/races/42/finished-test/`;
  let release;
  let entered;
  const firstEntered=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  let indexes=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/races')) {
      indexes++;
      if(indexes===1){entered();await gate;}
      return new Response(`<a href="${prefix}race-result">Final</a>`);
    }
    if(url.endsWith('race-result'))return new Response(result.replace('Lewis Hamilton','Forced Winner'));
    return new Response(qualifying);
  });
  const forced=fetchSeason(year,{force:true});
  await firstEntered;
  const normal=fetchSeason(year);
  release();
  const [a,b]=await Promise.all([forced,normal]);
  assert.equal(a.races[0].results.race[0].driver,'Forced Winner');
  assert.equal(b.races[0].results.race[0].driver,'Forced Winner');
  assert.equal(indexes,1,'normal request waits and sees the forced payload');
  const latest=JSON.parse(readFileSync(join(directory,'season',`${year}.json`),'utf8'));
  assert.equal(latest.data.races[0].results.race[0].driver,'Forced Winner');
});

test('a forced season refresh waits for an already running ordinary fetch and persists last', async t => {
  const directory=isolatedCache(t,'normal-first');
  const year=new Date().getFullYear();
  const race={raceId:42,slug:'lock-test',sessions:[],results:{race:[]}};
  writeFileSync(join(directory,'season',`${year}.json`),JSON.stringify({at:0,data:{year,races:[race],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[],teams:[]}}}));
  let release;
  let entered;
  const enteredPromise=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  let indexes=0;
  const prefix=`https://www.formula1.com/en/results/${year}/races/42/lock-test/`;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/races')){
      indexes++;
      if(indexes===1){entered();await gate;}
      return new Response(`<a href="${prefix}race-result">Round</a>`);
    }
    if(url.endsWith('race-result'))return new Response(result.replace('Lewis Hamilton',indexes===1?'Normal Winner':'Manual Winner'));
    return new Response(qualifying);
  });
  const normal=fetchSeason(year);
  await enteredPromise;
  const forced=fetchSeason(year,{force:true});
  release();
  const [a,b]=await Promise.all([normal,forced]);
  assert.equal(a.races[0].results.race[0].driver,'Normal Winner');
  assert.equal(b.races[0].results.race[0].driver,'Manual Winner');
  assert.equal(JSON.parse(readFileSync(join(directory,'season',`${year}.json`),'utf8')).data.races[0].results.race[0].driver,'Manual Winner');
});

test('direct first-time season loading uses bundled final results without needing fetchF1 to initialize it', async t => {
  isolatedCache(t,'direct-bundle');
  const snapshot=JSON.parse(readFileSync(new URL('../src/data/f1.json',import.meta.url),'utf8'));
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{seen.push(url);throw Error('No requests expected');});
  const data=await fetchSeason(snapshot.season);
  assert.equal(data.races.length,23);
  assert.ok(data.races.every(r=>r.resultsCheckedAt));
  assert.deepEqual(seen,[]);
});

test('manual full sync and season reads share one season-write queue', async t => {
  isolatedCache(t,'full-sync-lock');
  const year=2026;
  const prefix=`https://www.formula1.com/en/results/${year}/races/1279/australia/`;
  let release;
  let entered;
  const enteredPromise=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    if(url.includes('sitemap')){entered();await gate;return new Response('<urlset></urlset>');}
    if(url.endsWith('/races'))return new Response(`<a href="${prefix}race-result">Australia</a>`);
    if(url.endsWith('race-result'))return new Response(result.replace('Lewis Hamilton','Manual Winner'));
    if(url.endsWith('/drivers'))return new Response(table(['Pos','Driver','Nationality','Team','Points'],['1','Manual WinnerWIN','GBR','Mercedes','400']));
    if(url.endsWith('/team'))return new Response(table(['Pos','Team','Points'],['1','Mercedes','800']));
    return new Response('<main>Schedule temporarily unavailable</main>');
  });
  const manual=fetchF1({force:true});
  await enteredPromise;
  const season=fetchSeason(year);
  release();
  const [full,justSeason]=await Promise.all([manual,season]);
  assert.equal(full.races[0].results.race[0].driver,'Manual Winner');
  assert.equal(justSeason.races[0].results.race[0].driver,'Manual Winner');
  assert.equal(seen.filter(url=>url.endsWith('race-result')).length,1);
  assert.ok(full.drivers.length>0,'failed sitemap/profile update retains saved introductions');
  assert.ok(full.races[0].sessions.length>0,'failed timetable update retains the saved schedule');
});

async function checkFixture(t) {
  const directory=isolatedCache(t,'light-check');
  const year=2026;
  const races=await Promise.all([completedRound(year,42,'first-test'),completedRound(year,43,'second-test')]);
  races.forEach((race,i)=>{
    race.round=i+1;
    race.startDate=`2026-03-${i===0?'06':'13'}T00:00:00.000Z`;
    race.endDate=`2026-03-${i===0?'08':'15'}T23:59:59.999Z`;
    race.sessions=[{key:'race',startUtc:race.endDate.replace('23:59:59.999','13:00:00.000'),endUtc:race.endDate.replace('23:59:59.999','15:00:00.000')}];
    Object.assign(race,{tz:'UTC',title:race.slug,officialName:race.slug,city:'',country:'',image:'',sprint:false});
    race.results.race[0].laps='58';
    race.results.race[0].cells.splice(4,0,'58');
    race.resultHeaders.race.splice(4,0,'Laps');
  });
  const standings={drivers:[{pos:'1',name:'Lewis Hamilton',code:'HAM',nationality:'GBR',team:'Mercedes',points:'400'}],teams:[{pos:'1',team:'Mercedes',points:'800'}]};
  const data={season:year,syncedAt:new Date().toISOString(),resultsSyncedAt:new Date().toISOString(),races,standings,standingsCheckedAt:new Date().toISOString(),standingsIncomplete:false,sessionResultsVersion:SESSION_RESULTS_VERSION,drivers:[],teams:[],teamColors:{},teamLogos:{},teamAccents:{},source:{}};
  mkdirSync(join(directory,'data'));
  writeFileSync(join(directory,'data',`${year}.json`),JSON.stringify({at:Date.now(),data}));
  const index=(winner='Lewis HamiltonHAM')=>'<table><thead><tr>'+['Grand Prix','Date','Winner','Team','Laps','Time'].map(v=>`<th>${v}</th>`).join('')+'</tr></thead><tbody>'+races.map((r,i)=>`<tr><td><a href="/en/results/${year}/races/${r.raceId}/${r.slug}/race-result">Round</a></td><td>${i===0?'08':'15'} Mar</td><td>${i===0?winner:'Lewis HamiltonHAM'}</td><td>Mercedes</td><td>58</td><td>1:20:00.000</td></tr>`).join('')+'</tbody></table>';
  const calendar=(firstEnd='08')=>`<h1>2026 Race Calendar</h1><a href="/en/racing/2026/first-test">ROUND 1 Chequered Flag 06 - ${firstEnd} Mar First Test</a><a href="/en/racing/2026/second-test">ROUND 2 13 - 15 Mar Second Test</a>`;
  const drivers=table(['Pos','Driver','Nationality','Team','Points'],['1','Lewis HamiltonHAM','GBR','Mercedes','400']);
  const teams=table(['Pos','Team','Points'],['1','Mercedes','800']);
  const html=(url,{winner,firstEnd}={})=>url.endsWith('/races') ? index(winner) : url.endsWith('/drivers') ? drivers : url.endsWith('/team') ? teams : url.endsWith('/racing/2026') ? calendar(firstEnd) : null;
  return {directory,year,data,index,calendar,html};
}

test('lightweight official check compares all four indexes without requesting unchanged round details',async t=>{
  const fixture=await checkFixture(t);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    const html=fixture.html(url);
    assert.notEqual(html,null,`unexpected detailed-page request: ${url}`);
    return new Response(html);
  });
  const checked=await checkF1();
  assert.equal(checked.offline,false);
  assert.equal(checked.changed,false);
  assert.deepEqual(checked.changedRaces,[]);
  assert.equal(seen.length,4);
  await checkF1();
  assert.equal(seen.length,4,'repeat checks inside TTL make no additional request');
});

test('lightweight check refreshes only a round whose official winner summary differs',async t=>{
  const fixture=await checkFixture(t);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    const html=fixture.html(url,{winner:'Updated WinnerWIN'});
    if(html!==null)return new Response(html);
    assert.ok(url.includes('/42/first-test/'),'unchanged second round must not be re-fetched');
    return new Response(url.endsWith('race-result') ? result.replace('Lewis Hamilton','Updated Winner')+'<a href="/en/results/2026/races/42/first-test/qualifying">Qualifying</a>' : qualifying);
  });
  const checked=await checkF1();
  assert.equal(checked.offline,false);
  assert.equal(checked.changed,true);
  assert.deepEqual(checked.changedRaces,['first-test']);
  assert.equal(checked.data.races[0].results.race[0].driver,'Updated Winner');
  assert.equal(checked.data.races[1].results.race[0].driver,'Lewis Hamilton');
  assert.equal(seen.length,6);
});

test('calendar date changes update the affected timetable without refetching unchanged race results',async t=>{
  const fixture=await checkFixture(t);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    const html=fixture.html(url,{firstEnd:'09'});
    if(html!==null)return new Response(html);
    assert.equal(url,'https://www.formula1.com/en/racing/2026/first-test');
    return new Response('<main>Timetable temporarily unavailable</main>');
  });
  const checked=await checkF1();
  assert.equal(checked.offline,false);
  assert.deepEqual(checked.changedRaces,['first-test']);
  assert.equal(checked.data.races[0].endDate,'2026-03-09T23:59:59.999Z');
  assert.equal(seen.length,5);
});

test('empty official check responses retain the latest local payload and do not fetch round details',async t=>{
  const fixture=await checkFixture(t);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{seen.push(url);return new Response('<main>Temporarily unavailable</main>');});
  const local=await fetchF1({localOnly:true});
  assert.equal(seen.length,0);
  const checked=await checkF1();
  assert.equal(checked.offline,true);
  assert.equal(checked.changed,false);
  assert.deepEqual(checked.data.races,local.races);
  assert.equal(seen.length,4);
  assert.equal(JSON.parse(readFileSync(join(fixture.directory,'data','2026.json'),'utf8')).data.races.length,2);
});

test('a cached check response reads current data after a later manual update instead of returning an old payload',async t=>{
  const fixture=await checkFixture(t);
  let manual=false;
  t.mock.method(globalThis,'fetch',async url=>{
    const html=fixture.html(url);
    if(html!==null)return new Response(html);
    assert.equal(manual,true);
    if(url.endsWith('race-result'))return new Response(result.replace('Lewis Hamilton','Manual Winner'));
    return new Response(qualifying);
  });
  await checkF1();
  manual=true;
  await fetchSeason(2026,{force:true});
  const cached=await checkF1();
  assert.equal(cached.changed,false);
  assert.equal(cached.data.races[0].results.race[0].driver,'Manual Winner');
});

test('historical empty HTTP-200 standings caches are bypassed on a subsequent retry',async t=>{
  const directory=isolatedCache(t,'historical-standings');
  const year=1950;
  const finished=await completedRound(year);
  writeFileSync(join(directory,'season',`${year}.json`),JSON.stringify({at:0,data:{year,races:[finished],sessionResultsVersion:SESSION_RESULTS_VERSION,standings:{drivers:[],teams:[]}}}));
  let available=false;
  let driverRequests=0;
  t.mock.method(globalThis,'fetch',async url=>{
    assert.match(url,/\/(drivers|team)$/);
    if(url.endsWith('/drivers'))driverRequests++;
    return new Response(available ? table(['Pos','Driver','Nationality','Team','Points'],['1','Historic WinnerWIN','GBR','Old Team','30']) : '<main>Temporarily unavailable</main>');
  });
  assert.equal((await fetchSeason(year)).standingsIncomplete,true);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+10*60000);
  available=true;
  const updated=await fetchSeason(year);
  assert.equal(updated.standingsIncomplete,false);
  assert.equal(updated.standings.drivers[0].name,'Historic Winner');
  assert.equal(driverRequests,2);
});

test('local-only reads stay immediate during an official check and a later manual refresh wins',async t=>{
  const fixture=await checkFixture(t);
  let release;
  let entered;
  const enteredPromise=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  let indexes=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/races')){
      indexes++;
      if(indexes===1){entered();await gate;}
    }
    const html=fixture.html(url);
    if(html!==null)return new Response(html);
    return new Response(url.endsWith('race-result')?result.replace('Lewis Hamilton','Latest Manual'):qualifying);
  });
  const checking=checkF1();
  await enteredPromise;
  const local=await fetchF1({localOnly:true});
  assert.equal(local.races[0].results.race[0].driver,'Lewis Hamilton');
  const manual=fetchSeason(2026,{force:true});
  release();
  await Promise.all([checking,manual]);
  assert.equal((await fetchF1({localOnly:true})).races[0].results.race[0].driver,'Latest Manual');
  assert.equal((await checkF1()).data.races[0].results.race[0].driver,'Latest Manual');
});

test('a check queued after manual sync compares against the latest saved round, not an earlier local snapshot',async t=>{
  const fixture=await checkFixture(t);
  await fetchSeason(2026,{seed:fixture.data});
  let release;
  let entered;
  const enteredPromise=new Promise(resolve=>entered=resolve);
  const gate=new Promise(resolve=>release=resolve);
  let indexes=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/races')){
      indexes++;
      if(indexes===1){entered();await gate;}
    }
    const html=fixture.html(url,{winner:'Updated WinnerWIN'});
    if(html!==null)return new Response(html);
    if(url.endsWith('race-result')) {
      const name=url.includes('/42/')?'Updated WinnerWIN':'Lewis HamiltonHAM';
      return new Response(table(['Pos','No','Driver','Team','Laps','Time','Pts'],['1','44',name,'Mercedes','58','1:20:00.000','25']));
    }
    return new Response(qualifying);
  });
  const manual=fetchSeason(2026,{force:true});
  await enteredPromise;
  const checking=checkF1();
  release();
  await manual;
  const checked=await checking;
  assert.equal(checked.offline,false);
  assert.equal(checked.changed,false);
  assert.equal(checked.data.races[0].results.race[0].driver,'Updated Winner');
});

test('pending rounds disappear only when both valid official indexes omit them; completed history remains',async t=>{
  const fixture=await checkFixture(t);
  const cancelled={...fixture.data.races[1],raceId:44,slug:'cancelled-test',round:3,results:{race:[]},sessions:[]};
  writeFileSync(join(fixture.directory,'data','2026.json'),JSON.stringify({at:Date.now(),data:{...fixture.data,races:[...fixture.data.races,cancelled]}}));
  t.mock.method(globalThis,'fetch',async url=>new Response(fixture.html(url)));
  const checked=await checkF1();
  assert.equal(checked.offline,false);
  assert.deepEqual(checked.changedRaces,['cancelled-test']);
  assert.equal(checked.data.races.length,2);
});

function classificationHtml(rows,note='') {
  const body=rows.map(row=>`<tr>${row.cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('');
  return '<div><div><table><thead><tr>'+['Pos','No','Driver','Team','Laps','Time','Pts'].map(value=>`<th>${value}</th>`).join('')+'</tr></thead><tbody>'+body+'</tbody></table></div><div class="Table-module_footer-content__test"><p>'+note+'</p></div></div>';
}

test('a recent finish rechecks the full race classification and catches a non-winner penalty with unchanged indexes',async t=>{
  const fixture=await checkFixture(t);
  const race=fixture.data.races[0];
  race.sessions[0].endUtc=new Date(Date.now()-60*60000).toISOString();
  const norris={...structuredClone(race.results.race[0]),pos:'4',no:'4',driver:'Lando Norris',code:'NOR',team:'McLaren',time:'+8.790s',points:'12',cells:['4','4','Lando NorrisNOR','McLaren','58','+8.790s','12']};
  const russell={...structuredClone(race.results.race[0]),pos:'5',no:'63',driver:'George Russell',code:'RUS',team:'Mercedes',time:'+9.533s',points:'10',cells:['5','63','George RussellRUS','Mercedes','58','+9.533s','10']};
  race.results.race.push(norris,russell);
  writeFileSync(join(fixture.directory,'data','2026.json'),JSON.stringify({at:Date.now(),data:fixture.data}));
  const corrected=[race.results.race[0],{...russell,cells:['4','63','George RussellRUS','Mercedes','58','+9.533s','12']},{...norris,cells:['5','4','Lando NorrisNOR','McLaren','58','+13.790s','10']}];
  const note="Note - Norris received a five-second time penalty for leaving the track and gaining an advantage. Result subject to notice of intention to appeal by McLaren against Norris' penalty.";
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    const index=fixture.html(url);
    if(index!==null)return new Response(index);
    assert.equal(url,'https://www.formula1.com/en/results/2026/races/42/first-test/race-result');
    return new Response(classificationHtml(corrected,note));
  });
  const updated=await checkF1();
  assert.equal(updated.offline,false);
  assert.deepEqual(updated.changedRaces,['first-test']);
  const first=updated.data.races[0];
  assert.deepEqual(first.results.qualifying,race.results.qualifying,'qualifying and other sessions stay cached');
  assert.equal(first.results.race.find(row=>row.code==='NOR').pos,'5');
  assert.equal(first.results.race.find(row=>row.code==='NOR').time,'+13.790s');
  assert.equal(first.results.race.find(row=>row.code==='NOR').points,'10');
  assert.deepEqual(first.results.race.map(row=>row.cells),corrected.map(row=>row.cells));
  assert.equal(first.resultNotes.race,note);
  assert.equal(first.resultsProvisional,true);
  assert.ok(first.raceResultCheckedAt);
  assert.equal(seen.length,5,'only the recent race classification is fetched alongside four indexes');
});

test('appeal notes keep old races reviewable until withdrawn, then mature results stop refetching',async t=>{
  const fixture=await checkFixture(t);
  const race=fixture.data.races[0];
  race.resultNotes={race:'Note - Classification provisional, subject to appeal.'};
  race.resultsProvisional=true;
  writeFileSync(join(fixture.directory,'data','2026.json'),JSON.stringify({at:Date.now(),data:fixture.data}));
  let note=race.resultNotes.race;
  let detailed=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const index=fixture.html(url);
    if(index!==null)return new Response(index);
    detailed++;
    assert.ok(url.endsWith('/first-test/race-result'));
    return new Response(classificationHtml(race.results.race,note));
  });
  const pending=await checkF1();
  assert.equal(pending.changed,false,'a successful identical review only updates its checked timestamp');
  assert.equal(detailed,1,'pending note overrides the 72-hour window');
  let now=Date.now()+6*60000;
  t.mock.method(Date,'now',()=>now);
  note='';
  const final=await checkF1();
  assert.equal(final.changed,true);
  assert.equal(final.data.races[0].resultsProvisional,false);
  assert.equal(final.data.races[0].resultNotes.race,'');
  assert.equal(detailed,2);
  now+=6*60000;
  const mature=await checkF1();
  assert.equal(mature.changed,false);
  assert.equal(detailed,2,'a resolved mature race returns to persistent local reuse');
});

test('an unavailable classification retains the appeal note and rows and is retried after the review window',async t=>{
  const fixture=await checkFixture(t);
  const race=fixture.data.races[0];
  race.resultNotes={race:'Note - Result subject to notice of intention to appeal.'};
  race.resultsProvisional=true;
  writeFileSync(join(fixture.directory,'data','2026.json'),JSON.stringify({at:Date.now(),data:fixture.data}));
  let available=false;
  let detailed=0;
  t.mock.method(globalThis,'fetch',async url=>{
    const index=fixture.html(url);
    if(index!==null)return new Response(index);
    detailed++;
    return new Response(available?classificationHtml(race.results.race):'<main>No results available</main>');
  });
  const failed=await checkF1();
  assert.deepEqual(failed.data.races[0].results.race,race.results.race);
  assert.equal(failed.data.races[0].resultNotes.race,race.resultNotes.race);
  assert.equal(failed.data.races[0].resultsProvisional,true);
  assert.equal(failed.data.races[0].raceResultIncomplete,true);
  const now=Date.now()+6*60000;
  t.mock.method(Date,'now',()=>now);
  available=true;
  const retried=await checkF1();
  assert.equal(retried.data.races[0].raceResultIncomplete,false);
  assert.equal(retried.data.races[0].resultsProvisional,false);
  assert.equal(detailed,2);
});

test('full result fetching preserves official footer notes for future provisional checks',async()=>{
  const footer=classificationHtml([{cells:['1','4','Lando NorrisNOR','McLaren','58','1:20:00.000','25']}],'Note - Result provisional pending investigation.');
  const fetched=await fetchRaceSessionResults(2026,{raceId:1302,slug:'abu-dhabi'},{force:true,fetchHtml:async()=>footer});
  assert.equal(fetched.resultNotes.race,'Note - Result provisional pending investigation.');
  assert.equal(fetched.resultsProvisional,true);
  const checked=await fetchRaceClassification(2026,{raceId:1302,slug:'abu-dhabi'},{fetchHtml:async()=>footer});
  assert.equal(checked.provisional,true);
  assert.deepEqual(checked.rows[0].cells,['1','4','Lando NorrisNOR','McLaren','58','1:20:00.000','25']);
});

test('full race fetch clears classification retry state only after a successful table read',async()=>{
  const race=await completedRound(2026);
  race.resultNotes={race:'Note - Result subject to appeal.'};
  race.resultsProvisional=true;
  race.raceResultIncomplete=true;
  race.raceResultCheckedAt='2026-01-01T00:00:00.000Z';
  const failed=await fetchRaceSessionResults(2026,race,{force:true,fetchHtml:async()=>'<main>Temporarily unavailable</main>'});
  assert.equal(failed.raceResultIncomplete,true);
  assert.equal(failed.resultsProvisional,true);
  assert.equal(failed.resultNotes.race,race.resultNotes.race);
  assert.equal(failed.raceResultCheckedAt,race.raceResultCheckedAt);
  const succeeded=await fetchRaceSessionResults(2026,race,{force:true,fetchHtml:async()=>result});
  assert.equal(succeeded.raceResultIncomplete,false);
  assert.equal(succeeded.resultsProvisional,false);
  assert.equal(succeeded.resultNotes.race,'');
  assert.notEqual(succeeded.raceResultCheckedAt,race.raceResultCheckedAt);
});

function bundledClassificationFixture(t,{newer=false,legacy=false}={}) {
  const directory=isolatedCache(t,'bundled-classification');
  const bundle=JSON.parse(readFileSync(new URL('../src/data/f1.json',import.meta.url),'utf8'));
  const bundled=bundle.races.find(race=>race.slug==='abu-dhabi');
  assert.ok(bundled.raceResultCheckedAt,'the corrected bundled race must have explicit verification evidence');
  const race=structuredClone(bundled);
  const classifiedAt=Date.parse(bundled.raceResultCheckedAt)+(newer?3600000:-3600000);
  race.resultsCheckedAt=new Date(classifiedAt).toISOString();
  if(newer && !legacy)race.raceResultCheckedAt=race.resultsCheckedAt;
  else delete race.raceResultCheckedAt;
  delete race.resultNotes;
  delete race.resultsProvisional;
  race.sessionResultsVersion=SESSION_RESULTS_VERSION;
  race.resultsIncomplete=false;
  race.results.qualifying[0].q3='KEEP LOCAL QUALIFYING';
  const norris=race.results.race.find(row=>row.code==='NOR');
  Object.assign(norris,{pos:'4',time:'+8.790s',points:'12',cells:[...norris.cells]});
  norris.cells[0]='4';norris.cells[5]='+8.790s';norris.cells[6]='12';
  if(newer){race.resultNotes={race:''};race.resultsProvisional=false;}
  const data={...bundle,races:[race]};
  mkdirSync(join(directory,'data'));
  writeFileSync(join(directory,'data','2026.json'),JSON.stringify({at:Date.now(),data}));
  writeFileSync(join(directory,'season','2026.json'),JSON.stringify({at:Date.now(),data:{year:2026,races:[race],standings:bundle.standings,standingsCheckedAt:bundle.standingsCheckedAt,sessionResultsVersion:SESSION_RESULTS_VERSION}}));
  const end=Date.parse(race.sessions.find(s=>s.key==='race').endUtc);
  t.mock.method(Date,'now',()=>end+96*3600000);
  const winner=race.results.race.find(row=>row.pos==='1');
  const resultIndex=table(['Grand Prix','Date','Winner','Team','Laps','Time'],[`<a href="${race.resultSources.race}">Abu Dhabi</a>`,'06 Dec',winner.driver+winner.code,winner.team,winner.laps,winner.time]);
  const calendar='<a href="/en/racing/2026/united-arab-emirates">ROUND 23 04 - 06 Dec Abu Dhabi</a>';
  const drivers='<table><tbody>'+bundle.standings.drivers.map(row=>`<tr><td>${row.pos}</td><td>${row.name}${row.code}</td><td>${row.nationality}</td><td>${row.team}</td><td>${row.points}</td></tr>`).join('')+'</tbody></table>';
  const teams='<table><tbody>'+bundle.standings.teams.map(row=>`<tr><td>${row.pos}</td><td>${row.team}</td><td>${row.points}</td></tr>`).join('')+'</tbody></table>';
  const html=url=>url.endsWith('/races')?resultIndex:url.endsWith('/drivers')?drivers:url.endsWith('/team')?teams:url.endsWith('/racing/2026')?calendar:null;
  return {directory,bundle,bundled,race,html};
}

test('newer bundled classification upgrades both legacy cache files offline after 72 hours without replacing other sessions',async t=>{
  const fixture=bundledClassificationFixture(t);
  const seen=[];
  t.mock.method(globalThis,'fetch',async url=>{
    seen.push(url);
    const index=fixture.html(url);
    if(index!==null)return new Response(index);
    assert.equal(url,fixture.bundled.resultSources.race);
    return new Response(classificationHtml(fixture.bundled.results.race,fixture.bundled.resultNotes.race));
  });
  const local=await fetchF1({localOnly:true});
  assert.equal(seen.length,0);
  assert.equal(local.races[0].results.race.find(row=>row.code==='NOR').pos,'5');
  assert.equal(local.races[0].resultsProvisional,true);
  assert.equal(local.races[0].raceResultCheckedAt,fixture.bundled.raceResultCheckedAt);
  assert.equal(local.races[0].results.qualifying[0].q3,'KEEP LOCAL QUALIFYING');
  assert.deepEqual(local.races[0].sessions,fixture.race.sessions);
  for(const folder of ['data','season']){
    const persisted=JSON.parse(readFileSync(join(fixture.directory,folder,'2026.json'),'utf8')).data.races[0];
    assert.equal(persisted.results.race.find(row=>row.code==='NOR').pos,'5',folder);
    assert.equal(persisted.results.qualifying[0].q3,'KEEP LOCAL QUALIFYING',folder);
  }
  const checked=await checkF1();
  assert.equal(checked.offline,false);
  assert.equal(seen.length,5,'the migrated appeal metadata rechecks only R23 even after 72 hours');
});

test('local classifications verified after the bundle remain authoritative, including legacy resultsCheckedAt evidence',async t=>{
  for(const legacy of [false,true])await t.test(legacy?'legacy verification timestamp':'explicit classification timestamp',async sub=>{
    const fixture=bundledClassificationFixture(sub,{newer:true,legacy});
    const seen=[];
    sub.mock.method(globalThis,'fetch',async url=>{
      seen.push(url);
      const index=fixture.html(url);
      assert.notEqual(index,null,'resolved mature local race should not be re-fetched');
      return new Response(index);
    });
    const local=await fetchF1({localOnly:true});
    assert.equal(seen.length,0);
    assert.equal(local.races[0].results.race.find(row=>row.code==='NOR').pos,'4');
    assert.equal(local.races[0].resultsProvisional,false);
    assert.equal(local.races[0].resultNotes.race,'');
    const checked=await checkF1();
    assert.equal(checked.offline,false);
    assert.equal(checked.changed,false);
    assert.equal(seen.length,4);
  });
});
