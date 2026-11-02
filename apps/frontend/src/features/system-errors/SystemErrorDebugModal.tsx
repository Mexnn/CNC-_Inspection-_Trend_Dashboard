import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardCopy, ShieldCheck, X } from 'lucide-react';
import type { SystemErrorRecord } from './system-error-service';
import { diagnoseSystemError, formatErrorDebugInfo } from './system-error-diagnostics';

export function SystemErrorDebugReport({ record }: { record: SystemErrorRecord }) {
  const diagnosis = diagnoseSystemError(record);
  return <>
    <div className="system-error-debug-summary">
      <span className="system-error-evidence-label">POSTGRESQL / PERSISTED INCIDENT</span>
      <code className="system-error-debug-code">{record.error_code ?? 'ไม่มีรหัสข้อผิดพลาด'}</code>
      <p>{diagnosis.meaning}</p>
    </div>
    <div className="system-error-debug-guide">
      <h3>จุดเริ่มต้นการตรวจสอบ</h3>
      <p>{diagnosis.guidance}</p>
      {diagnosis.emitter && <p>ไฟล์ที่ส่งเหตุการณ์: <code>{diagnosis.emitter}</code></p>}
      {diagnosis.componentFile && <p>ส่วนที่รายงาน: <code>{diagnosis.componentFile}</code></p>}
    </div>
    <h3 className="system-error-debug-report-title">ข้อมูล Debug ที่บันทึกได้</h3>
    <pre className="system-error-debug-report" aria-label="ข้อความ Debug ของเหตุการณ์"><code>{formatErrorDebugInfo(record)}</code></pre>
    <p className="system-error-debug-note"><ShieldCheck size={16} aria-hidden="true"/>
      ข้อมูลด้านบนมาจากบันทึกที่จัดเก็บจริงและคำอธิบายประกอบของระบบ ไม่ใช่ Stack Trace
      หรือบรรทัดโค้ดต้นเหตุ หากเหตุการณ์นั้นไม่ได้บันทึกไว้ ระบบจะไม่สร้างข้อมูลขึ้นมาเอง
    </p>
  </>;
}

export function SystemErrorDebugModal({ record, onClose, onCopy, copied }: {
  record: SystemErrorRecord;
  onClose: () => void;
  onCopy: () => void;
  copied: string;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLButtonElement>('[data-debug-close]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab' && dialog) {
        const controls = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled),[href], [tabindex]:not([tabindex="-1"])')];
        if (!controls.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  return createPortal(
    <div className="system-error-debug-shade" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={dialogRef} className="system-error-debug-dialog" role="dialog" aria-modal="true"
        aria-labelledby="system-error-debug-heading" aria-describedby="system-error-debug-subtitle">
        <header className="system-error-debug-header">
          <div>
            <span className="system-error-evidence-label">INCIDENT / #{record.error_log_id}</span>
            <h2 id="system-error-debug-heading">ข้อมูลเพิ่มเติมสำหรับ Debug</h2>
            <p id="system-error-debug-subtitle">แสดงข้อมูลของเหตุการณ์ที่เลือก โดยไม่ต้องคัดลอกออกไปอ่าน</p>
          </div>
          <button className="button secondary" type="button" data-debug-close onClick={onClose}
            aria-label="ปิดข้อมูล Debug"><X size={17} aria-hidden="true"/> ปิด</button>
        </header>
        <div className="system-error-debug-content"><SystemErrorDebugReport record={record}/></div>
        <footer className="system-error-debug-actions">
          <button className="button secondary" type="button" onClick={onCopy}>
            <ClipboardCopy size={16} aria-hidden="true"/> คัดลอกข้อมูลสำหรับ Debug
          </button>
          {copied && <span role="status">{copied}</span>}
        </footer>
      </section>
    </div>,
    document.body,
  );
}
