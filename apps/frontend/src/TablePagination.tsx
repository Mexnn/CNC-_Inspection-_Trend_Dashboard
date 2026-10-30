import { ChevronLeft, ChevronRight } from 'lucide-react';

export const TABLE_PAGE_SIZE = 15;

export function paginateRows<T>(rows: readonly T[], requestedPage: number, pageSize = TABLE_PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Number.isInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), totalPages) : 1;
  const from = (page - 1) * pageSize;
  return { page, totalPages, items: rows.slice(from, from + pageSize), first: rows.length ? from + 1 : 0, last: Math.min(from + pageSize, rows.length) };
}

export function TablePagination({ total, page, onPageChange }: { total: number; page: number; onPageChange: (page: number) => void }) {
  const { totalPages, first, last } = paginateRows(Array.from({ length: total }), page);
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return <nav className="chart-pagination" aria-label="แบ่งหน้าตารางรายละเอียดผลตรวจ">
    <span className="chart-pagination-summary">แสดง {first}–{last} จาก {total} รายการ</span>
    <div className="chart-pagination-controls">
      <button type="button" onClick={() => onPageChange(currentPage - 1)} disabled={currentPage <= 1} aria-label="หน้าก่อนหน้า"><ChevronLeft size={17} aria-hidden="true" /> ก่อนหน้า</button>
      <span className="chart-pagination-page" aria-live="polite">หน้า {currentPage} / {totalPages}</span>
      <button type="button" onClick={() => onPageChange(currentPage + 1)} disabled={currentPage >= totalPages}>ถัดไป <ChevronRight size={17} aria-hidden="true" /></button>
    </div>
  </nav>;
}
