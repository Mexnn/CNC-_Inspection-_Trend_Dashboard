import type { Batch, ImportStatus } from './user-import-types';

type StatusGuidance = { headline: string; description: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' };
const guidance: Record<ImportStatus, StatusGuidance> = {
 validating: { headline: 'ระบบกำลังตรวจสอบไฟล์', description: 'ระบบกำลังตรวจข้อมูลรายชื่อ ยังไม่ถึงขั้นตอนสร้างบัญชีผู้ใช้', tone: 'info' },
 awaiting_confirmation: { headline: 'ตรวจสอบไฟล์แล้ว รอการยืนยัน', description: 'ผู้ที่อัปโหลดไฟล์ต้องตรวจผลและยืนยันก่อนระบบจึงจะเริ่มสร้างบัญชี', tone: 'warning' },
 importing: { headline: 'ระบบกำลังสร้างบัญชีผู้ใช้', description: 'ตัวเลขผลลัพธ์อาจเปลี่ยนระหว่างประมวลผล สามารถกลับมาตรวจอีกครั้งได้', tone: 'info' },
 success: { headline: 'ประมวลผลเสร็จสิ้น', description: 'ตรวจจำนวนบัญชีที่สร้างแล้ว และรายการที่ระบบบันทึกไว้ด้านล่าง', tone: 'success' },
 partial: { headline: 'เสร็จสิ้น แต่มีบางรายการไม่สำเร็จ', description: 'ตรวจจำนวนที่สร้างแล้ว รวมถึงรายการที่ข้ามหรือเกิดข้อผิดพลาดด้านล่าง', tone: 'warning' },
 validation_failed: { headline: 'ไฟล์ไม่ผ่านการตรวจสอบ', description: 'ตรวจรายการปัญหาด้านล่างก่อนเตรียมไฟล์ใหม่ ระบบยังไม่ดำเนินการนำเข้าต่อ', tone: 'danger' },
 failed: { headline: 'การนำเข้าไม่สำเร็จ', description: 'ตรวจสรุปและรายละเอียดปัญหาที่บันทึกไว้ เพื่อหาสาเหตุที่ต้องแก้ไข', tone: 'danger' },
 cancelled: { headline: 'รายการนี้ถูกยกเลิกแล้ว', description: 'Batch นี้จะไม่ดำเนินการเพิ่มผู้ใช้ต่อ ตรวจข้อมูลเดิมด้านล่างได้', tone: 'neutral' },
};
export function importDetailGuidance(status: ImportStatus): StatusGuidance {
 return guidance[status];
}

export const importDetailPrimaryMetrics = (batch: Batch) => [
 { key: 'total', label: 'แถวที่ระบบอ่านได้', value: batch.total_rows, help: 'อาจเป็น 0 หากระบบยังอ่านไฟล์ไม่สำเร็จ' },
 { key: 'inserted', label: 'สร้างบัญชีแล้ว', value: batch.inserted_count, help: 'บัญชีผู้ใช้ที่สร้างสำเร็จจาก Batch นี้' },
 { key: 'invalid', label: 'ไม่ผ่านการตรวจข้อมูล', value: batch.invalid_rows, help: 'แถวที่ไม่ผ่านการตรวจสอบความถูกต้อง' },
 { key: 'failed', label: 'เพิ่มไม่สำเร็จ', value: batch.failed_count, help: 'รายการที่ล้มเหลวในขั้นตอนประมวลผล' },
] as const;

/** Show a real Thai reason where available rather than an opaque code-count summary. */
export function importDetailIssueExplanation(summary: string, reason: string | null | undefined) {
 if (/[ก-๙]/.test(summary)) return summary;
 return reason?.trim() || 'ระบบพบข้อผิดพลาดในการนำเข้า ตรวจรายการปัญหาหรือรหัสเทคนิคด้านล่าง';
}

export const importDetailSecondaryMetrics = (batch: Batch) => [
 { key: 'valid', label: 'ผ่านการตรวจข้อมูล', value: batch.valid_rows },
 { key: 'skipped', label: 'ระบบข้าม', value: batch.skipped_count },
 { key: 'unprocessed', label: 'ยังไม่ประมวลผล', value: batch.unprocessed_count },
] as const;
