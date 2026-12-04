import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { format } from 'node:util';

/** GUI logging must not depend on the lifetime of the terminal that launched it. */
export function createFileLogger({ getLogPath, appendFile = appendFileSync, mkdir = mkdirSync, now = () => new Date() }) {
  return (...args) => {
    try {
      const path = getLogPath();
      mkdir(dirname(path), { recursive: true });
      appendFile(path, `${now().toISOString()} ${format(...args)}\n`, 'utf8');
    } catch {
      // Logging must remain best effort, including when the user's log directory is unavailable.
      // Never fall back to console/stdout/stderr: those may be the closed pipe that caused this log.
    }
  };
}

/** Route the console (including dependency logs) away from GUI launch pipes. */
export function installDesktopLogging({ log, consoleTarget = console, stdout = process.stdout, stderr = process.stderr }) {
  const originals = new Map();
  for (const level of ['log', 'error', 'warn', 'info', 'debug', 'trace']) {
    originals.set(level, consoleTarget[level]);
    consoleTarget[level] = (...args) => log(`[${level}] ${format(...args)}`);
  }
  const streams = [...new Set([stdout, stderr])].filter(stream => typeof stream?.on === 'function');
  const handlers = streams.map(stream => {
    const handler = error => {
      if (error?.code === 'EPIPE' || error?.code === 'EIO') {
        log(`[stdio ${error.code}]`, error);
        return;
      }
      // Preserve visibility of unexpected stream errors instead of hiding unrelated failures.
      throw error;
    };
    stream.on('error', handler);
    return [stream, handler];
  });
  return () => {
    for (const [level, original] of originals) consoleTarget[level] = original;
    for (const [stream, handler] of handlers) stream.removeListener('error', handler);
  };
}
