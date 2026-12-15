import { expect, it, vi } from 'vitest';
import { createDashboardService } from '../../src/features/dashboard/dashboard-service';
it('unwraps the confirmed envelope and encodes the selected model', async () => {
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{models:['A+B']},meta:{request_id:'r'}}),{status:200}));
 const service=createDashboardService(fetcher);
 expect(await service.models('center','2026-10-27',new AbortController().signal)).toEqual(['A+B']);
 expect(String(fetcher.mock.calls[0][0])).toContain('section=center');
});
it('preserves backend error code and request ID', async () => {
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({error:{code:'DASHBOARD_QUERY_FAILED',message_th:'โหลดไม่ได้'},request_id:'r1'}),{status:500}));
 await expect(createDashboardService(fetcher).sections(new AbortController().signal)).rejects.toMatchObject({code:'DASHBOARD_QUERY_FAILED',requestId:'r1'});
});

it('requests only the visible month and keeps period availability separate from eligible results',async()=>{
 const fetcher=vi.fn().mockImplementation(async(url:string)=>new Response(JSON.stringify({
  data:url.includes('calendar-month')
   ? {days:[{date:'2026-10-27',report_count:3,candidate_count:2}]}
   : {days_with_data:1,days_with_candidate:1,report_count:3,candidate_count:2},
 }),{status:200}));
 const service=createDashboardService(fetcher);
 const signal=new AbortController().signal;
 expect(await service.calendarMonth('center','2026-10',signal)).toEqual([{date:'2026-10-27',report_count:3,candidate_count:2}]);
 expect(await service.periodAvailability('center','2026-10-23','2026-10-27',signal))
  .toMatchObject({days_with_data:1,report_count:3});
 expect(String(fetcher.mock.calls[0][0])).toContain('calendar-month?section=center&month=2026-10');
 expect(String(fetcher.mock.calls[1][0])).toContain('period-availability?section=center&from=2026-10-23&to=2026-10-27');
});

it('does not begin session recovery when a Live 401 arrives after the request was cancelled',async()=>{
 const {accountService}=await import('../../src/lib/account-service');
 const auth=vi.spyOn(accountService,'currentSession').mockResolvedValue({user_id:'1',employee_id:'00001',full_name:'QA',role:'viewer',is_active:true});
 const controller=new AbortController();
 const fetcher=vi.fn(async()=>{controller.abort(new DOMException('Aborted','AbortError'));return new Response('',{status:401});});
 try{await expect(createDashboardService(fetcher).live('center',controller.signal)).rejects.toMatchObject({name:'AbortError'});
 expect(fetcher).toHaveBeenCalledTimes(1);expect(auth).not.toHaveBeenCalled();
 }finally{auth.mockRestore();}
});
it('does not retry a stale Live 401 when cancellation happens during asynchronous recovery',async()=>{
 const {accountService}=await import('../../src/lib/account-service');
 const controller=new AbortController();
 const auth=vi.spyOn(accountService,'currentSession').mockImplementation(async()=>{controller.abort(new DOMException('Aborted','AbortError'));return {user_id:'1',employee_id:'00001',full_name:'QA',role:'viewer',is_active:true};});
 const fetcher=vi.fn(async()=>new Response('',{status:401}));
 try{await expect(createDashboardService(fetcher).live('arm',controller.signal)).rejects.toMatchObject({name:'AbortError'});
 expect(fetcher).toHaveBeenCalledTimes(1);expect(auth).toHaveBeenCalledTimes(1);
 }finally{auth.mockRestore();}
});
it('retains one successful dashboard retry after a genuine non-aborted 401 recovery',async()=>{
 const {accountService}=await import('../../src/lib/account-service');
 const auth=vi.spyOn(accountService,'currentSession').mockResolvedValue({user_id:'1',employee_id:'00001',full_name:'QA',role:'viewer',is_active:true});
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('',{status:401})).mockResolvedValueOnce(new Response(JSON.stringify({data:{count:30}}),{status:200}));
 try{expect((await createDashboardService(fetcher).live('center',new AbortController().signal)).count).toBe(30);
 expect(fetcher).toHaveBeenCalledTimes(2);expect(auth).toHaveBeenCalledTimes(1);
 }finally{auth.mockRestore();}
});

it('passes verified CENTER freshness metadata only to CENTER views',async()=>{
 const source={generation:1,captured_at:'2026-11-23T08:00:00.000Z',stale:true};
 const response=(center_source:unknown)=>new Response(JSON.stringify({data:{count:1},meta:{center_source}}),{status:200});
 const fetcher=vi.fn().mockResolvedValueOnce(response(source)).mockResolvedValueOnce(response(source))
  .mockResolvedValueOnce(response({...source,captured_at:'invalid'}));
 const service=createDashboardService(fetcher),signal=new AbortController().signal;
 expect((await service.live('center',signal)).center_source).toEqual(source);
 expect((await service.live('arm',signal)).center_source).toBeUndefined();
 expect((await service.live('center',signal)).center_source).toBeUndefined();
});

it('backs off only the busy selection without refreshing auth',async()=>{
 const fetcher=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({error:{code:'DASHBOARD_BUSY'}}),
  {status:429,headers:{'Retry-After':'2'}}));
 const service=createDashboardService(fetcher);
 const signal=new AbortController().signal;
 vi.useFakeTimers();
 try {
  for(const section of ['center','center','arm'] as const)
   await expect(service.models(section,'2026-10-27',signal)).rejects.toMatchObject({code:'DASHBOARD_BUSY'});
  expect(fetcher).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(2000);
  await expect(service.models('center','2026-10-27',signal)).rejects.toMatchObject({status:429});
  expect(fetcher).toHaveBeenCalledTimes(3);
 } finally {vi.useRealTimers();}
});
