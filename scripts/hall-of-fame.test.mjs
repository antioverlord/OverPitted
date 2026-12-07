import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTitleYears, parseHallIndex, parseHallProfile } from './sync-hall-of-fame.mjs';

test('championship years expand both official short and full year ranges', () => {
  assert.deepEqual(parseTitleYears('HALL OF FAME - 1951, 1954-57'), [1951, 1954, 1955, 1956, 1957]);
  assert.deepEqual(parseTitleYears('HALL OF FAME - 2008, 2014, 2015, 2017–2020'), [2008, 2014, 2015, 2017, 2018, 2019, 2020]);
  assert.throws(() => parseTitleYears('HALL OF FAME - 2021-2010'), /Invalid championship span/);
});

test('the index ignores unrelated links and deduplicates repeated champion cards', () => {
  const link = '<a href="/en/information/drivers-hall-of-fame-nino-farina.test"> Nino Farina </a>';
  assert.deepEqual(parseHallIndex(`${link}${link}<a href="/en/drivers">Drivers</a>`), [{
    slug: 'nino-farina', name: 'Nino Farina', source: 'https://www.formula1.com/en/information/drivers-hall-of-fame-nino-farina.test',
  }]);
});

test('profile parsing selects official content images and fails on incomplete responses', () => {
  const entry = { name: 'Nino Farina', slug: 'nino-farina', source: 'https://www.formula1.com/example' };
  const profile = parseHallProfile('<main><p>HALL OF FAME - 1950</p><span class="ImageCard-module_imagecard__abc"><img src="https://media.formula1.com/photo.webp" alt="Nino Farina"><span class="ImageCard-module_footer__abc">Archive photo</span></span><img src="https://example.com/ad.jpg"></main>', entry);
  assert.equal(profile.images.length, 1);
  assert.equal(profile.images[0].sourceUrl, 'https://media.formula1.com/photo.webp');
  assert.deepEqual(profile.titleYears, [1950]);
  assert.throws(() => parseHallProfile('<main>Try again</main>', entry), /No championship years/);
  assert.throws(() => parseHallProfile('<main><p>HALL OF FAME - 1950</p></main>', entry), /No photographs/);
});

test('bundled hall covers every championship year exactly once with complete local photographs', () => {
  const data = JSON.parse(readFileSync(new URL('../src/data/hall-of-fame.json', import.meta.url), 'utf8'));
  const years = data.champions.flatMap(champion => champion.titleYears).sort((a, b) => a - b);
  assert.equal(data.champions.length, 36);
  assert.equal(new Set(data.champions.map(c => c.slug)).size, data.champions.length);
  assert.deepEqual(years, Array.from({ length: 77 }, (_, index) => 1950 + index));
  for (const champion of data.champions) {
    assert.match(champion.source, /^https:\/\/www\.formula1\.com\/en\/information\/drivers-hall-of-fame-/);
    assert.ok(champion.summary.length > 30, `${champion.name} must have an editorial biography`);
    assert.ok(Array.isArray(champion.biography) && champion.biography.length >= 3, `${champion.name} must have a multi-paragraph Chinese biography`);
    assert.ok(champion.biography.every(paragraph => typeof paragraph === 'string' && /[\u4e00-\u9fff]/.test(paragraph.trim())), `${champion.name} has an empty or untranslated paragraph`);
    assert.match(champion.nameZh, /[\u4e00-\u9fff]/);
    assert.ok(champion.images.length >= 1 && champion.images.length <= 3);
    for (const image of champion.images) {
      assert.match(image.path, /^\/hall-of-fame\/[a-z-]+-\d+\.(?:webp|jpg|png)$/);
      assert.match(image.sourceUrl, /^https:\/\/media\.formula1\.com\//);
      const bytes = readFileSync(new URL(`../public${image.path}`, import.meta.url));
      assert.ok(bytes.length > 1024, `${image.path} is unexpectedly small`);
      assert.ok(bytes.subarray(8, 12).toString() === 'WEBP' || bytes[0] === 0xff && bytes[1] === 0xd8 || bytes.subarray(1, 4).toString() === 'PNG', `${image.path} is not an image`);
    }
  }
});
