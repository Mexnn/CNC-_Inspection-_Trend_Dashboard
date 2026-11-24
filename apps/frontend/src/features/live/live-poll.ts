import { dashboardService } from '../dashboard/dashboard-service';
import type { SectionId } from '../dashboard/dashboard-types';
import type { LiveSnapshot } from './live-types';

export type LiveSection = SectionId;
export const LIVE_REQUEST_TIMEOUT_MS = 8_000;

/** Time-bound one section independently, including an API that ignores AbortSignal. */
export class LiveRequestTimeoutError extends Error {
  constructor(readonly section: LiveSection) {
    super(`${section.toUpperCase()} request timed out`);
    this.name = 'LiveRequestTimeoutError';
  }
}

export async function fetchLiveWithinDeadline(
  section: LiveSection,
  parentSignal: AbortSignal,
  timeoutMs = LIVE_REQUEST_TIMEOUT_MS,
  fetchLive: (section: LiveSection, signal: AbortSignal) => Promise<LiveSnapshot> = dashboardService.live,
): Promise<LiveSnapshot> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
  if (parentSignal.aborted) throw parentSignal.reason ?? new DOMException('Aborted', 'AbortError');

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const cancellation = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      controller.abort();
      reject(parentSignal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    parentSignal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      controller.abort();
      reject(new LiveRequestTimeoutError(section));
    }, timeoutMs);
    if (parentSignal.aborted) onAbort();
  });

  try {
    return await Promise.race([fetchLive(section, controller.signal), cancellation]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) parentSignal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

/** Pure policy calculation. Disabled until the factory confirms an acceptable inactivity interval. */
export function inspectionFreshness(
  sourceTimestampMillis: number | null,
  nowMillis: number,
  staleAfterMinutes: number | null,
): 'unconfigured' | 'no-data' | 'fresh' | 'stale' | 'clock-skew' {
  if (staleAfterMinutes === null || !Number.isFinite(staleAfterMinutes) || staleAfterMinutes <= 0) return 'unconfigured';
  if (sourceTimestampMillis === null || !Number.isFinite(sourceTimestampMillis)) return 'no-data';
  if (sourceTimestampMillis > nowMillis) return 'clock-skew';
  return nowMillis - sourceTimestampMillis >= staleAfterMinutes * 60_000 ? 'stale' : 'fresh';
}
