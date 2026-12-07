import { z } from 'zod';

export const syncStation = z.enum(['CENTER', 'ARM', 'BOOM']);
const column = z.string().regex(/^cluster_1_[0-9]{1,3}_[tnd]$/);
const finding = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('document'), code: z.enum(['MODEL_MISSING', 'SERIAL_MISSING', 'DATE_MISSING', 'DATE_INVALID',
    'SOURCE_STATUS_UNCERTAIN', 'SOURCE_IDENTITY_OR_TIME_UNRESOLVED', 'SUPERSEDED_SOURCE_VERSION']),
    columns: z.array(z.union([column, z.enum(['deleted', 'edit_refer_status'])])).max(2) }),
  z.object({ scope: z.literal('point'), code: z.enum(['MISSING', 'INVALID', 'REVERSED_BOUNDS']),
    point: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), label: z.string().min(1).max(240),
    fields: z.array(z.object({ field: z.enum(['RESULT', 'ACTUAL', 'STD', 'MIN', 'MAX']), column })).min(1).max(2) }),
]);
export type RejectionFinding = z.infer<typeof finding>;
export const rejectedDocument = z.object({ station: syncStation, rep_top_id: z.number().int().min(-2147483648).max(2147483647),
  findings: z.array(finding).min(1).max(160) });
export type RejectedDocument = z.infer<typeof rejectedDocument>;
export type RejectionPage = {
  availability: 'AVAILABLE' | 'NOT_RECORDED' | 'UNAVAILABLE'; items: RejectedDocument[];
  page: number; pageSize: number; total: number | null;
};
