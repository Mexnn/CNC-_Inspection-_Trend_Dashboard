import {afterEach,expect,test,vi} from 'vitest';
import {createDashboardService,DashboardError,setFactoryPreviewMode} from '../../src/features/dashboard/dashboard-service';

function mockFetcher(response:Response){
 return vi.fn(async(url:RequestInfo|URL,options?:RequestInit)=>{
  expect(String(url)).toContain('/api/v1/dashboard/');
  expect(options?.credentials).toBe('same-origin');
  return response;
 });
}

afterEach(()=>setFactoryPreviewMode(false));

test('Local Mock mode never sends Factory Preview header',async()=>{
 const fetcher=mockFetcher(new Response(JSON.stringify({data:{dates:['2026-11-23']}}),{status:200,headers:{'Content-Type':'application/json'}}));
 const service=createDashboardService(fetcher as typeof fetch);
 expect(await service.dates('center',new AbortController().signal)).toEqual(['2026-11-23']);
 const options=fetcher.mock.calls[0]?.[1] as RequestInit;
 expect(options.headers).toBeUndefined();
});

test('Factory Preview explicitly selects Source and never silently falls back to Mock',async()=>{
 setFactoryPreviewMode(true);
 const fetcher=mockFetcher(new Response(JSON.stringify({error:{code:'SECTION_NOT_AVAILABLE'}}),{status:422,headers:{'Content-Type':'application/json'}}));
 const service=createDashboardService(fetcher as typeof fetch);
 await expect(service.live('boom',new AbortController().signal)).rejects.toMatchObject({status:422,code:'SECTION_NOT_AVAILABLE'} satisfies Partial<DashboardError>);
 expect(fetcher).toHaveBeenCalledTimes(1);
 const options=fetcher.mock.calls[0]?.[1] as RequestInit;
 expect(options.headers).toEqual({'X-CNC-Data-Source':'factory_snapshot'});
});

test('Factory Preview status requires the authenticated API response, not a Mock fixture',async()=>{
 setFactoryPreviewMode(true);
 const response={data:{available:true,stations:{center:{captured_at:'2026-11-23T10:06:35.106Z',retrieved:150,displayed:100,quarantined:7,engineering_approved:false}}}};
 const fetcher=mockFetcher(new Response(JSON.stringify(response),{status:200,headers:{'Content-Type':'application/json'}}));
 const service=createDashboardService(fetcher as typeof fetch);
 const status=await service.previewStatus(new AbortController().signal);
 expect(status.available).toBe(true);
 expect(status.stations?.center.displayed).toBe(100);
 expect(status.stations?.center.engineering_approved).toBe(false);
});
