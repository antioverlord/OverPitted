import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configureClient } from './configure-client.mjs';

test('client distribution contains only public origin; malformed credential URLs cannot overwrite configuration', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ovp-client-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = ['public', 'dist', 'dist-desktop', 'release/OverPitted/resources/app/dist'];
  for (const p of paths) mkdirSync(join(dir, p), { recursive: true });
  assert.equal(configureClient('https://predict.example.com/', dir), 'https://predict.example.com');
  for (const p of [...paths.map(p => p + '/client-config.json'), 'server-data/public-origin.json']) {
    assert.deepEqual(JSON.parse(readFileSync(join(dir, p), 'utf8')), { serverUrl: 'https://predict.example.com' });
  }
  for (const value of ['file:///x', 'https://secret:password@example.com', 'https://example.com/api', 'https://example.com/?token=secret']) assert.throws(() => configureClient(value, dir));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'public/client-config.json'), 'utf8')), { serverUrl: 'https://predict.example.com' });
});
