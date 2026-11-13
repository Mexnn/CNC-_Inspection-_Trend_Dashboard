import { useState } from 'react';
import { Check, ChevronRight, ClipboardCopy } from 'lucide-react';
import type { SystemErrorRecord } from './system-error-service';
import { diagnoseSystemError, errorSeverityLabel, errorSourceLabel } from './system-error-diagnostics';

const thaiDate = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });
const thaiClock = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const priorityLabels={context:'ตรวจสอบบริบท',review:'ควรตรวจสอบ',urgent:'เร่งตรวจ'} as const;
const categoryLabels={authentication:'Authentication',authorization:'Security',database:'Database',worker:'Worker',frontend:'Frontend',application:'Application'} as const;
const severityNames: Record<string, string> = {
  warning: 'เฝ้าระวัง',
  error: 'ข้อผิดพลาด',
  critical: 'ร้ายแรง',
};
const sourceNames: Record<string, { thai: string; technical: string }> = {
  frontend: { thai: 'หน้าเว็บ', technical: 'Frontend' },
  backend: { thai: 'เซิร์ฟเวอร์', technical: 'Backend' },
  database: { thai: 'ฐานข้อมูล', technical: 'Database' },
  worker: { thai: 'ตัวประมวลผล', technical: 'Worker' },
};

export function shortRequestId(value: string | null) {
  if (!value) return null;
  return value.length > 18 ? value.slice(0, 8) + '…' + value.slice(-4) : value;
}

/** Supports modern secure-context clipboard and legacy LAN HTTP browser sessions. */
export async function copyIncidentRequestId(value: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch { /* Fall back to a user-initiated copy for non-secure LAN sessions. */ }
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const field = document.createElement('textarea');
  field.value = value;
  field.readOnly = true;
  field.style.position = 'fixed';
  field.style.left = '-9999px';
  field.style.opacity = '0';
  try {
    document.body.appendChild(field);
    field.focus();
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

type Props = {
  items: SystemErrorRecord[];
  onOpen: (id: string) => void;
};

export function SystemErrorTable({ items, onOpen }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFailedId, setCopyFailedId] = useState<string | null>(null);

  async function copyRequestId(item: SystemErrorRecord) {
    if (!item.request_id) return;
    if (await copyIncidentRequestId(item.request_id)) {
      setCopiedId(item.error_log_id);
      setCopyFailedId(null);
    } else {
      setCopiedId(null);
      setCopyFailedId(item.error_log_id);
    }
  }

  return (
    <div className="table-wrap system-errors-table-wrap">
      <table className="system-errors-table">
        <caption className="system-errors-sr-only">รายการบันทึกข้อผิดพลาดระบบ เรียงจากรายการใหม่ล่าสุด</caption>
        <thead>
          <tr>
            <th scope="col">วันและเวลา</th>
            <th scope="col">เหตุการณ์และคำอธิบาย</th>
            <th scope="col">ระดับ</th>
            <th scope="col">แหล่งที่มา</th>
            <th scope="col">การดำเนินการ</th>
          </tr>
        </thead>
        <tbody>
          {items.map(item => {
            const severity = severityNames[item.severity] ?? errorSeverityLabel(item.severity);
            const source = sourceNames[item.source];
            const explanation = diagnoseSystemError(item).meaning;
            const copied = copiedId === item.error_log_id;
            const copyFailed = copyFailedId === item.error_log_id;
            return (
              <tr key={item.error_log_id}>
                <td className="system-errors-date-cell">
                  <time dateTime={item.occurred_at}>
                    <span className="system-errors-date">{thaiDate.format(new Date(item.occurred_at))}</span>
                    <span className="system-errors-clock">{thaiClock.format(new Date(item.occurred_at))} น.</span>
                  </time>
                </td>
                <td className="system-errors-event-cell">
                  <code className="system-errors-event-code">{item.error_code ?? 'ไม่มีรหัสเหตุการณ์'}</code>
                  <span className="system-error-thai-meaning">{explanation}</span>
                  {item.category && item.priority && <span className={'system-health-classification '+item.priority} title="การจัดประเภทเพื่อช่วยตรวจสอบ ไม่ใช่สถานะปิดเหตุการณ์">{categoryLabels[item.category]} · {priorityLabels[item.priority]}</span>}
                </td>
                <td className="system-errors-severity-cell">
                  <span className={'system-severity system-severity-compact ' + item.severity} title={errorSeverityLabel(item.severity)}>
                    <span className="system-severity-dot" aria-hidden="true" />
                    {severity}
                  </span>
                </td>
                <td className="system-errors-source-cell">
                  <span className="system-errors-source-label">{source?.thai ?? errorSourceLabel(item.source)}</span>
                  {source && <span className="system-errors-source-technical">{source.technical}</span>}
                </td>
                <td className="system-errors-action-cell">
                  <button
                    className="system-errors-open-button"
                    type="button"
                    onClick={() => onOpen(item.error_log_id)}
                    aria-label={'ดูรายละเอียด ' + (item.error_code ?? 'เหตุการณ์')}
                  >
                    ดูรายละเอียด <ChevronRight size={15} aria-hidden="true" />
                  </button>
                  <div className="system-errors-request-line">
                    {item.request_id ? (
                      <>
                        <span className="system-errors-request-id" title={item.request_id}>
                          ID: {shortRequestId(item.request_id)}
                        </span>
                        <button
                          className="system-errors-copy-button"
                          type="button"
                          title="คัดลอก Request ID เต็ม"
                          aria-label={'คัดลอก Request ID ของ ' + (item.error_code ?? 'เหตุการณ์')}
                          onClick={() => void copyRequestId(item)}
                        >
                          {copied ? <Check size={14} aria-hidden="true" /> : <ClipboardCopy size={14} aria-hidden="true" />}
                        </button>
                      </>
                    ) : <span className="system-errors-no-id">ไม่มี Request ID</span>}
                  </div>
                  {copied && <span className="system-errors-copy-state" role="status">คัดลอกแล้ว</span>}
                  {copyFailed && <span className="system-errors-copy-state failed" role="alert">คัดลอกไม่ได้</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
