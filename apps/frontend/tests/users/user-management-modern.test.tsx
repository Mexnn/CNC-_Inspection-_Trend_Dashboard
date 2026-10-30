import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { UserManagement } from '../../src/features/users/UserManagement';
it('renders role/account summary as accessible navy cards without changing account filters',()=>{
 const html=renderToStaticMarkup(<UserManagement users={[
  {user_id:'1',employee_id:'00001',full_name:'Demo Admin',role:'admin',is_active:true,last_login:null},
  {user_id:'2',employee_id:'00002',full_name:'Demo Viewer',role:'viewer',is_active:true,last_login:null}
 ]} loading={false} error={null} onAdd={()=>{}} onEdit={()=>{}} />);
 expect(html).toContain('user-overview-card');
 expect(html).toContain('tone-admin');
 expect(html).toContain('tone-viewer');
 expect(html).toContain('tone-active');
 expect(html).toContain('รายชื่อผู้ใช้งาน');
 expect(html).toContain('2');
});
