import type { SystemErrorRecord } from './system-error-service';

type Diagnosis = { meaning: string; guidance: string; emitter: string };
const known: Record<string, Diagnosis> = {
  CLIENT_RUNTIME_ERROR: {
    meaning: 'JavaScript เกิดข้อผิดพลาดระหว่างทำงานที่ไม่ได้รับการจัดการ',
    guidance: 'ตรวจ Browser Console และโค้ดของหน้าที่พบเหตุการณ์ โดยเทียบเวลากับ Request ID',
    emitter: 'apps/frontend/src/lib/client-telemetry.ts',
  },
  CLIENT_UNHANDLED_REJECTION: {
    meaning: 'Promise ถูกปฏิเสธโดยไม่มีส่วนจัดการข้อผิดพลาด',
    guidance: 'ตรวจ Promise, async/await และ Browser Console ในหน้าที่เกิดเหตุ',
    emitter: 'apps/frontend/src/lib/client-telemetry.ts',
  },
  CLIENT_API_FAILURE: {
    meaning: 'Frontend พบการตอบกลับ API ที่มีสถานะผิดพลาดฝั่ง Server (5xx)',
    guidance: 'ค้นหา Backend incident ที่เวลาเดียวกัน และตรวจ API/Network โดยใช้ Request ID ที่มีอยู่',
    emitter: 'apps/frontend/src/lib/client-telemetry.ts',
  },
  LOGIN_FAILURE_BURST: {
    meaning: 'มีการลองรหัสผ่านผิดถี่มากในช่วงเวลาเดียวกัน (สัญญาณเฝ้าระวัง ไม่ใช่การล็อกบัญชี)',
    guidance: 'ตรวจแนวโน้มเหตุการณ์และการเข้าถึงเครือข่ายโรงงาน; Log นี้ไม่เก็บ IP รหัสพนักงาน หรือรหัสผ่าน และไม่ได้บล็อกผู้ใช้',
    emitter: 'apps/backend/src/modules/auth/router.ts',
  },
  DASHBOARD_QUERY_FAILED: {
    meaning: 'Backend ไม่สามารถดำเนินการ Query ของ Dashboard ได้',
    guidance: 'ตรวจ Query Dashboard, สิทธิ์ PostgreSQL และ Backend Logs ตามเวลา/Request ID',
    emitter: 'apps/backend/src/modules/dashboard/router.ts',
  },
  INTERNAL_ERROR: {
    meaning: 'Backend พบข้อผิดพลาดที่ไม่ได้รับการจัดการ',
    guidance: 'ตรวจ Backend Logs ของ Request ID นี้ และเส้นทาง API ที่บันทึกไว้',
    emitter: 'apps/backend/src/middleware/error-handler.ts',
  },  WORKER_RUNTIME_FAILED: {
    meaning: 'Worker หยุดทำงานจากข้อผิดพลาดในกระบวนการ',
    guidance: 'ตรวจสถานะ Worker และ Logs ฝั่ง Server ที่เวลาเกิดเหตุ',
    emitter: 'apps/backend/src/worker.ts',
  },
};
const componentFiles: Record<string, string> = {
  app: 'apps/frontend/src/app/',
  dashboard: 'apps/frontend/src/features/dashboard/',
  auth: 'apps/frontend/src/features/auth/',
  users: 'apps/frontend/src/features/users/',
  user_import: 'apps/frontend/src/features/user-import/',
  system_errors: 'apps/frontend/src/features/system-errors/',
};
const contextKeys: Record<string, string> = {
  component: 'ส่วนที่รายงาน', operation: 'การทำงาน', section: 'Section',
  point_id: 'จุดตรวจ', batch_id: 'Batch ID', retryable: 'ลองซ้ำได้',
};
const safeValue = (value: unknown) =>
  typeof value === 'string' && /^[\w./-]{1,64}$/.test(value) ? value
  : typeof value === 'boolean' ? String(value) : null;

export function diagnosticContext(record: SystemErrorRecord) {
  return Object.entries(record.safe_context ?? {}).flatMap(([key, value]) => {
    const safe = safeValue(value);
    return key in contextKeys && safe !== null
      ? [{ label: contextKeys[key], value: safe }] : [];
  });
}export function diagnoseSystemError(record: SystemErrorRecord) {
  const info = known[record.error_code ?? ''];
  const component = record.safe_context?.component;
  const componentFile = typeof component === 'string' ? componentFiles[component] : undefined;
  return {
    meaning: info?.meaning ?? 'ระบบบันทึก Error Code นี้ไว้ แต่ยังไม่มีคำอธิบายเฉพาะสำหรับรหัสนี้',
    guidance: info?.guidance ?? 'ตรวจ Logs ของบริการที่ระบุด้วยเวลาและ Request ID และเทียบเส้นทางที่บันทึกไว้',
    emitter: info?.emitter ?? null,
    componentFile: componentFile ?? null,
  };
}
export function formatErrorDebugInfo(record: SystemErrorRecord) {
  const diagnosis = diagnoseSystemError(record);
  return [
    'System error — persisted diagnostic record',
    'Error Code: ' + (record.error_code ?? 'ไม่มีรหัส'),
    'Severity: ' + record.severity,
    'Source: ' + record.source,
    'Time: ' + record.occurred_at,
    'Request ID: ' + (record.request_id ?? 'ไม่มีข้อมูล'),
    'HTTP Status: ' + (record.http_status ?? 'ไม่มีข้อมูล'),
    'Route: ' + (record.page_path ?? 'ไม่มีข้อมูล'),
    'Meaning: ' + diagnosis.meaning,
    'Investigation: ' + diagnosis.guidance,
    ...(diagnosis.emitter ? ['Event emitter: ' + diagnosis.emitter] : []),
    ...(diagnosis.componentFile ? ['Component search area: ' + diagnosis.componentFile] : []),
    ...diagnosticContext(record).map(({label,value}) => label + ': ' + value),
    'Exception stack / exact source line: not recorded (cannot reconstruct)',
  ].join('\n');
}
