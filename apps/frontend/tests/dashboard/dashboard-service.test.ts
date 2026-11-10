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
