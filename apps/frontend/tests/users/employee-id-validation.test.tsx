import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { UserDialog } from '../../src/features/users/UserDialog';
import {
 NEW_EMPLOYEE_ID_TOO_LONG,
 NEW_EMPLOYEE_ID_DIGITS_ONLY,
 NEW_EMPLOYEE_ID_REQUIRED,
 validateNewEmployeeId,
} from '../../src/features/users/employee-id-validation';

it('accepts one through five ASCII digits and preserves leading zeros', () => {
 for (const employeeId of ['0', '1', '00000', '00001', '12345', '001']) {
  expect(validateNewEmployeeId(employeeId)).toBeNull();
 }
});

it('rejects six-digit IDs without silently truncating, nonnumeric IDs and missing input', () => {
 expect(validateNewEmployeeId('000000')).toBe(NEW_EMPLOYEE_ID_TOO_LONG);
 expect(validateNewEmployeeId('123456')).toBe(NEW_EMPLOYEE_ID_TOO_LONG);
 expect(validateNewEmployeeId('000001')).toBe(NEW_EMPLOYEE_ID_TOO_LONG);
 expect(validateNewEmployeeId('001x')).toBe(NEW_EMPLOYEE_ID_DIGITS_ONLY);
 expect(validateNewEmployeeId('０００００')).toBe(NEW_EMPLOYEE_ID_DIGITS_ONLY);
 expect(validateNewEmployeeId('')).toBe('กรุณากรอกรหัสพนักงาน');
 expect(NEW_EMPLOYEE_ID_REQUIRED).toBe('กรุณากรอกรหัสพนักงาน');
});

it('keeps the new-user form free of permanent help copy and preserves five-digit validation', () => {
 const html = renderToStaticMarkup(<UserDialog user={null} busy={false} error={null}
  onSave={()=>{}} onClose={()=>{}}/>);
 expect(html).toContain('id="user-employee"');
 expect(html).toContain('pattern="[0-9]{1,5}"');
 expect(html).not.toContain('user-employee-help');
 expect(html).not.toContain('กรอกตัวเลข 0–9 ได้ไม่เกิน 5 หลัก');
 expect(html).not.toContain('รหัส 000000 ใช้ไม่ได้');
 expect(html).toContain('inputMode="numeric"');
});

it('keeps legacy long IDs editable in existing-user dialog without changing login policy', () => {
 const html = renderToStaticMarkup(<UserDialog
  user={{user_id:'1',employee_id:'009100',full_name:'Existing Account',role:'viewer',is_active:true,last_login:null}}
  busy={false} error={null} onSave={()=>{}} onClose={()=>{}}/>);
 expect(html).toContain('value="009100"');
 expect(html).toContain('maxLength="100"');
 expect(html).toContain('pattern="[0-9]+"');
 expect(html).not.toContain('user-employee-help');
});
