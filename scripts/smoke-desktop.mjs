// Keep GUI Electron stdout/stderr backed by files even if the launching terminal closes.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [entry, ...args] = process.argv.slice(2);
if (!entry || !/^smoke-[a-z0-9-]+\.cjs$/.test(basename(entry)) || resolve(root, entry) !== resolve(root, 'scripts', basename(entry))) {
  throw new Error('Usage: node scripts/smoke-desktop.mjs scripts/smoke-NAME.cjs [arguments]');
}
const logs = resolve(root, '.cache', 'desktop-test-logs');
mkdirSync(logs, { recursive: true });
const name = basename(entry, '.cjs') + (args.includes('--normal-motion') ? '-normal' : '');
const output = openSync(resolve(logs, name + '.stdout.log'), 'w');
const errors = openSync(resolve(logs, name + '.stderr.log'), 'w');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
try {
  const child = spawn(resolve(root, 'node_modules/electron/dist/electron.exe'), [resolve(root, entry), ...args], {
    cwd: root, env, windowsHide: true, stdio: ['ignore', output, errors],
  });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => {
    process.exitCode = code ?? 1;
    console.log(`${name}: exit ${code}; logs in ${logs}`);
  });
} finally {
  // Child inherited its own handles to these files; it never writes to a temporary PTY pipe.
  closeSync(output);
  closeSync(errors);
}
