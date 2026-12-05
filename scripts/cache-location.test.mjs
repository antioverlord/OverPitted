import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('HTML cache follows an override assigned after module import without writing into the release working directory', t => {
  const directory = mkdtempSync(join(tmpdir(), 'overpitted-cache-location-'));
  t.after(() => {
    for (const cache of ['profile-cache-a', 'profile-cache-b', '.cache']) {
      const path = join(directory, cache, 'f1');
      try {
        for (const file of readdirSync(path)) rmSync(join(path, file));
        rmdirSync(path); rmdirSync(join(directory, cache));
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(directory);
  });
  const moduleUrl = new URL('../plugins/f1-fetch.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createHash } from 'node:crypto';
    import { existsSync, readFileSync, readdirSync } from 'node:fs';
    import { join } from 'node:path';
    delete process.env.OVP_CACHE_DIR;
    const { fetchCircuit } = await import(${JSON.stringify(moduleUrl)});
    const url = 'https://www.formula1.com/en/racing/2026/cache-regression-circuit';
    const name = createHash('sha1').update(url).digest('hex').slice(0,16) + '.html';
    let fetches = 0;
    globalThis.fetch = async requested => {
      assert.equal(requested, url); fetches++;
      return new Response('<main>Circuit Length ' + (fetches === 1 ? '5.678' : '6.789') + ' km Number of Laps 55</main>');
    };
    const firstRoot = join(process.cwd(), 'profile-cache-a');
    process.env.OVP_CACHE_DIR = firstRoot;
    const first = await fetchCircuit(2026, 'cache-regression-circuit');
    assert.equal(first.length, '5.678'); assert.equal(first.laps, '55');
    assert.equal(readFileSync(join(firstRoot, 'f1', name), 'utf8'), '<main>Circuit Length 5.678 km Number of Laps 55</main>');
    let otherWorkRan = false;
    const otherWork = new Promise(resolve => setImmediate(() => { otherWorkRan = true; resolve(); }));
    assert.deepEqual(await fetchCircuit(2026, 'cache-regression-circuit'), first);
    assert.equal(otherWorkRan, true, 'a cache hit yields to queued main-process work before parsing completes');
    await otherWork;
    assert.equal(fetches, 1, 'the override cache is also used for reads');
    assert.equal(existsSync(join(process.cwd(), '.cache')), false, 'release cwd must not receive a cache directory');

    const secondRoot = join(process.cwd(), 'profile-cache-b');
    process.env.OVP_CACHE_DIR = secondRoot;
    const second = await fetchCircuit(2026, 'cache-regression-circuit');
    assert.equal(second.length, '6.789'); assert.equal(fetches, 2);
    assert.equal(readFileSync(join(secondRoot, 'f1', name), 'utf8'), '<main>Circuit Length 6.789 km Number of Laps 55</main>');
    assert.equal(readFileSync(join(firstRoot, 'f1', name), 'utf8'), '<main>Circuit Length 5.678 km Number of Laps 55</main>');
    await fetchCircuit(2026, 'cache-regression-circuit'); assert.equal(fetches, 2);
    assert.equal(existsSync(join(process.cwd(), '.cache')), false);
    assert.deepEqual(readdirSync(process.cwd()).sort(), ['profile-cache-a','profile-cache-b']);
    console.log(JSON.stringify({ fetches, files: [join(firstRoot,'f1',name), join(secondRoot,'f1',name)] }));
  `], { cwd: directory, encoding: 'utf8', timeout: 15000, env: { ...process.env, OVP_CACHE_DIR: '' } });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const evidence = JSON.parse(result.stdout.trim());
  assert.equal(evidence.fetches, 2);
  assert.equal(evidence.files.length, 2);
  for (const file of evidence.files) assert.match(readFileSync(file, 'utf8'), /Circuit Length/);
});
