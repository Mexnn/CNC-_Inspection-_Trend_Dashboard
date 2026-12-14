import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import type { EventPage } from '../../../../backend/src/modules/system-log/contract';
import { systemLogService } from '../system-log/system-log-service';
import { formatSyncTime } from './sync-management-time';

export function FormSyncSummary({ onOpenLog, onExpired }: {
  onOpenLog(pendingOnly: boolean): void;
  onExpired(): void;
}) {
  const [page, setPage] = useState<EventPage | null>();

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
      try {
        const result = await systemLogService.list({ category: 'forms', outcome: 'unknown' }, null, signal);
        if (!signal.aborted) setPage(result);
      } catch (error) {
        if (controller.signal.aborted) return;
        setPage(null);
        if (error instanceof ApiError && error.status === 401) {
          controller.abort();
          onExpired();
        }
      }
    };
    void load();
    const timer = setInterval(() => { if (!controller.signal.aborted) void load(); }, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [onExpired]);

  const observedAt = page?.formMonitor?.observedAt;
  const changed = page?.formMonitor?.state === 'verified' ? page.latestFormChanged : undefined;
  const pending = Boolean(page?.items.length);
  const stations = [...new Set(page?.items.flatMap(item => item.formStation ? [item.formStation] : []))].sort();
  const pendingText = 'รอยืนยันความเข้ากันได้จาก Direct Sync';
  const title = changed === false ? 'ยังไม่พบการเปลี่ยนแปลง Form ในรอบล่าสุด'
    : changed === true ? 'พบการเปลี่ยนแปลง Form ในรอบล่าสุด'
      : page === undefined ? 'กำลังตรวจสอบผลการเปลี่ยนแปลง Form'
        : 'ยังยืนยันผลตรวจ Form ล่าสุดไม่ได้';

  return <section className="sync-form-summary" data-pending={pending} aria-label="สรุปการเปลี่ยนแปลง Form">
    <div role="status">
      <strong>{title}</strong>
      {changed !== undefined && observedAt && <p>ตรวจล่าสุด {formatSyncTime(observedAt)}</p>}
      {pending && <p>{stations.length > 0 && !page?.nextCursor ? stations.join(', ') + ' · ' : 'มีการเปลี่ยนแปลง Form ที่'}{pendingText}</p>}
    </div>
    <button type="button" className="button secondary" onClick={() => onOpenLog(pending)}>
      ดูรายละเอียดเพิ่มเติม <ArrowRight size={16} aria-hidden="true" />
    </button>
  </section>;
}
