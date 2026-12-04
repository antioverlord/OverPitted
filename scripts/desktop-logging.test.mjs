import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createFileLogger, installDesktopLogging } from '../electron/logging.mjs';

function scratch(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ovp-log-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'logs', 'overpitted.log');
}

test('every routed console method writes formatted arguments and errors to the application log', t => {
  const path = scratch(t), logger = createFileLogger({ getLogPath: () => path, now: () => new Date('2026-12-04T03:00:00Z') });
  const target = Object.fromEntries(['log', 'error', 'warn', 'info', 'debug', 'trace'].map(level => [level, () => { throw new Error('stdio must not be called'); }]));
  const original = target.log, stdout = new EventEmitter(), stderr = new EventEmitter();
  const restore = installDesktopLogging({ log: logger, consoleTarget: target, stdout, stderr });
  target.log('hello %s %d', 'world', 12);
  target.error(new Error('upstream failed'));
  target.warn({ source: 'stream', status: 502 });
  target.info('ready'); target.debug('detail'); target.trace('trace message');
  const output = readFileSync(path, 'utf8');
  assert.match(output, /2026-12-04T03:00:00.000Z \[log\] hello world 12/);
  assert.match(output, /\[error\] Error: upstream failed/);
  assert.match(output, /source: 'stream'/);
  for (const level of ['warn', 'info', 'debug', 'trace']) assert.ok(output.includes(`[${level}]`));
  restore();
  assert.equal(target.log, original); assert.equal(stdout.listenerCount('error'), 0); assert.equal(stderr.listenerCount('error'), 0);
});

test('closed pipe errors are logged; other stream failures still surface', t => {
  const path = scratch(t), stream = new EventEmitter(), target = {};
  const restore = installDesktopLogging({ log: createFileLogger({ getLogPath: () => path }), consoleTarget: target, stdout: stream, stderr: stream });
  assert.equal(stream.listenerCount('error'), 1);
  for (const code of ['EPIPE', 'EIO']) assert.doesNotThrow(() => stream.emit('error', Object.assign(new Error('broken launch pipe'), { code })));
  const unexpected = Object.assign(new Error('unexpected storage error'), { code: 'ENOSPC' });
  assert.throws(() => stream.emit('error', unexpected), error => error === unexpected);
  assert.match(readFileSync(path, 'utf8'), /stdio EPIPE/); assert.match(readFileSync(path, 'utf8'), /stdio EIO/);
  restore();
});

test('an unwritable log directory cannot fall back to console or cause recursive failures', () => {
  const logger = createFileLogger({ getLogPath: () => { throw new Error('permission denied'); } });
  const stream = new EventEmitter(), target = {}, restore = installDesktopLogging({ log: logger, consoleTarget: target, stdout: stream, stderr: stream });
  assert.doesNotThrow(() => target.error('original error'));
  assert.doesNotThrow(() => stream.emit('error', Object.assign(new Error('closed'), { code: 'EPIPE' })));
  restore();
  const unavailable = createFileLogger({ getLogPath: () => 'unused/log.txt', mkdir: () => {}, appendFile: () => { throw new Error('disk full'); } });
  assert.doesNotThrow(() => unavailable('still usable'));
});

test('a real process continues logging after its launch stdout and stderr pipes close', async t => {
  const path = scratch(t), moduleUrl = new URL('../electron/logging.mjs', import.meta.url).href;
  const script = `
    import { createFileLogger, installDesktopLogging } from ${JSON.stringify(moduleUrl)};
    const log = createFileLogger({ getLogPath: () => process.argv[1] });
    installDesktopLogging({ log });
    process.stdout.write('ready', () => {
      setTimeout(() => {
        process.stdout.write('after parent closed stdout');
        process.stderr.write('after parent closed stderr');
        console.error(new Error('dependency report after pipe closure'));
        setTimeout(() => { console.info('completed without dialog'); }, 80);
      }, 40);
    });
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, path], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const exited = once(child, 'exit');
  await once(child.stdout, 'data');
  child.stdout.destroy(); child.stderr.destroy();
  const [status, signal] = await exited;
  assert.equal(status, 0); assert.equal(signal, null);
  const output = readFileSync(path, 'utf8');
  assert.match(output, /dependency report after pipe closure/);
  assert.match(output, /completed without dialog/);
  assert.match(output, /stdio E(?:PIPE|IO)/);
});
