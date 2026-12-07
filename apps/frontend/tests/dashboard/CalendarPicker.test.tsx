import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarPicker, calendarAction, validCalendarRange, calendarLabels, calendarRange, weekRange } from '../../src/features/dashboard/CalendarPicker';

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

it('displays a Website Buddhist year once and queries the stored date keys for the civil week',()=>{
 const html=renderToStaticMarkup(createElement(CalendarPicker,{section:'center',months:['2569-12'],period:'day',
  from:'2569-12-07',to:'2569-12-07',onRange:()=>{},onSessionExpired:()=>{}}));
 expect(html).toContain('7/12/2569');
 expect(html).not.toContain('3112');
 expect(weekRange('2569-12-07')).toEqual(['2569-12-07','2569-12-13']);
 expect(weekRange('2569-01-01')).toEqual(['2568-12-29','2569-01-04']);
});

it('applies completed calendar selections only when current month data is ready',()=>{
 expect(calendarAction('day','2026-11-18','',false,true)).toEqual({kind:'apply',from:'2026-11-18',to:'2026-11-18'});
 expect(calendarAction('week','2026-11-18','',false,true)).toEqual({kind:'apply',from:'2026-11-16',to:'2026-11-22'});
 expect(calendarAction('month','2024-02-10','',false,true)).toEqual({kind:'apply',from:'2024-02-01',to:'2024-02-29'});
 expect(calendarAction('day','2026-11-18','',false,false)).toEqual({kind:'blocked'});
});
it('waits for a complete valid custom selection and accepts a single day',()=>{
 expect(calendarAction('custom','2026-11-18','',false,true)).toEqual({kind:'start',from:'2026-11-18'});
 expect(calendarAction('custom','2026-11-20','2026-11-18',true,true)).toEqual({kind:'apply',from:'2026-11-18',to:'2026-11-20'});
 expect(calendarAction('custom','2026-11-18','2026-11-18',true,true)).toEqual({kind:'apply',from:'2026-11-18',to:'2026-11-18'});
 expect(validCalendarRange('2024-02-29','2024-02-29')).toBe(true);
 expect(validCalendarRange('2026-02-30','2026-03-01')).toBe(false);
 expect(validCalendarRange('2025-01-01','2026-01-02')).toBe(false);
 expect(validCalendarRange('2026-11-20','2026-11-18')).toBe(false);
});
