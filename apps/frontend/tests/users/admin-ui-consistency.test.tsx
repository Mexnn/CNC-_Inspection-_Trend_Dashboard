import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AdminSelect } from '../../src/components/AdminSelect';
import { SystemErrorSelect } from '../../src/features/system-errors/SystemErrorSelect';
import { UserManagement } from '../../src/features/users/UserManagement';
import { UserDialog } from '../../src/features/users/UserDialog';
import { UserListPagination } from '../../src/features/users/UserListPagination';
import type { User } from '../../src/lib/account-service';

const records:User[]=[
 {user_id:'1',employee_id:'00001',full_name:'Demo Admin',role:'admin',is_active:true,last_login:null},
 {user_id:'2',employee_id:'00002',full_name:'Demo Viewer',role:'viewer',is_active:false,last_login:null},
];

it('uses the same Admin Select control in User Management and System Errors',()=>{
 const options=[{value:'all',label:'ทั้งหมด'},{value:'admin',label:'Admin'}];
 const shared=renderToStaticMarkup(<AdminSelect label="บทบาท" value="all" options={options} onChange={()=>{}}/>);
 const system=renderToStaticMarkup(<SystemErrorSelect label="บทบาท" value="all" options={options} onChange={()=>{}}/>);
 expect(shared).toBe(system);
 expect(shared).toContain('class="admin-select-trigger"');
 expect(shared).toContain('aria-haspopup="listbox"');
 expect(shared).not.toContain('<select');
});

it('keeps six original table columns and exactly one set of row data plus mobile cards',()=>{
 const html=renderToStaticMarkup(<UserManagement users={records} loading={false} error={null}
  onRefresh={()=>{}} onAdd={()=>{}} onEdit={()=>{}} onImport={()=>{}} onHistory={()=>{}}/>);
 for(const value of ['รหัสพนักงาน','ชื่อ-นามสกุล','Role','สถานะ','Login ล่าสุด','Action'])
  expect(html).toContain('<th scope="col">'+value+'</th>');
 expect((html.match(/<th scope="col">/g)||[])).toHaveLength(6);
 expect((html.match(/<tbody>/g)||[])).toHaveLength(1);
 expect((html.match(/<tr>/g)||[])).toHaveLength(3);
 expect(html).toContain('user-cards');
 expect(html).toContain('00001');
 expect(html).toContain('00002');
 expect(html).toContain('เพิ่มผู้ใช้หลายคน');
 expect(html).toContain('ประวัติการเพิ่มผู้ใช้');
 expect(html).toContain('id="user-list-title">รายชื่อผู้ใช้งาน');
 expect(html).toContain('ค้นหารหัสพนักงานหรือชื่อ');
 expect(html).not.toContain('01 /');
 expect(html).not.toContain('02 /');
 expect(html).not.toContain('<select');
});

it('same numbered pagination pattern supports direct jump and unchanged 15 records per page',()=>{
 const html=renderToStaticMarkup(<UserListPagination page={8} totalPages={20} first={106} last={120} total={300} onPage={()=>{}}/>);
 expect(html).toContain('แสดง 106–120 จาก 300 บัญชีที่ตรงเงื่อนไข');
 expect(html).toContain('aria-label="หน้า 7"');
 expect(html).toContain('aria-label="หน้า 8"');
 expect(html).toContain('aria-current="page"');
 expect(html).toContain('ไปหน้าที่');
 expect(html).toContain('max="20"');
 expect(html).not.toContain('<select');
 const short=renderToStaticMarkup(<UserListPagination page={1} totalPages={2} first={1} last={15} total={17} onPage={()=>{}}/>);
 expect(short).not.toContain('ไปหน้าที่');
 expect(short).toContain('aria-label="หน้าก่อนหน้า" disabled=""');
});

it('Role control in add/edit dialog uses Admin Select while preserving saved role and account status controls',()=>{
 const html=renderToStaticMarkup(<UserDialog user={records[1]} busy={false} error={null} onSave={()=>{}} onClose={()=>{}}/>);
 expect(html).toContain('id="user-role"');
 expect(html).toContain('aria-label="สิทธิ์การใช้งาน (Role)"');
 expect(html).toContain('>Viewer</span>');
 expect(html).not.toContain('ผู้ดูข้อมูล');
 expect(html).toContain('เปิดใช้งานบัญชี');
 expect(html).toContain('type="checkbox"');
 expect(html).toContain('บันทึก');
 expect(html).not.toContain('<select');
 const create=renderToStaticMarkup(<UserDialog user={null} busy={false} error={null} onSave={()=>{}} onClose={()=>{}}/>);
 expect(create).toContain('สร้างผู้ใช้');
 expect(create).toContain('>Viewer</span>');
 expect(create).not.toContain('เปิดใช้งานบัญชี');
});

it('disables implicit dismissal and submit controls while saving',()=>{
 const html=renderToStaticMarkup(<UserDialog user={null} busy={true} error={null} onSave={()=>{}} onClose={()=>{}}/>);
 expect(html).toContain('closedby="none"');
 expect(html).toContain('aria-busy="true"');
 expect(html).toMatch(/type="submit" disabled="">กำลังบันทึก…/);
});
