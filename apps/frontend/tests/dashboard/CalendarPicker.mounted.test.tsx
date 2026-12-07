// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarPicker } from '../../src/features/dashboard/CalendarPicker';
import { dashboardService } from '../../src/features/dashboard/dashboard-service';
import type { PeriodMode } from '../../src/features/dashboard/dashboard-types';

let host:HTMLDivElement,root:Root;
const onRange=vi.fn();
const props={section:'center' as const,months:['2026-11'],period:'day' as PeriodMode,from:'',to:'',onRange,onSessionExpired:vi.fn()};
async function tick(fn:()=>void){await act(async()=>{fn();await Promise.resolve();});}
function button(text:string){const found=[...host.querySelectorAll('button')].find(x=>x.textContent?.trim()===text);if(!found)throw Error('missing '+text);return found;}
function date(value:string){const el=host.querySelector<HTMLButtonElement>(`[data-calendar-date="${value}"]`);if(!el)throw Error('missing date '+value);return el;}
async function render(overrides:Partial<typeof props>={}){await act(async()=>{root.render(<CalendarPicker {...props} {...overrides}/>);});}
async function open(){await tick(()=>button('เลือกวันที่').click());}
async function change(input:HTMLInputElement,value:string){await tick(()=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});}
beforeEach(()=>{vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);onRange.mockReset();vi.spyOn(dashboardService,'calendarMonth').mockResolvedValue([]);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();});
it('applies a day exactly once, closes, and returns focus to the trigger',async()=>{
 await render();await open();await tick(()=>date('2026-11-18').click());
 expect(onRange).toHaveBeenCalledOnce();expect(onRange).toHaveBeenCalledWith('day','2026-11-18','2026-11-18');
 expect(host.querySelector('[role="dialog"]')).toBeNull();expect(document.activeElement).toBe(host.querySelector('.calendar-trigger'));
});
it('applies a Monday–Sunday week and a month',async()=>{
 await render();await open();await tick(()=>button('รายสัปดาห์').click());await tick(()=>date('2026-11-18').click());
 expect(onRange).toHaveBeenCalledWith('week','2026-11-16','2026-11-22');
 await open();await tick(()=>button('รายเดือน').click());await tick(()=>date('2026-11-05').click());
 expect(onRange).toHaveBeenLastCalledWith('month','2026-11-01','2026-11-30');
});
it('applies the full leap-year February when choosing the displayed month',async()=>{
 await render({months:['2024-02']});await open();await tick(()=>button('รายเดือน').click());
 await tick(()=>button('เลือกเดือนนี้').click());
 expect(onRange).toHaveBeenCalledOnce();expect(onRange).toHaveBeenCalledWith('month','2024-02-01','2024-02-29');
});
it('navigates available Website years and months separately using stored keys',async()=>{
 await render({months:['2569-12','2569-11','2568-11','2565-10']});await open();
 const year=host.querySelector<HTMLSelectElement>('[aria-label="ปีที่มีข้อมูล"]')!;
 const month=host.querySelector<HTMLSelectElement>('[aria-label="เดือนที่มีข้อมูล"]')!;
 const select=(el:HTMLSelectElement,value:string)=>tick(()=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));});
 expect([...year.options].map(option=>option.value)).toEqual(['','2569','2568','2565']);
 await select(month,'2569-11');await select(year,'2568');
 expect(month.value).toBe('2568-11');
 expect(dashboardService.calendarMonth).toHaveBeenLastCalledWith('center','2568-11',expect.any(AbortSignal));
 expect(onRange).not.toHaveBeenCalled();
 await tick(()=>date('2568-11-12').click());expect(onRange).toHaveBeenCalledWith('day','2568-11-12','2568-11-12');
});
it('shows a civil leap day without allowing an impossible Website date key',async()=>{
 await render({months:['2567-02']});await open();
 const leap=host.querySelector<HTMLButtonElement>('button[aria-label*="ไม่มีคีย์วันที่นี้"]');
 expect(leap?.textContent).toBe('29');expect(leap?.disabled).toBe(true);
 expect(date('2567-02-28').disabled).toBe(false);
 await tick(()=>button('รายเดือน').click());await tick(()=>button('เลือกเดือนนี้').click());
 expect(onRange).toHaveBeenCalledWith('month','2567-02-01','2567-02-28');
});
it('waits for the second custom click and then applies once',async()=>{
 await render();await open();await tick(()=>button('กำหนดเอง').click());await tick(()=>date('2026-11-10').click());
 expect(onRange).not.toHaveBeenCalled();expect(host.querySelector('[role="dialog"]')).not.toBeNull();
 await tick(()=>date('2026-11-20').click());expect(onRange).toHaveBeenCalledOnce();expect(onRange).toHaveBeenCalledWith('custom','2026-11-10','2026-11-20');
});
it('applies a newly typed custom range once both dates are provided',async()=>{
 await render();await open();await tick(()=>button('กำหนดเอง').click());const inputs=host.querySelectorAll<HTMLInputElement>('input[type=date]');
 await change(inputs[0],'2026-11-10');expect(onRange).not.toHaveBeenCalled();
 await change(inputs[1],'2026-11-20');expect(onRange).toHaveBeenCalledOnce();expect(onRange).toHaveBeenCalledWith('custom','2026-11-10','2026-11-20');
});
it('applies one edit to an existing complete custom range, matching Sec260',async()=>{
 await render({period:'custom',from:'2026-11-10',to:'2026-11-20'});
 await tick(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());
 const input=host.querySelector<HTMLInputElement>('input[type=date]')!;await change(input,'2026-11-12');
 expect(onRange).toHaveBeenCalledOnce();expect(onRange).toHaveBeenCalledWith('custom','2026-11-12','2026-11-20');expect(host.querySelector('[role="dialog"]')).toBeNull();
});
it('edits both existing custom endpoints in two successive openings',async()=>{
 await render({period:'custom',from:'2026-11-10',to:'2026-11-20'});
 await tick(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());
 await change(host.querySelector<HTMLInputElement>('input[type=date]')!,'2026-11-12');
 expect(onRange).toHaveBeenLastCalledWith('custom','2026-11-12','2026-11-20');
 await render({period:'custom',from:'2026-11-12',to:'2026-11-20'});
 await tick(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());
 await change(host.querySelectorAll<HTMLInputElement>('input[type=date]')[1],'2026-11-22');
 expect(onRange).toHaveBeenCalledTimes(2);expect(onRange).toHaveBeenLastCalledWith('custom','2026-11-12','2026-11-22');
});
it('Escape and cancel discard a draft',async()=>{
 await render();await open();await tick(()=>button('กำหนดเอง').click());await tick(()=>date('2026-11-10').click());
 await tick(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));expect(onRange).not.toHaveBeenCalled();expect(host.querySelector('[role="dialog"]')).toBeNull();expect(document.activeElement).toBe(host.querySelector('.calendar-trigger'));
 await open();await tick(()=>button('ยกเลิก').click());expect(onRange).not.toHaveBeenCalled();
 expect(document.activeElement).toBe(host.querySelector('.calendar-trigger'));
});
it('month navigation does not apply and rapid repeated activation applies only once',async()=>{
 await render();await open();await tick(()=>host.querySelector<HTMLButtonElement>('[aria-label="เดือนก่อนหน้า"]')!.click());
 expect(onRange).not.toHaveBeenCalled();
 const target=date('2026-10-12');await tick(()=>{target.click();target.click();});
 expect(onRange).toHaveBeenCalledOnce();
});
it('disables choices while loading and on calendar API error',async()=>{
 let reject!:(reason:Error)=>void;vi.mocked(dashboardService.calendarMonth).mockReturnValue(new Promise((_resolve,r)=>{reject=r;}));
 await render();await open();expect(date('2026-11-10').disabled).toBe(true);await tick(()=>date('2026-11-10').click());expect(onRange).not.toHaveBeenCalled();
 await act(async()=>{reject(new Error('offline'));await Promise.resolve();});expect(date('2026-11-10').disabled).toBe(true);await tick(()=>date('2026-11-10').click());expect(onRange).not.toHaveBeenCalled();
});
