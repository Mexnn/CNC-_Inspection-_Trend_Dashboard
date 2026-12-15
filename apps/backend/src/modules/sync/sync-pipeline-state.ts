import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const historyLimit = 100;
const date = z.iso.datetime();
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const code = z.string().regex(/^[A-Z0-9_]{1,64}$/);
const actor = z.string().regex(/^[0-9]{1,20}$/);
export const syncStationSchema = z.object({
  station: z.enum(['CENTER', 'ARM', 'BOOM']),
  scanned: count, persisted: count.nullable(), insert: count, update: count, skip: count,
  excluded: count.nullable(), deleteIneligible: count, held: count,
  reasons: z.record(code, count),
  removedReasons: z.record(code, count).optional(),
  holdReasons: z.record(code, count).optional(),
});
export const syncStageSchema = z.object({
  status: z.enum(['COMPLETE', 'PARTIAL', 'FAILED', 'BUSY', 'UNCONFIRMED']),
  attempt: date, success: date.nullable(), elapsedMs: count, error: code.nullable(),
  stations: z.array(syncStationSchema).max(3),
  scope: z.object({
    changes: z.array(z.object({ station: z.enum(['CENTER', 'ARM', 'BOOM']), formId: count, revision: count, change: code })).max(24),
    issue: z.object({ relation: z.string().regex(/^public\.report_\d+$/),
      columns: z.array(z.string().max(63)).max(24).optional() }).nullable(),
    truncated: z.boolean(),
  }).optional(),
});
const run = z.object({
  id: z.uuid(), trigger: z.enum(['AUTO', 'MANUAL']), actor: actor.nullable(), startedAt: date,
  endedAt: date.nullable(), outcome: z.enum(['RUNNING', 'COMPLETE', 'FAILED', 'PARTIAL', 'BUSY', 'INTERRUPTED']),
  phase: z.enum(['DIRECT', 'SYNC1', 'OFFSET', 'SYNC2', 'DONE']), error: code.nullable(),
  sync1: syncStageSchema.nullable(), sync2: syncStageSchema.nullable(), direct: syncStageSchema.nullable().optional(),
});
const audit = z.object({ at: date, actor, automatic: z.boolean(), id: z.uuid().optional() });
const schema = z.object({
  version: z.literal(1), revision: z.uuid(), automatic: z.boolean(),
  sync1Success: date.nullable(), sync2Success: date.nullable(), directSuccess: date.nullable().optional(),
  runs: z.array(run).max(2 * historyLimit), audit: z.array(audit).max(historyLimit),
});
export type SyncStage = z.infer<typeof syncStageSchema>;
export type SyncRun = z.infer<typeof run>;
export type SyncSettings = z.infer<typeof schema>;
export const syncActorValid = (value: string) => actor.safeParse(value).success;

const defaultFile = fileURLToPath(new URL('../../../../../.secrets/sync-management.json', import.meta.url));
const empty = (): SyncSettings => ({
  version: 1, revision: randomUUID(), automatic: false, sync1Success: null, sync2Success: null, runs: [], audit: [],
});
export function readSyncSettings(file = defaultFile): SyncSettings {
  if (statSync(file).size > 2_000_000) throw Error('SYNC_STATE_INVALID');
  const data = readFileSync(file);
  if (data.length > 2_000_000) throw Error('SYNC_STATE_INVALID');
  return schema.parse(JSON.parse(data.toString('utf8')));
}

export function openSyncSettings(file = defaultFile) {
  let state: SyncSettings;
  let diagnostic: string | null = null;
  try {
    state = readSyncSettings(file);
  } catch (error) {
    diagnostic = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'SYNC_STATE_ABSENT' : 'SYNC_STATE_INVALID';
    state = empty();
  }
  function save(next: SyncSettings) {
    let directRuns = 0;
    const runs = next.runs.filter(run => run.direct === undefined || ++directRuns <= historyLimit);
    const bounded = schema.parse({ ...next, runs, audit: next.audit.slice(0, historyLimit) });
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.' + randomUUID() + '.tmp';
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try { writeFileSync(fd, JSON.stringify(bounded) + '\n'); fsyncSync(fd); }
      finally { closeSync(fd); }
      renameSync(temp, file);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* Retain the primary storage error. */ }
      throw error;
    }
    state = bounded;
    diagnostic = null;
  }
  return { read: () => state, diagnostic: () => diagnostic, save };
}
