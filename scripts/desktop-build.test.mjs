import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

let index = 0;
async function load({ desktop, browser, search = '?page=admin' } = {}) {
  const previous = new Map(['window', 'location', 'localStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  if (browser) Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  else delete globalThis.window;
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { search, origin: 'https://overpitted.test' } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  try {
    const result = await build({
      stdin: { contents: 'export * from "./src/stores/runtime"; export * from "./src/stores/ui"; export * from "./src/pages/pages";', resolveDir: process.cwd() },
      bundle: true, write: false, platform: 'node', format: 'esm',
      define: { ...(desktop === undefined ? {} : { __OVP_DESKTOP__: String(desktop) }), 'import.meta.env.DEV': 'false' },
    });
    return await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}#${index++}`);
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  }
}

test('desktop build rejects admin deep links and navigation even without preload or browser globals', async () => {
  const client = await load({ desktop: true });
  assert.equal(client.DESKTOP_BUILD, true); assert.equal(client.isDesktop, true);
  assert.equal(client.NAV.some(item => item.id === 'admin'), false);
  assert.equal(client.ui.page, 'news'); client.go('admin'); assert.equal(client.ui.page, 'news');
});

test('browser build retains administration while runtime Electron detection still hides it', async () => {
  const web = await load({ desktop: false });
  assert.equal(web.DESKTOP_BUILD, false); assert.equal(web.isDesktop, false);
  assert.equal(web.NAV.some(item => item.id === 'admin'), true); assert.equal(web.ui.page, 'admin');
  const electron = await load({ desktop: false, browser: { location: { protocol: 'ovp:' } } });
  assert.equal(electron.isDesktop, true); assert.equal(electron.NAV.some(item => item.id === 'admin'), false);
  assert.equal(electron.ui.page, 'news');
});

test('desktop and web open news by default and preserve valid page deep links', async () => {
  for (const desktop of [true, false]) {
    for (const search of ['', '?page=', '?page=unknown']) {
      assert.equal((await load({ desktop, search })).ui.page, 'news', `${desktop ? 'desktop' : 'web'} ${search || 'default'}`);
    }
    for (const page of ['news', 'schedule', 'settings']) {
      assert.equal((await load({ desktop, search: `?page=${page}` })).ui.page, page);
    }
  }
});

test('standalone modules remain usable when the build constant and DOM are absent', async () => {
  const result = await load();
  assert.equal(result.DESKTOP_BUILD, false); assert.equal(result.isDesktop, false);
  assert.ok(result.NAV.some(item => item.id === 'admin'));
});
