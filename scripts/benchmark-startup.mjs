/** Compare player ASAR startup with isolated profiles; never touches a player's save. */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { target: { type: 'string' }, runs: { type: 'string', default: '3' }, label: { type: 'string', default: 'startup' } } });
if (!values.target) throw new Error('Usage: node scripts/benchmark-startup.mjs --target <player-folder> [--runs 3] [--label name]');
const runs = Number(values.runs);
if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error('runs must be an integer from 1 to 20');
if (!/^[a-z0-9-]+$/i.test(values.label)) throw new Error('label must contain letters, digits or hyphens');
const target = resolve(values.target), archive = join(target, 'resources', 'app.asar');
const output = join(root, '.cache', 'startup-performance', `${values.label}-${randomUUID()}`);
mkdirSync(output, { recursive: true });
const results = [];
for (let i = 1; i <= runs; i++) {
  const reportFile = join(output, `run-${i}.json`), log = openSync(join(output, `run-${i}.log`), 'w');
  const env = { ...process.env, OVP_BENCH_STARTED: String(Date.now()) };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    await new Promise((done, reject) => {
      const child = spawn(join(root, 'node_modules/electron/dist/electron.exe'), [join(root, 'scripts/smoke-startup-benchmark.cjs'), archive, reportFile, join(output, `profile-${i}`)], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? done() : reject(new Error(`Run ${i} failed (${code}); see ${reportFile}`)));
    });
  } finally { closeSync(log); }
  const result = JSON.parse(readFileSync(reportFile, 'utf8'));
  results.push(result);
  console.log(`Run ${i}: window ${result.windowShownMs} ms; interactive ${result.interactiveMs} ms`);
}
const medianOf = key => {
  const sorted = results.map(result => result[key]).sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};
const report = { target, runs, method: 'Same Electron runtime loading the exact player ASAR; fresh profile per run, OS disk cache not flushed. Ready means the news page exists, navigation is enabled and the startup shutter is hidden; remote news content need not have loaded.', results, median: Object.fromEntries(['windowShownMs', 'interactiveMs', 'afterShowMs'].map(key => [key, medianOf(key)])) };
writeFileSync(join(output, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ median: report.median, report: join(output, 'summary.json') }));
