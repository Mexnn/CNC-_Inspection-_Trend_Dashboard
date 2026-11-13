import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {SystemErrorsPage} from '../../src/features/system-errors/SystemErrorsPage';
import {SystemErrorTable} from '../../src/features/system-errors/SystemErrorTable';
import {SystemErrorDetail} from '../../src/features/system-errors/SystemErrorDetail';
import type {SystemErrorRecord} from '../../src/features/system-errors/system-error-service';

const sample:SystemErrorRecord={
 error_log_id:'381',occurred_at:'2026-11-13T01:15:55.080Z',severity:'warning',source:'backend',
 error_code:'UNAUTHENTICATED',message_th:'พบข้อผิดพลาดในระบบ',
 request_id:'qa_request_381',page_path:'/api/v1/auth/refresh',http_status:401,safe_context:null,
 category:'authentication',priority:'review'
};
it('V2 page does not claim service or worker health before a real protected overview response',()=>{
 const html=renderToStaticMarkup(<SystemErrorsPage onExpired={()=>{}}/>);
 expect(html).toContain('ภาพรวมจากหลักฐานที่ตรวจสอบได้');
 expect(html).toContain('Backend API');
 expect(html).toContain('Import Worker');
 expect(html).toContain('ยังยืนยันไม่ได้');
 expect(html).toContain('ประวัติทั้งหมด');
 expect(html).toContain('Authentication');
 expect(html).toContain('ควรตรวจสอบ');
 expect(html).not.toContain('ระบบปกติทั้งหมด');
});
it('V2 labels routine authentication separately from failed refresh without changing original persisted severity',()=>{
 const routine={...sample,error_log_id:'380',page_path:'/api/v1/auth/me',priority:'context' as const};
 const html=renderToStaticMarkup(<SystemErrorTable items={[routine,sample]} onOpen={()=>{}}/>);
 expect(html).toContain('Authentication · ตรวจสอบบริบท');
 expect(html).toContain('Authentication · ควรตรวจสอบ');
 expect(html).toContain('เฝ้าระวัง');
 expect(html).toContain('08:15');
 expect(html).not.toContain('ปิดเหตุการณ์เรียบร้อย');
});
it('V2 detail does not treat classification as incident resolution',()=>{
 const html=renderToStaticMarkup(<SystemErrorDetail record={{...sample,category:'authentication',priority:'review'}} onClose={()=>{}}/>);
 expect(html).toContain('ประเภทเหตุการณ์');
 expect(html).toContain('Authentication');
 expect(html).toContain('แนวทางจัดลำดับ');
 expect(html).toContain('ไม่ได้หมายความว่าเหตุการณ์ได้รับการแก้ไข');
 expect(html).toContain('UNAUTHENTICATED');
});
