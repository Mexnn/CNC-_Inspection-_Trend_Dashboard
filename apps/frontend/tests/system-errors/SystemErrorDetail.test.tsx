import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SystemErrorDetail } from '../../src/features/system-errors/SystemErrorDetail';
import { SystemErrorDebugReport } from '../../src/features/system-errors/SystemErrorDebugModal';
import { diagnoseSystemError, diagnosticContext, formatErrorDebugInfo, errorSeverityLabel, errorSourceLabel } from '../../src/features/system-errors/system-error-diagnostics';
import type { SystemErrorRecord } from '../../src/features/system-errors/system-error-service';

const incident: SystemErrorRecord = {
  error_log_id: '9', occurred_at: '2026-11-02T03:00:00.000Z', severity: 'error',
  source: 'frontend', error_code: 'CLIENT_API_FAILURE', request_id: 'req_9',
  http_status: null, page_path: '/system-errors',
  message_th: 'พบข้อผิดพลาดในระบบ',
  safe_context: { component: 'system_errors' },
};
it('shows the persisted error code before any context and never shows raw JSON', () => {
  const html = renderToStaticMarkup(<SystemErrorDetail record={incident} onClose={() => {}} />);
  expect(html).toContain('CLIENT_API_FAILURE');
  expect(html).toContain('คัดลอกข้อมูลสำหรับ Debug');
  expect(html).toContain('ดูข้อมูลเพิ่มเติม');
  expect(html).toContain('system_errors');
  expect(html).toContain('ไม่ได้เก็บ Exception Stack');
  expect(html).not.toContain('&#x27;component&#x27;');
  expect(html).not.toContain('{&quot;component&quot;');
});
it('labels known event emitters as investigation starting points, not proven failing lines', () => {
  const view = diagnoseSystemError(incident);
  expect(view.emitter).toBe('apps/frontend/src/lib/client-telemetry.ts');
  expect(view.componentFile).toBe('apps/frontend/src/features/system-errors/');
  expect(formatErrorDebugInfo(incident)).toContain('Request ID: req_9');
});it('explains import worker and storage failures in Thai without inventing exception details', () => {
  const events = [
    ['IMPORT_WORKER_UNAVAILABLE', 'Worker', 'Import Worker'],
    ['IMPORT_PROCESSING_FAILED', 'นำเข้าผู้ใช้', 'Batch'],
    ['IMPORT_FILE_INTEGRITY_FAILED', 'ไฟล์นำเข้า', 'ไฟล์'],
    ['IMPORT_STORAGE_FAILED', 'จัดเก็บ', 'Storage'],
    ['TELEMETRY_STORAGE_UNAVAILABLE', 'Browser', 'PostgreSQL'],
  ];
  for (const [code, meaning, guidance] of events) {
    const diagnosis = diagnoseSystemError({...incident,error_code:code});
    expect(diagnosis.meaning).toContain(meaning);
    expect(diagnosis.guidance).toContain(guidance);
    expect(diagnosis.emitter).toBeTruthy();
  }
  expect(errorSeverityLabel('critical')).toBe('ร้ายแรง (Critical)');
  expect(errorSourceLabel('database')).toBe('ฐานข้อมูล (Database)');
  expect(formatErrorDebugInfo(incident)).toContain('หน้าเว็บ (Frontend)');
});
it('keeps unknown codes and missing evidence truthful', () => {
  const unknown = {...incident,error_code:null,request_id:null,safe_context:null};
  const text = formatErrorDebugInfo(unknown);
  expect(text).toContain('ไม่มีรหัส');
  expect(text).toContain('not recorded');
  expect(diagnoseSystemError(unknown).emitter).toBeNull();
  expect(diagnosticContext(unknown)).toEqual([]);
});
it('the on-screen debug report uses the same persisted, sanitized content as Copy', () => {
  const html = renderToStaticMarkup(<SystemErrorDebugReport record={incident} />);
  expect(html).toContain('ข้อมูล Debug ที่บันทึกได้');
  expect(html).toContain('CLIENT_API_FAILURE');
  expect(html).toContain('req_9');
  expect(html).toContain('apps/frontend/src/lib/client-telemetry.ts');
  expect(html).toContain('not recorded (cannot reconstruct)');
  expect(html).not.toContain('Error: QA controlled');
});
it('never prints arbitrary raw context or secret values in debug export or UI', () => {
  const malicious = {...incident,safe_context:{component:'system_errors',password:'secret_value',
    operation:'normal',sql:'select * from users',retryable:false,request_body:'token=secret'}};
  const text = formatErrorDebugInfo(malicious);
  const html = renderToStaticMarkup(<SystemErrorDetail record={malicious} onClose={() => {}}/>);
  const reportHtml = renderToStaticMarkup(<SystemErrorDebugReport record={malicious} />);
  for (const value of ['secret_value','select *','token=secret','password','request_body']) {
    expect(text).not.toContain(value);
    expect(html).not.toContain(value);
    expect(reportHtml).not.toContain(value);
  }
  expect(text).toContain('ลองซ้ำได้: false');
});
