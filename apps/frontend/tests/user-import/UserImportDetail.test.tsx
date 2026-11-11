import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Batch, ImportStatus, ImportErrorRow } from '../../src/features/user-import/user-import-types';
import { importDetailGuidance, importDetailIssueExplanation, importDetailPrimaryMetrics, importDetailSecondaryMetrics } from '../../src/features/user-import/user-import-detail-view';
import { UserImportIssuesTable } from '../../src/features/user-import/UserImportIssuesTable';
import { UserImportHistoryPagination } from '../../src/features/user-import/UserImportHistoryPagination';

const sample:Batch={
 batch_id:'13',uploaded_by_user_id:'19',uploaded_by_employee_id:'TEST_ADMIN',
 file_name:'staff.xlsx',status:'partial',started_at:'2026-11-11T03:00:00Z',
 preview_ready_at:'2026-11-11T03:01:00Z',last_activity_at:'2026-11-11T03:10:00Z',
 confirmed_at:'2026-11-11T03:02:00Z',finished_at:'2026-11-11T03:10:00Z',
 cancel_reason:null,error_summary:'มีข้อมูลที่ต้องตรวจสอบ',
 total_rows:100,valid_rows:85,invalid_rows:15,
 inserted_count:70,skipped_count:10,failed_count:5,unprocessed_count:0,
};

it('describes every import state in Thai with action-aware truthful text',()=>{
 const states:ImportStatus[]=[
  'validating','awaiting_confirmation','importing','success','partial',
  'validation_failed','failed','cancelled',
 ];
 for (const status of states) {
  const guidance=importDetailGuidance(status);
  expect(guidance.headline.length).toBeGreaterThan(7);
  expect(guidance.description.length).toBeGreaterThan(15);
 }
 expect(importDetailGuidance('awaiting_confirmation').description).toContain('ยืนยัน');
 expect(importDetailGuidance('validating').description).toContain('ยังไม่ถึงขั้นตอนสร้างบัญชี');
 expect(importDetailGuidance('importing').description).toContain('อาจเปลี่ยน');
 expect(importDetailGuidance('partial').description).not.toContain('ทุกบัญชีสำเร็จ');
});

it('preserves all seven original report counts without merging different processing phases',()=>{
 const primary=importDetailPrimaryMetrics(sample);
 const secondary=importDetailSecondaryMetrics(sample);
 expect(primary.map(row=>row.value)).toEqual([100,70,15,5]);
 expect(primary[0].label).toContain('ระบบอ่านได้');
 expect(secondary.map(row=>row.value)).toEqual([85,10,0]);
 expect(new Set([...primary,...secondary].map(row=>row.key)).size).toBe(7);
});

it('uses the actual Thai failure explanation instead of an opaque summary code',()=>{
 expect(importDetailIssueExplanation('PARSE_TIMEOUT:1','ข้อมูลหรือรูปแบบไฟล์ไม่ถูกต้อง')).toBe('ข้อมูลหรือรูปแบบไฟล์ไม่ถูกต้อง');
 expect(importDetailIssueExplanation('PARSE_TIMEOUT:1',null)).toContain('ระบบพบข้อผิดพลาด');
 expect(importDetailIssueExplanation('ตรวจพบข้อมูลไม่ถูกต้อง','ข้อความอื่น')).toBe('ตรวจพบข้อมูลไม่ถูกต้อง');
});

it('makes Thai problem reason prominent while preserving all original error fields',()=>{
 const issues:ImportErrorRow[]=[
  {excel_row_number:12,employee_id_raw:'A007',column_name:'employee_id',error_stage:'validation',
   error_code:'DUPLICATE_EMPLOYEE_ID',error_message_th:'พบรหัสพนักงานซ้ำในไฟล์'},
  {excel_row_number:13,employee_id_raw:null,column_name:'',error_stage:'import',
   error_code:'IMPORT_FAILED',error_message_th:'ไม่สามารถเพิ่มบัญชีผู้ใช้ได้'},
 ];
 const markup=renderToStaticMarkup(<UserImportIssuesTable rows={issues}/>);
 expect(markup.match(/<th scope="col">/g)).toHaveLength(3);
 for(const part of ['แถว 12','A007','employee_id','validation',
  'DUPLICATE_EMPLOYEE_ID','พบรหัสพนักงานซ้ำในไฟล์',
  'แถว 13','ไม่ระบุคอลัมน์','IMPORT_FAILED','ไม่สามารถเพิ่มบัญชีผู้ใช้ได้']) {
  expect(markup).toContain(part);
 }
 expect(markup.indexOf('พบรหัสพนักงานซ้ำในไฟล์')).toBeLessThan(markup.indexOf('DUPLICATE_EMPLOYEE_ID'));
});

it('error-list page navigation uses backend detail 50-row page size and matches history pagination style',()=>{
 const markup=renderToStaticMarkup(<UserImportHistoryPagination
  pagination={{page:2,total_pages:3,page_size:50,total_rows:127}}
  currentRows={50} onPage={()=>{}} unitName="รายการปัญหา"
  navigationLabel="เลือกหน้ารายการปัญหาการนำเข้า"/>);
 expect(markup).toContain('แสดง 51–100 จาก 127 รายการปัญหา');
 expect(markup).toContain('aria-label="เลือกหน้ารายการปัญหาการนำเข้า"');
 expect(markup).toContain('aria-current="page"');
 expect(markup).toContain('หน้า 2 จาก 3');
});
