/** New-user form rule only. Existing login, edits and Excel-import IDs retain their contracts. */
export const NEW_EMPLOYEE_ID_HELP = 'กรอกตัวเลข 0–9 ได้ไม่เกิน 5 หลัก เช่น 00000 (รหัส 000000 ใช้ไม่ได้)';
export const NEW_EMPLOYEE_ID_REQUIRED = 'กรุณากรอกรหัสพนักงาน 1–5 หลัก';
export const NEW_EMPLOYEE_ID_TOO_LONG = 'รหัสพนักงานต้องไม่เกิน 5 หลัก เช่น 00000 (รหัส 000000 ใช้ไม่ได้)';
export const NEW_EMPLOYEE_ID_DIGITS_ONLY = 'รหัสพนักงานต้องเป็นตัวเลข 0–9 เท่านั้น';

export function validateNewEmployeeId(value: string): string | null {
 if (!value) return NEW_EMPLOYEE_ID_REQUIRED;
 if (value.length > 5) return NEW_EMPLOYEE_ID_TOO_LONG;
 if (!/^[0-9]+$/.test(value)) return NEW_EMPLOYEE_ID_DIGITS_ONLY;
 return null;
}
