import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BatchSummary, ImportSteps } from '../../src/features/user-import/UserImportCommon';
import { UserImportDialog } from '../../src/features/user-import/UserImportDialog';
import type { Batch } from '../../src/features/user-import/user-import-types';

const batch: Batch = {batch_id:'1',uploaded_by_user_id:'1',file_name:'users.xlsx',status:'importing',started_at:'2026-10-29T08:00:00Z',preview_ready_at:null,last_activity_at:'2026-10-29T08:00:00Z',confirmed_at:'2026-10-29T08:00:00Z',finished_at:null,cancel_reason:null,total_rows:10,valid_rows:8,invalid_rows:2,inserted_count:3,skipped_count:1,failed_count:0,unprocessed_count:4,error_summary:null};

it('explains which row starts the Thai and legacy Excel templates', () => {
 const noop = () => undefined;
 const html = renderToStaticMarkup(<UserImportDialog userId="1" onClose={noop} onHistory={noop} onExpired={noop}/>);
 expect(html).toContain('กรอกรหัสพนักงาน ชื่อ และนามสกุล ตั้งแต่แถวที่ 6');
 expect(html).toContain('เทมเพลตภาษาอังกฤษเดิมยังใช้งานได้ (เริ่มแถวที่ 2)');
 expect(html).toContain('บัญชีใหม่จะได้รับสิทธิ์ Viewer');
});

it('describes importing as indeterminate without inventing a percentage', () => {
 const html=renderToStaticMarkup(<BatchSummary batch={batch}/>);
 expect(html).toContain('role="progressbar"');
 expect(html).toContain('กำลังประมวลผล');
 expect(html).not.toContain('aria-valuenow');
 expect(html).not.toContain('%');
});

it('does not show a running progress indicator for a partial final result', () => {
 const html=renderToStaticMarkup(<BatchSummary batch={{...batch,status:'partial'}}/>);
 expect(html).toContain('สำเร็จบางส่วน');
 expect(html).not.toContain('role="progressbar"');
});

it('does not mark failed validation as a completed import flow', () => {
 expect(renderToStaticMarkup(<ImportSteps status="validation_failed"/>)).toBe('');
});
