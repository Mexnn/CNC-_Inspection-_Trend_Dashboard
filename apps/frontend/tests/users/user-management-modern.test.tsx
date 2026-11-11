import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { UserManagement } from '../../src/features/users/UserManagement';
it('renders one restrained account overview strip with all four unchanged counts',()=>{
 const html=renderToStaticMarkup(<UserManagement users={[
  {user_id:'1',employee_id:'00001',full_name:'Demo Admin',role:'admin',is_active:true,last_login:null},
  {user_id:'2',employee_id:'00002',full_name:'Demo Viewer',role:'viewer',is_active:true,last_login:null}
 ]} loading={false} error={null} onRefresh={()=>{}} onAdd={()=>{}} onEdit={()=>{}} />);
 expect(html).toContain('class="user-admin-stat-strip"');
 expect((html.match(/class="user-admin-stat user-admin-stat-(?:total|admin|viewer|active)"/g)??[])).toHaveLength(4);
 expect(html).not.toContain('user-overview-card');
 expect(html).not.toContain('user-overview-icon');
 expect(html).toContain('สรุปจากรายชื่อผู้ใช้ในระบบ');
 expect(html).toContain('<dt>ผู้ใช้ทั้งหมด</dt><dd><strong>2</strong>');
 expect(html).toContain('<dt>ผู้ดูแลระบบ</dt><dd><strong>1</strong>');
 expect(html).toContain('<dt>ผู้ดูข้อมูล</dt><dd><strong>1</strong>');
 expect(html).toContain('<dt>เปิดใช้งาน</dt><dd><strong>2</strong>');
 expect(html).toContain('user-admin-stat-active');
 expect(html).toContain('user-admin-stat-helper');
 expect(html).toContain('รายชื่อผู้ใช้งาน');
 expect(html).toContain('2');
});

it('renders a refresh action and the first 15 accounts plus direct page picker for 16+',()=>{
 const users=Array.from({length:31},(_,index)=>({
  user_id:String(index+1),employee_id:String(index+1).padStart(5,'0'),
  full_name:'Viewer '+(index+1),role:'viewer' as const,is_active:true,last_login:null,
 }));
 const html=renderToStaticMarkup(<UserManagement users={users} loading={false} error={null} onRefresh={()=>{}} onAdd={()=>{}} onEdit={()=>{}} />);
 expect(html).toContain('รีเฟรชรายชื่อ');
 expect(html).toContain('aria-label="รีเฟรชรายชื่อผู้ใช้"');
 expect(html).toContain('aria-label="เลือกหน้ารายชื่อผู้ใช้"');
 expect(html).toContain('aria-label="หน้า 3"');
 expect(html).toContain('aria-current="page"');
 expect(html).toContain('user-admin-panel');
 expect(html).toContain('aria-haspopup="listbox"');
 expect(html).not.toContain('<select');
 expect(html).toContain('แสดง 1–15 จาก 31 บัญชีที่ตรงเงื่อนไข');
 expect(html).toContain('aria-label="หน้า 3"');
 expect(html).toContain('00015');
 expect(html).not.toContain('00016');
 expect((html.match(/<tbody>/g)||[]).length).toBe(1);
 expect((html.match(/<tr>/g)||[]).length).toBe(16);
 const loading=renderToStaticMarkup(<UserManagement users={users} loading={true} error={null} onRefresh={()=>{}} onAdd={()=>{}} onEdit={()=>{}} />);
 expect(loading).toContain('กำลังรีเฟรช…');
 expect(loading).toMatch(/disabled=""[^>]*aria-label="รีเฟรชรายชื่อผู้ใช้"/);
 const short=renderToStaticMarkup(<UserManagement users={users.slice(0,15)} loading={false} error={null} onRefresh={()=>{}} onAdd={()=>{}} onEdit={()=>{}} />);
 expect(short).not.toContain('aria-label="เลือกหน้ารายชื่อผู้ใช้"');
});
