import type { EventDetail, EventPage, Filters } from '../../../../backend/src/modules/system-log/contract';
import { getAdminReport } from '../system-errors/system-error-service';

const base = '/api/v1/admin/system-log';
export const systemLogService = {
  list(filters: Filters, cursor: string | null, signal: AbortSignal) {
    const params = cursor ? { cursor } : Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
    return getAdminReport<EventPage>(base, params, signal);
  },
  detail(id: string, snapshot: string, signal: AbortSignal) {
    return getAdminReport<EventDetail>(base + '/' + encodeURIComponent(id), { snapshot }, signal);
  },
};
