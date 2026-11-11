import { useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { numberedPages } from '../../lib/numbered-pages';
import type { Pagination } from './user-import-types';

const DEFAULT_PAGE_SIZE = 20; // Existing User Import Backend contract; do not change Batch page size.

type Props = {
 pagination: Pagination;
 currentRows: number;
 onPage: (page: number) => void;
 unitName?: string;
 navigationLabel?: string;
};

/** Shares page-number logic and visual language with the Admin System Errors report. */
export function UserImportHistoryPagination({ pagination, currentRows, onPage, unitName = 'Batch', navigationLabel = 'เลือกหน้าประวัติการเพิ่มผู้ใช้' }: Props) {
 const [jump, setJump] = useState('');
 const inputId = useId();
 const { page } = pagination;
 const totalPages = Math.max(1, pagination.total_pages);
 const pageSize = pagination.page_size ?? DEFAULT_PAGE_SIZE;
 const totalItems = pagination.total_rows;
 const first = currentRows ? (page - 1) * pageSize + 1 : 0;
 const last = currentRows ? first + currentRows - 1 : 0;
 const validJump = /^\d+$/.test(jump) && Number(jump) >= 1 && Number(jump) <= totalPages;

 return <nav className="import-history-pagination" aria-label={navigationLabel}>
  <span className="import-history-page-count" aria-live="polite">
   {totalItems === undefined
    ? `${currentRows} ${unitName} ในหน้านี้`
    : `แสดง ${first}–${last} จาก ${totalItems} ${unitName}`}
  </span>
  <div className="import-history-page-buttons">
   <button type="button" aria-label="หน้าก่อนหน้า" disabled={page <= 1} onClick={() => onPage(page - 1)}>
    <ChevronLeft size={17} aria-hidden="true"/>
   </button>
   {numberedPages(page, totalPages).map((item, index) => item === 'ellipsis'
    ? <span key={`gap-${index}`} className="import-history-page-ellipsis" aria-hidden="true">…</span>
    : <button key={item} type="button" aria-label={`หน้า ${item}`}
      aria-current={item === page ? 'page' : undefined}
      className={item === page ? 'is-current' : ''}
      onClick={() => { if (item !== page) onPage(item); }}>{item}</button>)}
   <button type="button" aria-label="หน้าถัดไป" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
    <ChevronRight size={17} aria-hidden="true"/>
   </button>
  </div>
  <span className="import-history-page-total">หน้า {page} จาก {totalPages}</span>
  {totalPages > 7 && <form className="import-history-page-jump" onSubmit={event => {
   event.preventDefault();
   if (!validJump || Number(jump) === page) return;
   onPage(Number(jump));
   setJump('');
  }}>
   <label htmlFor={inputId}>ไปหน้าที่</label>
   <input id={inputId} type="number" inputMode="numeric" min={1} max={totalPages} step={1}
    value={jump} placeholder="#" onChange={event => setJump(event.target.value)}/>
   <button type="submit" disabled={!validJump}>ไป</button>
  </form>}
 </nav>;
}
