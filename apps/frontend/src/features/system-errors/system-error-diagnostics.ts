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
  },
  BACKEND_STARTUP_FAILED: {
    meaning: 'Backend เริ่มทำงานไม่สำเร็จ',
    guidance: 'ตรวจการตั้งค่า การเชื่อมต่อ PostgreSQL และ Backend startup Logs; หากฐานข้อมูลยังล่ม เหตุการณ์อาจค้างใน Fallback Log',
    emitter: 'apps/backend/src/server.ts',
  },
  BACKEND_LISTENER_FAILED: {
    meaning: 'Backend ไม่สามารถเปิดพอร์ตให้บริการ API ได้',
    guidance: 'ตรวจพอร์ตที่ใช้ โปรเซสอื่นที่ครอบครองพอร์ต และ Logs ของ Backend',
    emitter: 'apps/backend/src/server.ts',
  },
  BACKEND_UNCAUGHT_EXCEPTION: {
    meaning: 'Backend พบ Exception ที่ไม่ได้รับการจัดการและอาจหยุดทำงาน',
    guidance: 'ตรวจสถานะ Backend และ Safe Logs ของกระบวนการตามเวลาที่เกิดเหตุ',
    emitter: 'apps/backend/src/server.ts',
  },
  WORKER_STARTUP_FAILED: {
    meaning: 'Import Worker เริ่มทำงานไม่สำเร็จ',
    guidance: 'ตรวจไฟล์ตั้งค่า การเชื่อมต่อ PostgreSQL และสถานะ Worker ก่อนสั่งนำเข้าข้อมูลอีกครั้ง',
    emitter: 'apps/backend/src/worker.ts',
  },
  WORKER_UNCAUGHT_EXCEPTION: {
    meaning: 'Worker พบ Exception ที่ไม่ได้รับการจัดการและอาจหยุดทำงาน',
    guidance: 'ตรวจ Worker Logs และสถานะ Import Batch โดยไม่สั่งนำเข้าซ้ำทันที',
    emitter: 'apps/backend/src/worker.ts',
  },
  IMPORT_WORKER_START_FAILED: {
    meaning: 'Backend เริ่มต้น Import Worker ไม่สำเร็จ',
    guidance: 'ตรวจสถานะ Worker, Process Lock และการเชื่อมต่อฐานข้อมูล',
    emitter: 'apps/backend/src/server.ts',
  },
  API_PROCESS_LOCK_LOST: {
    meaning: 'Backend สูญเสีย Process Lock ที่ใช้ป้องกันการทำงานพร้อมกัน',
    guidance: 'ตรวจการเชื่อมต่อฐานข้อมูลและสถานะ API/Worker ก่อนรีสตาร์ตบริการ',
    emitter: 'apps/backend/src/server.ts',
  },
  INVALID_REQUEST: {
    meaning: 'คำขอไม่ถูกต้องตามรูปแบบที่ API รองรับ (HTTP 400)',
    guidance: 'ตรวจข้อมูลที่ส่งจากหน้าเว็บและรูปแบบคำขอ ไม่จำเป็นต้องเป็นระบบล่ม',
    emitter: 'apps/backend/src/app.ts',
  },
  INVALID_QUERY: {
    meaning: 'ตัวกรองหรือพารามิเตอร์ของคำขอไม่ถูกต้อง',
    guidance: 'ตรวจวันที่ Section Model และ Point ที่เลือกก่อนส่งคำขออีกครั้ง',
    emitter: 'apps/backend/src/modules/dashboard/router.ts',
  },
  UNAUTHENTICATED: {
    meaning: 'ยังไม่ได้เข้าสู่ระบบหรือ Session หมดอายุ',
    guidance: 'เข้าสู่ระบบใหม่ และตรวจการตั้งค่า Session/Cookie หากพบเหตุการณ์ผิดปกติซ้ำ',
    emitter: 'apps/backend/src/modules/auth/authorization.ts',
  },
  FORBIDDEN: {
    meaning: 'บัญชีผู้ใช้ไม่มีสิทธิ์ดำเนินการนี้ (HTTP 403)',
    guidance: 'ตรวจบทบาทและสิทธิ์ของผู้ใช้ ไม่ควรสรุปว่าเป็น Backend ล่ม',
    emitter: 'apps/backend/src/modules/auth/authorization.ts',
  },
  NOT_FOUND: {
    meaning: 'ไม่พบ API หรือทรัพยากรที่ร้องขอ (HTTP 404)',
    guidance: 'ตรวจเส้นทาง API และข้อมูลอ้างอิงที่เลือก',
    emitter: 'apps/backend/src/app.ts',
  },
  RATE_LIMITED: {
    meaning: 'ระบบจำกัดจำนวนคำขอที่มากเกินไปในช่วงเวลาสั้น ๆ (HTTP 429)',
    guidance: 'รอให้ครบช่วงเวลาจำกัดและตรวจรูปแบบการเรียก API ซ้ำโดยไม่จำเป็น',
    emitter: 'apps/backend/src/modules/system-errors/telemetry.ts',
  },
  WORKER_RUNTIME_FAILED: {
    meaning: 'Worker หยุดทำงานจากข้อผิดพลาดในกระบวนการ',
    guidance: 'ตรวจสถานะ Worker และ Logs ฝั่ง Server ที่เวลาเกิดเหตุ',
    emitter: 'apps/backend/src/worker.ts',
  },
  IMPORT_WORKER_UNAVAILABLE: {
    meaning: 'Worker ที่ใช้ประมวลผลการนำเข้าผู้ใช้ไม่พร้อมทำงาน จึงยังยืนยันการนำเข้าไม่ได้',
    guidance: 'ตรวจว่า Import Worker ทำงานและเชื่อมต่อ PostgreSQL ได้ ก่อนลองยืนยันการนำเข้าใหม่ ห้ามสรุปว่าข้อมูลถูกนำเข้าแล้ว',
    emitter: 'apps/backend/src/modules/user-import/repository.ts',
  },
  IMPORT_WORKER_CONNECTION_LOST: {
    meaning: 'การเชื่อมต่อของ Import Worker กับฐานข้อมูลหลุดหรือไม่พร้อมใช้งาน',
    guidance: 'ตรวจสถานะการเชื่อมต่อ PostgreSQL และ Import Worker รวมถึงเวลาและ Request ID ก่อนดำเนินการซ้ำ',
    emitter: 'apps/backend/src/modules/user-import/process-lock.ts',
  },
  IMPORT_WORKER_FENCE_LOST: {
    meaning: 'Import Worker สูญเสียสิทธิ์การเป็นผู้ประมวลผลงานนำเข้า',
    guidance: 'ตรวจ Worker Lock และสถานะ Batch ในฐานข้อมูลก่อนเริ่มงานใหม่ เพื่อป้องกันการทำงานซ้ำ',
    emitter: 'apps/backend/src/modules/user-import/reconcile.ts',
  },
  IMPORT_PROCESSING_FAILED: {
    meaning: 'ระบบประมวลผลคำขอนำเข้าผู้ใช้ไม่สำเร็จ',
    guidance: 'ตรวจสถานะ Batch, Import Worker และ Backend Logs ตาม Request ID; ไม่ยืนยันว่าบันทึกผู้ใช้สำเร็จ',
    emitter: 'apps/backend/src/modules/user-import/router.ts',
  },
  IMPORT_FILE_INTEGRITY_FAILED: {
    meaning: 'ไฟล์นำเข้าที่เก็บไว้ไม่ผ่านการตรวจสอบความถูกต้อง',
    guidance: 'ตรวจความสมบูรณ์ของไฟล์และขั้นตอน Upload/Confirm โดยไม่เปิดเผยข้อมูลในไฟล์หรือรหัสลับ',
    emitter: 'apps/backend/src/modules/user-import/repository.ts',
  },
  IMPORT_STORAGE_FAILED: {
    meaning: 'ระบบไม่สามารถจัดเก็บหรือเข้าถึงไฟล์สำหรับนำเข้าผู้ใช้ได้',
    guidance: 'ตรวจพื้นที่จัดเก็บ สิทธิ์การเข้าถึงโฟลเดอร์และ Logs ของ Import Storage',
    emitter: 'apps/backend/src/modules/user-import/storage.ts',
  },
  IMPORT_WORKER_FAILED: {
    meaning: 'Import Worker ไม่สามารถดำเนินงานที่รับผิดชอบได้',
    guidance: 'ตรวจสถานะการทำงานของ Worker และผลประมวลผล Batch ที่เกี่ยวข้อง',
    emitter: 'apps/backend/src/modules/user-import/run-worker.ts',
  },
  IMPORT_COUNTER_CORRUPTION: {
    meaning: 'จำนวนรายการในผลการนำเข้าไม่สอดคล้องกับสถานะที่ระบบคาดไว้',
    guidance: 'ตรวจ Batch และตัวนับผลนำเข้าในฐานข้อมูลก่อนแก้ไขหรือเริ่มนำเข้าใหม่',
    emitter: 'apps/backend/src/modules/user-import/reconcile.ts',
  },
  IMPORT_CLEANUP_FAILED: {
    meaning: 'การเก็บกวาดข้อมูลชั่วคราวหลังนำเข้าไม่สำเร็จ',
    guidance: 'ตรวจ Logs และสถานะ Batch ก่อนลบไฟล์ชั่วคราวด้วยตนเอง',
    emitter: 'apps/backend/src/modules/user-import/cleanup.ts',
  },
  TELEMETRY_STORAGE_UNAVAILABLE: {
    meaning: 'ระบบไม่สามารถบันทึกเหตุการณ์ผิดพลาดจาก Browser ลงฐานข้อมูลได้',
    guidance: 'ตรวจ PostgreSQL และ Backend Logs; เหตุการณ์ที่บันทึกไม่สำเร็จอาจไม่ปรากฏในหน้านี้',
    emitter: 'apps/backend/src/modules/system-errors/telemetry.ts',
  },
  SYSTEM_ERROR_REPORT_UNAVAILABLE: {
    meaning: 'ระบบไม่สามารถอ่านรายการบันทึกข้อผิดพลาดจากฐานข้อมูลได้',
    guidance: 'ตรวจการเชื่อมต่อและสิทธิ์อ่าน PostgreSQL ก่อนโหลดรายงานอีกครั้ง',
    emitter: 'apps/backend/src/modules/system-errors/router.ts',
  },
};
const severityLabels: Record<string, string> = {
  warning: 'เฝ้าระวัง (Warning)', error: 'ข้อผิดพลาด (Error)', critical: 'ร้ายแรง (Critical)',
};
const sourceLabels: Record<string, string> = {
  frontend: 'หน้าเว็บ (Frontend)', backend: 'เซิร์ฟเวอร์ (Backend)',
  database: 'ฐานข้อมูล (Database)', worker: 'ตัวประมวลผล (Worker)',
};
export const errorSeverityLabel = (value: string) => severityLabels[value] ?? value;
export const errorSourceLabel = (value: string) => sourceLabels[value] ?? value;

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
  const httpFallback = record.error_code?.match(/^HTTP_(4[0-9]{2}|5[0-9]{2})_ERROR$/);
  const httpMeaning = httpFallback ? 'API ตอบกลับ HTTP '+httpFallback[1]+' ('+(httpFallback[1].startsWith('5')?'ข้อผิดพลาดฝั่ง Server':'คำขอถูกปฏิเสธ')+')' : null;
  const component = record.safe_context?.component;
  const componentFile = typeof component === 'string' ? componentFiles[component] : undefined;
  return {
    meaning: info?.meaning ?? httpMeaning ?? 'ระบบบันทึก Error Code นี้ไว้ แต่ยังไม่มีคำอธิบายเฉพาะสำหรับรหัสนี้',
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
    'Severity: ' + errorSeverityLabel(record.severity),
    'Source: ' + errorSourceLabel(record.source),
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
