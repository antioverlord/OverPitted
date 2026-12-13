import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { createServer } from 'vite';
import { themeStartup } from '../plugins/theme-startup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const paletteModule = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/styles/theme-palette.ts', import.meta.url))],
  bundle: true, write: false, format: 'esm', platform: 'browser',
}).outputFiles[0].text;
const { THEMES, THEME_STORAGE_KEY, buildVars } = await import(`data:text/javascript;base64,${Buffer.from(paletteModule).toString('base64')}`);
const bootstrap = themeStartup().transformIndexHtml.handler()[0].children;

function paint(savedId, script = bootstrap, storageThrows = false) {
  const variables = {};
  const rootElement = { dataset: {}, style: { setProperty(name, value) { variables[name] = value; } } };
  runInNewContext(script, {
    document: { documentElement: rootElement },
    localStorage: { getItem(key) {
      assert.equal(key, THEME_STORAGE_KEY);
      if (storageThrows) throw new Error('storage is disabled');
      return savedId;
    } },
  });
  return { variables, rootElement };
}

for (const theme of THEMES) {
  test(`startup restores ${theme.id} before Vue, stores or app modules load`, () => {
    const { variables, rootElement } = paint(theme.id);
    assert.deepEqual(variables, buildVars(theme.accent, theme.dark));
    assert.equal(rootElement.dataset.theme, theme.dark ? 'dark' : 'light');
    assert.equal(rootElement.style.colorScheme, theme.dark ? 'dark' : 'light');
  });
}

test('missing, obsolete or unavailable saved theme falls back safely', () => {
  const fallback = buildVars(THEMES[0].accent, false);
  for (const id of [null, '', 'removed-team', '<script>']) assert.deepEqual(paint(id).variables, fallback);
  assert.deepEqual(paint('mercedes', bootstrap, true).variables, fallback);
});

test('served HTML contains a synchronous theme script ahead of startup content', async t => {
  const server = await createServer({
    root, configFile: false, plugins: [themeStartup()],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null, preTransformRequests: false },
  });
  t.after(() => server.close());
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const html = await server.transformIndexHtml('/', source);
  const match = /<script\b([^>]*\bdata-theme-bootstrap\b[^>]*)>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, 'theme bootstrap is emitted into HTML');
  assert.doesNotMatch(match[1], /\b(?:type|src|async|defer)\s*=/, 'bootstrap must block parsing without a network request');
  assert.ok(html.indexOf(match[0]) < html.indexOf('<body>'), 'saved colors are present before the startup placeholder can paint');
  assert.ok(html.indexOf(match[0]) < html.indexOf('<style>'), 'saved variables precede startup styles');
  assert.deepEqual(paint('mercedes', match[2]).variables, buildVars('#27F4D2', true));
});
