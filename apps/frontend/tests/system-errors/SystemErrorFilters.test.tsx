import { renderToStaticMarkup } from 'react-dom/server';
import { expect,it } from 'vitest';
import { SystemErrorSelect } from '../../src/features/system-errors/SystemErrorSelect';
import { SystemErrorDatePicker,calendarDays,displayThaiDate } from '../../src/features/system-errors/SystemErrorDatePicker';
import { numberedPages,SystemErrorPagination,SYSTEM_ERROR_PAGE_SIZE } from '../../src/features/system-errors/SystemErrorPagination';

it('uses accessible custom dropdown instead of browser-native select for severity filters',()=>{
 const markup=renderToStaticMarkup(<SystemErrorSelect label="ระดับความรุนแรง" value="warning" options={[
  {value:'',label:'ทั้งหมด'},{value:'warning',label:'เฝ้าระวัง (Warning)'}]} onChange={()=>{}}/>);
 expect(markup).toContain('aria-haspopup="listbox"');
 expect(markup).toContain('aria-expanded="false"');
 expect(markup).toContain('เฝ้าระวัง (Warning)');
 expect(markup).not.toContain('<select');
});

it('renders custom Buddhist Era calendar without native date input and calculates leap-month days',()=>{
 const markup=renderToStaticMarkup(<SystemErrorDatePicker label="จากวันที่" value="2026-11-11" onChange={()=>{}}/>);
 expect(markup).toContain('aria-haspopup="dialog"');
 expect(markup).toContain('11 พฤศจิกายน 2569');
 expect(markup).not.toContain('type="date"');
 expect(calendarDays(2024,2).filter(Boolean)).toHaveLength(29);
 expect(calendarDays(2026,11).filter(Boolean)).toHaveLength(30);
 expect(displayThaiDate('')).toBe('เลือกวันที่');
 expect(displayThaiDate('2026-11-11')).toBe('11 พฤศจิกายน 2569');
});

it('generates direct numbered pages with stable ellipses and enables jumping to any visible page',()=>{
 expect(SYSTEM_ERROR_PAGE_SIZE).toBe(15);
 expect(numberedPages(1,3)).toEqual([1,2,3]);
 expect(numberedPages(2,15)).toEqual([1,2,3,4,'ellipsis',15]);
 expect(numberedPages(8,15)).toEqual([1,'ellipsis',7,8,9,'ellipsis',15]);
 expect(numberedPages(14,15)).toEqual([1,'ellipsis',12,13,14,15]);
 const markup=renderToStaticMarkup(<SystemErrorPagination page={2} totalPages={3} totalItems={37} busy={false} onPage={()=>{}}/>);
 expect(markup).toContain('แสดง 16–30 จาก 37 รายการ');
 expect(markup).toContain('aria-label="หน้า 3"');
 expect(markup).toContain('aria-current="page"');
 expect(markup).toContain('หน้า 2 จาก 3');
 const large=renderToStaticMarkup(<SystemErrorPagination page={8} totalPages={30} totalItems={450} busy={false} onPage={()=>{}}/>);
 expect(large).toContain('ไปหน้าที่');
 expect(large).toContain('type="number"');
 expect(large).toContain('max="30"');
});

it('handles empty pages without invalid page numbers',()=>{
 expect(numberedPages(1,1)).toEqual([1]);
 const markup=renderToStaticMarkup(<SystemErrorPagination page={1} totalPages={1} totalItems={0} busy={false} onPage={()=>{}}/>);
 expect(markup).toContain('แสดง 0–0 จาก 0 รายการ');
 expect(markup).toContain('disabled=""');
});
