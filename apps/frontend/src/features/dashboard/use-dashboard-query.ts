import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiError } from '../../lib/account-service';

/** One bounded result per block. Activity keeps it in memory for the current signed-in workspace. */
export function useDashboardQuery<T>(key: string | null, generation: number, retry: number,
  read: (signal: AbortSignal) => Promise<T>, onSessionExpired: () => void, enabled = true) {
  const attempt = key === null ? null : JSON.stringify([key, generation, retry]);
  const completed = useRef<string | null>(null);
  const [data, setData] = useState<{ key: string; value: T }>();
  const [status, setStatus] = useState<{ attempt: string; error: Error | null }>();
  const readLatest = useEffectEvent(read);
  const expire = useEffectEvent(onSessionExpired);

  useEffect(() => {
    if (key === null) {
      completed.current = null;
      setData(undefined);
      return;
    }
    if (!enabled || attempt === null || completed.current === attempt) return;
    const controller = new AbortController();
    void readLatest(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      completed.current = attempt;
      setData({ key, value });
      setStatus({ attempt, error: null });
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 401) expire();
      completed.current = attempt;
      setStatus({ attempt, error: reason instanceof Error ? reason : new Error('โหลดข้อมูลไม่สำเร็จ') });
    });
    return () => controller.abort();
  }, [key, attempt, enabled]);

  const settled = status?.attempt === attempt;
  return {
    data: data?.key === key ? data?.value : undefined,
    error: settled ? status?.error ?? null : null,
    loading: attempt !== null && !settled,
  };
}
