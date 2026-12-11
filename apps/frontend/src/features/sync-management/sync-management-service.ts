import { ApiError } from '../../lib/account-service';
import type { SyncControlStatus, SyncHistory } from '../../../../backend/src/modules/sync/sync-pipeline';
import type { ConnectivitySnapshot } from '../../../../backend/src/config/sync-connectivity';
import type { SyncRun, SyncStage } from '../../../../backend/src/modules/sync/sync-pipeline-state';

export type { ConnectivitySnapshot, SyncControlStatus, SyncRun, SyncStage };
export type RunHistory = { items: SyncRun[]; page: number; pageSize: number; total: number; audit: SyncHistory['audit'] };
const base = '/api/v1/admin/sync';

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store' });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, result?.error?.code ?? 'UNKNOWN');
  return result as T;
}

export const syncManagementService = {
  async status(signal: AbortSignal) {
    return (await request<{ data: SyncControlStatus | null }>(base, { signal })).data;
  },
  async connectivity(signal: AbortSignal) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    return (await request<{ data: ConnectivitySnapshot }>(base + '/connectivity', { signal: deadline })).data;
  },
  async history(page: number, signal: AbortSignal) {
    return (await request<{ data: RunHistory }>(base + '/history?page=' + page, { signal })).data;
  },
  async change(revision: string, automatic: boolean | null, cancellation?: AbortSignal) {
    const deadline = AbortSignal.timeout(27_000);
    const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
    const { csrfToken } = await request<{ csrfToken: string }>('/api/v1/auth/csrf', { signal });
    const body = automatic === null ? { revision } : { revision, automatic };
    const path = automatic === null ? '/runs' : '/automatic';
    const { data } = await request<{ data: { runId: string | null; status: SyncControlStatus | null } }>(base + path, {
      method: automatic === null ? 'POST' : 'PATCH', signal,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body),
    });
    return data;
  },
};

export function confirmsAutomatic(status: SyncControlStatus | null): status is SyncControlStatus {
  return Boolean(status?.controlsEnabled && status.effective !== 'UNAVAILABLE' && typeof status.automatic === 'boolean');
}

export async function confirmAutomaticOff(service: Pick<typeof syncManagementService, 'status' | 'change'>, signal: AbortSignal) {
  let mayRetry = true;
  while (true) {
    signal.throwIfAborted();
    const current = await service.status(AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    signal.throwIfAborted();
    if (!confirmsAutomatic(current)) throw new ApiError(503, 'SYNC_OFF_UNCONFIRMED');
    if (!current.automatic) return current;

    try {
      const { status } = await service.change(current.revision, false, signal);
      signal.throwIfAborted();
      if (confirmsAutomatic(status) && status.automatic === false) return status;
      throw new ApiError(503, 'SYNC_OFF_UNCONFIRMED');
    } catch (error) {
      if (!mayRetry || signal.aborted || !(error instanceof ApiError) ||
          error.status !== 409 || error.code !== 'SYNC_STALE') throw error;
      mayRetry = false;
    }
  }
}
