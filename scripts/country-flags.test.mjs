import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/data/country-flags.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { flagForRace, flagForCountry } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('all bundled calendars resolve to a local SVG, including regional Grand Prix names', () => {
  const snapshots = [JSON.parse(readFileSync('src/data/f1.json', 'utf8')), ...readdirSync('public/schedules').filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(`public/schedules/${name}`, 'utf8')))];
  for (const snapshot of snapshots) for (const race of snapshot.races) {
    const flag = flagForRace(race, snapshot.year ?? snapshot.season);
    assert.ok(flag, `${snapshot.year ?? snapshot.season} ${race.slug}`);
    assert.ok(existsSync(`public${flag.src}`), flag.src);
    assert.match(readFileSync(`public${flag.src}`, 'utf8'), /<svg/);
  }
});

test('bundled flags use complete native circular artwork', () => {
  const files = readdirSync('public/flags').filter(name => name.endsWith('.svg'));
  assert.equal(files.length, 36);
  for (const file of files) {
    const svg = readFileSync(`public/flags/${file}`, 'utf8');
    assert.match(svg, /viewBox="0 0 512 512"/, `${file}: square artwork preserves its full composition`);
    assert.match(svg, /<circle\b[^>]*\bcx="256"[^>]*\bcy="256"[^>]*\br="256"/, `${file}: native circular boundary`);
    assert.doesNotMatch(svg, /<script\b|<foreignObject\b|<image\b|(?:href|src)=["']https?:/i, `${file}: self-contained vector artwork`);
  }
});

test('historical event names resolve to their host country without a calendar', () => {
  for (const [slug, year, code] of [
    ['san-marino', 1994, 'it'], ['luxembourg', 1997, 'de'], ['pacific', 1995, 'jp'],
    ['switzerland', 1982, 'fr'], ['switzerland', 1954, 'ch'], ['pescara', 1957, 'it'],
    ['usa-west', 1982, 'us'], ['caesars-palace', 1981, 'us'], ['indianapolis-500', 1950, 'us'],
    ['europe', 1983, 'gb'], ['europe', 1984, 'de'], ['europe', 1993, 'gb'],
    ['europe', 1994, 'es'], ['europe', 1997, 'es'], ['europe', 2007, 'de'],
    ['europe', 2012, 'es'], ['europe', 2016, 'az'],
  ]) assert.equal(flagForRace({ slug }, year)?.code, code, `${slug} ${year}`);
});

test('venue evidence and normalized names handle accents and title fallbacks', () => {
  assert.equal(flagForRace({ slug: 'europe', city: 'Nürburgring' })?.code, 'de');
  assert.equal(flagForRace({ title: 'Emilia Romagna Grand Prix' })?.code, 'it');
  assert.equal(flagForRace({ country: 'Barcelona-Catalunya' })?.code, 'es');
  assert.equal(flagForCountry('Türkiye')?.code, 'tr');
  assert.equal(flagForCountry('São_Paulo')?.code, 'br');
  assert.equal(flagForCountry('中国')?.code, 'cn');
});

test('unknown venues and ambiguous years never receive a guessed flag', () => {
  for (const race of [{}, { slug: 'europe' }, { slug: 'europe', country: 'Europe' }, { slug: 'united-states-future-island' }, { city: 'New Circuit' }]) {
    assert.equal(flagForRace(race, 2027), undefined);
  }
  assert.equal(flagForCountry(''), undefined);
  assert.equal(flagForCountry('not-a-country'), undefined);
});
