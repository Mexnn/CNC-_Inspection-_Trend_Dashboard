// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CalendarPicker} from '../../src/features/dashboard/CalendarPicker';
import {dashboardService} from '../../src/features/dashboard/dashboard-service';
import type {CalendarDay,SectionId} from '../../src/features/dashboard/dashboard-types';

vi.mock('../../src/features/dashboard/dashboard-service',()=>({dashboardService:{calendarMonth:vi.fn()}}));
const calendarMonth=vi.mocked(dashboardService.calendarMonth);
const onRange=vi.fn(),onSessionExpired=vi.fn(),noNetwork=vi.fn(()=>{throw Error('unexpected network');});
let root:Root,host:HTMLDivElement;
const mockDay=(count:number):CalendarDay=>({date:'2026-11-10',report_count:count,candidate_count:count});
function deferred(){let resolve!:(days:CalendarDay[])=>void;let reject!:(reason:Error)=>void;
 const promise=new Promise<CalendarDay[]>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
async function tick(action:()=>void){await act(async()=>{action();await Promise.resolve();});}
async function render(section:SectionId|''){await tick(()=>root.render(<CalendarPicker section={section} months={['2026-11']} period="day" from="" to="" onRange={onRange} onSessionExpired={onSessionExpired}/>));}
const trigger=()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!;
const day=(date='2026-11-10')=>host.querySelector<HTMLButtonElement>(`[data-calendar-date="${date}"]`)!;
const dialog=()=>host.querySelector('[role="dialog"]');
async function open(){await tick(()=>trigger().click());}
function chooseCustom(){const buttons=[...host.querySelectorAll<HTMLButtonElement>('.period-options button')];expect(buttons).toHaveLength(4);buttons[3].click();}
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',noNetwork);
 calendarMonth.mockReset();onRange.mockReset();onSessionExpired.mockReset();noNetwork.mockClear();
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();expect(noNetwork).not.toHaveBeenCalled();vi.unstubAllGlobals();});
it('discards a custom range draft on station switch, then applies only a fresh day for ARM',async()=>{
 calendarMonth.mockResolvedValueOnce([mockDay(9)]).mockResolvedValueOnce([mockDay(2)]);
 await render('center');await open();expect(day().getAttribute('data-status')).toBe('available');
 await tick(chooseCustom);await tick(()=>day().click());expect(onRange).not.toHaveBeenCalled();
 await render('arm');expect(dialog()).toBeNull();expect(trigger().getAttribute('aria-expanded')).toBe('false');
 expect(calendarMonth).toHaveBeenCalledTimes(1);expect(onRange).not.toHaveBeenCalled();
 await open();expect(calendarMonth.mock.calls[1].slice(0,2)).toEqual(['arm','2026-11']);
 expect(day().getAttribute('aria-label')).toContain('2');await tick(()=>day('2026-11-12').click());
 expect(onRange).toHaveBeenCalledExactlyOnceWith('day','2026-11-12','2026-11-12');
});
it('aborts pending CENTER data and ignores its late success after ARM opens in the same month',async()=>{
 const old=deferred(),fresh=deferred();calendarMonth.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
 await render('center');await open();const oldSignal=calendarMonth.mock.calls[0][2];expect(day().disabled).toBe(true);
 await render('arm');expect(oldSignal.aborted).toBe(true);expect(dialog()).toBeNull();
 await open();expect(day().disabled).toBe(true);
 await tick(()=>old.resolve([mockDay(9)]));expect(day().disabled).toBe(true);expect(day().getAttribute('data-status')).toBe('loading');
 expect(onRange).not.toHaveBeenCalled();await tick(()=>fresh.resolve([]));
 expect(day().disabled).toBe(false);expect(day().getAttribute('data-status')).toBe('empty');
 await tick(()=>day().click());expect(onRange).toHaveBeenCalledExactlyOnceWith('day','2026-11-10','2026-11-10');
});
it('closes when the section becomes empty and ignores an obsolete failure before a fresh BOOM selection',async()=>{
 const old=deferred();calendarMonth.mockReturnValueOnce(old.promise).mockResolvedValueOnce([mockDay(3)]);
 await render('center');await open();const signal=calendarMonth.mock.calls[0][2];
 await render('');expect(signal.aborted).toBe(true);expect(dialog()).toBeNull();expect(trigger().disabled).toBe(true);
 await tick(()=>old.reject(Object.assign(new Error('obsolete'),{status:401})));
 expect(onSessionExpired).not.toHaveBeenCalled();expect(onRange).not.toHaveBeenCalled();
 await render('boom');expect(dialog()).toBeNull();await open();
 expect(calendarMonth.mock.calls[1].slice(0,2)).toEqual(['boom','2026-11']);
 expect(day().getAttribute('data-status')).toBe('available');expect(day().getAttribute('aria-label')).toContain('3');
});

