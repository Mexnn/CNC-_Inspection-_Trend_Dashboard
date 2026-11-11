import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LoginPage } from '../../src/features/auth/LoginPage';
import { UserManagement } from '../../src/features/users/UserManagement';

it('renders employee ID login and the approved headline', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error={null} onLogin={() => {}} />);
  expect(html).toContain('ตรวจสอบแนวโน้ม หาความผิดพลาดในไลน์ CNC');
  expect(html).toContain('รหัสพนักงาน');
  expect(html).toContain('inputMode="numeric"');
});

it('shows leading zeros and the real user fields in management', () => {
  const html = renderToStaticMarkup(<UserManagement users={[{user_id:'1', employee_id:'00001', full_name:'Viewer Test', role:'viewer', is_active:true, last_login:null}]} loading={false} error={null} onRefresh={() => {}} onAdd={() => {}} onEdit={() => {}} onImport={() => {}} />);
  expect(html).toContain('00001');
  expect(html).toContain('Viewer Test');
  expect(html).toContain('เพิ่มผู้ใช้หลายคน');
});

it('disables submitting while the server-specified rate limit cooldown counts down', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error="คำขอเข้าสู่ระบบมากเกินไป" retryUntil={Date.now() + 125_000} onLogin={() => {}} />);
  expect(html).toContain('ลองเข้าสู่ระบบได้อีกครั้งใน');
  expect(html).toContain('disabled=""');
});

it('does not disable other employee IDs on a client when one account has a server cooldown', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error="บัญชีนี้พักชั่วคราว"
    retryUntil={Date.now() + 300_000} retryEmployeeId="00001" errorEmployeeId="00001" onLogin={() => {}} />);
  expect(html).not.toContain('ลองเข้าสู่ระบบได้อีกครั้งใน');
  expect(html).not.toContain('disabled=""');
  expect(html).not.toContain('บัญชีนี้พักชั่วคราว');
});
