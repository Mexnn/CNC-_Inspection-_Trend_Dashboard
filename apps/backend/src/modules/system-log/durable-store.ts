import type { PrismaClient } from '../../generated/prisma/client.js';
import { durableActionPredicate, durableEvent, durableTarget, type DurableEvent } from './durable-event.js';

const columns = 'id text, action text, "occurredAt" text, details jsonb';
export const archiveBatchSize = 64;
export const eventKey = ({ action, id }: DurableEvent) => action + ':' + id;

/** A conflict is accepted only after the stored immutable payload has been compared. */
export function createDurableStore(db: Pick<PrismaClient, '$transaction'>) {
  return {
    async write(events: DurableEvent[]) {
      if (!events.length || events.length > archiveBatchSize) throw Error('SYSTEM_LOG_BATCH_SIZE');
      const data = JSON.stringify(events.map(event => durableEvent.parse(event)));
      return db.$transaction(async tx => {
        await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '1200ms'");
        await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '500ms'");
        await tx.$executeRawUnsafe(`
          INSERT INTO public.activity_logs (user_id, action, target_table, target_id, details, occurred_at)
          SELECT u.user_id, e.action, $2, e.id, e.details, e."occurredAt"::timestamptz
          FROM jsonb_to_recordset($1::jsonb) AS e(${columns})
          LEFT JOIN public.users u ON u.user_id = (e.details->>'actor')::bigint
          ON CONFLICT (action, target_id) WHERE ${durableActionPredicate} DO NOTHING`, data, durableTarget);
        const rows = await tx.$queryRawUnsafe<{ same: boolean }[]>(`
          SELECT (l.target_table = $2 AND l.details = e.details
            AND l.occurred_at = e."occurredAt"::timestamptz) IS TRUE AS same
          FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS input(payload, ordinal)
          CROSS JOIN LATERAL jsonb_to_record(input.payload) AS e(${columns})
          LEFT JOIN public.activity_logs l ON l.action=e.action AND l.target_id=e.id
            AND ${durableActionPredicate.replace('action', 'l.action')}
          ORDER BY input.ordinal`, data, durableTarget);
        return rows.map(row => row.same);
      }, { maxWait: 350, timeout: 2900 });
    },
  };
}
