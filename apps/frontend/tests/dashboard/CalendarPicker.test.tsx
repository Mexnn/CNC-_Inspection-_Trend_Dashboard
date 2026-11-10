import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarPicker, calendarLabels, calendarRange, weekRange } from '../../src/features/dashboard/CalendarPicker';

it('offers only the four owner-approved modes and calculates periods using UTC calendar days',()=>{
 expect(Object.keys(calendarLabels)).toEqual(['day','week','month','custom']);
 expect(weekRange('2026-11-01')).toEqual(['2026-10-26','2026-11-01']);
 expect(calendarRange('day','2026-10-27','','')).toEqual(['2026-10-27','2026-10-27']);
 expect(calendarRange('week','2026-10-27','','')).toEqual(['2026-10-26','2026-11-01']);
 expect(calendarRange('month','2024-02-12','','')).toEqual(['2024-02-01','2024-02-29']);
 expect(calendarRange('month','2026-02-12','','')).toEqual(['2026-02-01','2026-02-28']);
 expect(calendarRange('custom','','2026-10-23','2026-10-27')).toEqual(['2026-10-23','2026-10-27']);
 expect(calendarRange('day','','','')).toEqual(['','']);
});
it('retains the manual date selection gate and disabled state until a Section is chosen',()=>{
 const base={months:['2026-10'],period:'day' as const,from:'',to:'',onRange:()=>{},onSessionExpired:()=>{}};
 const empty=renderToStaticMarkup(createElement(CalendarPicker,{...base,section:''}));
 expect(empty).toContain('disabled');
 expect(empty).toContain('เลือกวันที่');
 expect(empty).not.toContain('รายปี');
 const selected=renderToStaticMarkup(createElement(CalendarPicker,{...base,section:'center',from:'2026-10-27',to:'2026-10-27'}));
 expect(selected).toContain('27/10/2569');
 expect(selected).toContain('aria-expanded="false"');
});
