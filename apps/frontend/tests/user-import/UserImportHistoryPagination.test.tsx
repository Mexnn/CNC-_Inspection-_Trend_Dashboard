import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { UserImportHistoryPagination } from '../../src/features/user-import/UserImportHistoryPagination';
import { numberedPages } from '../../src/lib/numbered-pages';

it('matches System Errors numeric navigation style while keeping import history 20-per-page backend contract',()=>{
 const markup=renderToStaticMarkup(
  <UserImportHistoryPagination
   pagination={{page:2,total_pages:12,page_size:20,total_rows:233}}
   currentRows={20} onPage={()=>{}}/>
 );
 expect(markup).toContain('aria-label="เลือกหน้าประวัติการเพิ่มผู้ใช้"');
 expect(markup).toContain('แสดง 21–40 จาก 233 Batch');
 expect(markup).toContain('หน้า 2 จาก 12');
 expect(markup).toContain('aria-current="page"');
 expect(markup).toContain('aria-label="หน้า 12"');
 expect(markup).toContain('ไปหน้าที่');
 expect(markup).toContain('max="12"');
 expect(numberedPages(8,15)).toEqual([1,'ellipsis',7,8,9,'ellipsis',15]);
});

it('preserves source page size, correctly summarizes partial last page and disabled controls',()=>{
 const last=renderToStaticMarkup(
  <UserImportHistoryPagination
   pagination={{page:12,total_pages:12,page_size:20,total_rows:233}}
   currentRows={13} onPage={()=>{}}/>
 );
 expect(last).toContain('แสดง 221–233 จาก 233 Batch');
 expect(last).toContain('หน้า 12 จาก 12');
 expect(last).toContain('aria-label="หน้าถัดไป" disabled=""');
 expect(last).not.toContain('15 รายการต่อหน้า');

 const first=renderToStaticMarkup(
  <UserImportHistoryPagination pagination={{page:1,total_pages:1,page_size:20,total_rows:8}}
   currentRows={8} onPage={()=>{}}/>
 );
 expect(first).toContain('แสดง 1–8 จาก 8 Batch');
 expect(first).toContain('aria-label="หน้าก่อนหน้า" disabled=""');
});

it('works with earlier minimal Pagination DTO without inventing overall totals',()=>{
 const markup=renderToStaticMarkup(
  <UserImportHistoryPagination pagination={{page:1,total_pages:3}} currentRows={20} onPage={()=>{}}/>
 );
 expect(markup).toContain('20 Batch ในหน้านี้');
 expect(markup).not.toContain('จาก 20 Batch');
 expect(markup).not.toContain('ไปหน้าที่');
});
