import { z } from 'zod';
import { syncStageSchema, syncStationSchema, type SyncRun, type SyncSettings } from '../sync/sync-pipeline-state.js';

export const lifecycleActions = ['SERVICE_STARTED', 'SERVICE_STOPPED', 'WORKER_STARTED', 'WORKER_STOPPED'] as const;
export const syncActions = ['SYNC_RUN_ARCHIVED', 'SYNC_AUTO_CHANGED'] as const;
export const durableActions = [...syncActions, ...lifecycleActions];
export const actionListSql = (actions: readonly (typeof durableActions)[number][]) => actions.map(action => "'" + action + "'").join(', ');
export const durableActionPredicate = 'action IN (' + actionListSql(durableActions) + ')';
export const durableTarget = 'system_log_v1';

export const eventUuid = z.uuid().refine(value => value === value.toLowerCase());
const at = z.iso.datetime();
const actor = z.string().refine(value => /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const counters = syncStationSchema.pick({
  station: true, scanned: true, persisted: true, insert: true, update: true, skip: true, held: true,
}).extend({ deleteIneligible: z.number().int().nonnegative().optional() });
const archiveStage = syncStageSchema.pick({ error: true }).extend({ stations: z.array(counters).max(3) });
const runDetails = z.strictObject({
  trigger: z.enum(['AUTO', 'MANUAL']), actor: actor.nullable(), startedAt: at, endedAt: at,
  outcome: z.enum(['COMPLETE', 'FAILED', 'PARTIAL', 'BUSY', 'INTERRUPTED']),
  error: z.string().regex(/^[A-Z0-9_]{1,64}$/).nullable(),
  sync1: archiveStage.nullable(), sync2: archiveStage.nullable(), direct: archiveStage.nullable().optional(),
});
const autoDetails = z.strictObject({ automatic: z.boolean(), actor });
const lifecycleDetails = z.strictObject({
  component: z.enum(['backend', 'sync-worker', 'import-worker']),
  result: z.enum(['ready', 'graceful', 'failed', 'unknown']),
  exitCode: z.number().int().nullable().optional(),
  signal: z.string().regex(/^SIG[A-Z0-9]{1,12}$/).nullable().optional(),
});
const base = { id: eventUuid, occurredAt: at };
export const canonicalTimestamp = (value: string) => value.replace(/(?:\.(\d+))?Z$/,
  (_, fraction?: string) => '.' + (fraction ?? '').padEnd(6, '0').slice(0, 6) + 'Z');
const runEvent = z.strictObject({ ...base, action: z.literal('SYNC_RUN_ARCHIVED'), details: runDetails });
const autoEvent = z.strictObject({ ...base, action: z.literal('SYNC_AUTO_CHANGED'), details: autoDetails });
const lifecycleEvent = z.strictObject({ ...base, action: z.enum(lifecycleActions), details: lifecycleDetails }).refine(event => {
  const started = event.action.endsWith('STARTED');
  return (event.details.component === 'backend') === event.action.startsWith('SERVICE_') &&
    started === (event.details.result === 'ready') &&
    (!started || (event.details.exitCode === undefined && event.details.signal === undefined));
});
export const durableEvent = z.union([runEvent, autoEvent, lifecycleEvent]).refine(event =>
  event.action !== 'SYNC_RUN_ARCHIVED' || (canonicalTimestamp(event.occurredAt) === canonicalTimestamp(event.details.endedAt) &&
    Date.parse(event.details.endedAt) >= Date.parse(event.details.startedAt)));
export type DurableEvent = z.infer<typeof durableEvent>;
export type LifecycleEvent = z.infer<typeof lifecycleEvent>;
export type LifecycleSink = (event: LifecycleEvent) => void;

export function persistedSyncEvents(state: SyncSettings) {
  const events: DurableEvent[] = [];
  let skipped = 0;
  for (const run of state.runs) {
    if (run.outcome === 'RUNNING') continue;
    const stage = (value: SyncRun['sync1']) => value && archiveStage.parse({
      ...value, stations: value.stations.map(row => row.removedReasons ? row : { ...row, deleteIneligible: undefined }),
    });
    const parsed = durableEvent.safeParse({
      id: run.id.toLowerCase(), action: 'SYNC_RUN_ARCHIVED', occurredAt: run.endedAt,
      details: {
        trigger: run.trigger, actor: run.trigger === 'MANUAL' ? actor.safeParse(run.actor).data ?? null : null,
        startedAt: run.startedAt, endedAt: run.endedAt, outcome: run.outcome, error: run.error,
        sync1: stage(run.sync1), sync2: stage(run.sync2),
        ...(run.direct !== undefined && { direct: stage(run.direct) }),
      },
    });
    if (parsed.success && run.error !== 'SYNC_RUN_RECOVERY_PENDING') events.push(parsed.data);
    else skipped++;
  }
  for (const change of state.audit) {
    if (!change.id) continue;
    const parsed = autoEvent.safeParse({
      id: change.id.toLowerCase(), action: 'SYNC_AUTO_CHANGED', occurredAt: change.at,
      details: { automatic: change.automatic, actor: change.actor },
    });
    if (parsed.success) events.push(parsed.data);
    else skipped++;
  }
  return { events, skipped };
}

export function workerStopResult(code: number | null, signal: NodeJS.Signals | null, drained: boolean) {
  if (signal || (code !== null && code !== 0)) return 'failed';
  return code === 0 && drained ? 'graceful' : 'unknown';
}
