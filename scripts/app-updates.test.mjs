import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['src/data/app-updates.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { compareVersions, checkLatestRelease, PROJECT_URL } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('version ordering handles numeric components, prereleases and metadata', () => {
  assert.equal(compareVersions('v1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.1.3', 'v1.0.0'), 1);
  assert.equal(compareVersions('1.1.3+build.4', 'v1.1.3'), 0);
  assert.equal(compareVersions('1.1.3-rc.10', '1.1.3-rc.2'), 1);
  assert.equal(compareVersions('1.1.3-rc.1', '1.1.3'), -1);
  assert.equal(compareVersions('1.1.3-1', '1.1.3-alpha'), -1);
  assert.equal(compareVersions('1.1.3-alpha', '1.1.3-alpha.1'), -1);
  for (const invalid of ['latest', '1.1', '01.1.3', '1.1.3-01', '1.1.3/other', '999999999999999999.0.0']) assert.equal(compareVersions(invalid, '1.1.3'), undefined);
});

test('release checks distinguish available, equal, ahead and unpublished versions', async t => {
  let tag = 'v1.2.0', status = 200;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/antioverlord/OverPitted/releases/latest');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    return Response.json({ tag_name: tag, html_url: 'https://untrusted.example/installer', draft: false, prerelease: false }, { status });
  });
  assert.deepEqual(await checkLatestRelease('1.1.3'), { kind: 'available', version: '1.2.0', url: `${PROJECT_URL}/releases/tag/v1.2.0` });
  tag = '1.1.3'; assert.equal((await checkLatestRelease('1.1.3')).kind, 'current');
  tag = 'v1.0.0'; assert.equal((await checkLatestRelease('1.1.3')).kind, 'ahead');
  status = 404; assert.deepEqual(await checkLatestRelease('1.1.3'), { kind: 'unpublished' });
});

test('rate limits, failures and malformed releases never report up to date', async t => {
  let status = 403, body = {};
  t.mock.method(globalThis, 'fetch', async () => Response.json(body, { status }));
  await assert.rejects(checkLatestRelease('1.1.3'), /暂时受限/);
  status = 429; await assert.rejects(checkLatestRelease('1.1.3'), /暂时受限/);
  status = 503; await assert.rejects(checkLatestRelease('1.1.3'), /暂时无法/);
  status = 200;
  for (body of [{}, null, { tag_name: 'latest' }, { tag_name: 'v1.2.0', draft: true }, { tag_name: 'v1.2.0', prerelease: true }]) await assert.rejects(checkLatestRelease('1.1.3'));
});

test('network failures are actionable and an unmounted caller can abort a check', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(checkLatestRelease('1.1.3'), /检查网络/);
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }));
  const controller = new AbortController();
  const pending = checkLatestRelease('1.1.3', controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});
