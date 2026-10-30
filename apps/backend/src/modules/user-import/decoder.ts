import { Worker } from 'node:worker_threads';
import type { DecodedImportRow } from './contracts.js';

export class InvalidImportWorkbook extends Error {
  constructor(public readonly code: string) { super(code); }
}

/**
 * Decodes bounded XLSX bytes; callers supply database IDs to the pure validator.
 * Worker heap limits do not cover native Buffers. ZIP expansion is counted while
 * streaming and the 5 MiB input is cloned once, but this is not a hard RSS limit.
 */
export function decodeUserImportWorkbook(bytes: Buffer): Promise<DecodedImportRow[]> {
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) return Promise.reject(new InvalidImportWorkbook('FILE_TOO_LARGE_OR_EMPTY'));
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  const worker = new Worker(new URL(`./decoder-worker.${extension}`, import.meta.url), {
    workerData: bytes,
    resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, rows?: DecodedImportRow[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error); else resolve(rows ?? []);
    };
    const timer = setTimeout(() => finish(new InvalidImportWorkbook('PARSE_TIMEOUT')), 10_000);
    worker.once('message', (result: { rows?: DecodedImportRow[]; error?: string }) => result.error ? finish(new InvalidImportWorkbook(result.error)) : finish(undefined, result.rows));
    worker.once('error', () => finish(new InvalidImportWorkbook('INVALID_XLSX')));
    worker.once('exit', () => finish(new InvalidImportWorkbook('INVALID_XLSX')));
  });
}
