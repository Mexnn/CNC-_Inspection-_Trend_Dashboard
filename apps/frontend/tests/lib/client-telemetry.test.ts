import { afterEach, expect, it, vi } from 'vitest';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.resetModules();});
const json=(data:unknown,status:number)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
function browser(){
 const values=new Map<string,string>();
 const storage={
  getItem:(key:string)=>values.get(key)??null,
  setItem:(key:string,value:string)=>{values.set(key,value);},
 };
 vi.stubGlobal('window',{location:{pathname:'/dashboard'},sessionStorage:storage});
 return values;
}
it('queues identical distinct runtime incidents and replays after a failed telemetry POST',async()=>{
 const values=browser();
 const received:unknown[]=[];
 let failing=true;
 vi.stubGlobal('fetch',vi.fn(async(url:string,request?:RequestInit)=>{
  if(url==='/api/v1/auth/csrf')return json({csrfToken:'safe'},200);
  if(url==='/api/v1/telemetry/client-errors'){
   if(failing)return json({error:{code:'TELEMETRY_STORAGE_UNAVAILABLE'}},503);
   received.push(JSON.parse(String(request?.body)));
   return json({data:{accepted:true}},202);
  }
  throw new Error('unexpected test endpoint');
 }));
 let mod=await import('../../src/lib/client-telemetry');
 mod.reportClientError('CLIENT_RUNTIME_ERROR','dashboard');
 await vi.waitFor(()=>expect((vi.mocked(fetch)).mock.calls.length).toBeGreaterThanOrEqual(2));
 expect([...values.values()].join('')).toContain('CLIENT_RUNTIME_ERROR');
 failing=false;
 vi.resetModules(); // Simulates a page reload with sessionStorage retained.
 mod=await import('../../src/lib/client-telemetry');
 mod.reportClientError('CLIENT_RUNTIME_ERROR','dashboard');
 await vi.waitFor(()=>expect(received).toHaveLength(2));
 expect(received).toEqual([
  {code:'CLIENT_RUNTIME_ERROR',route:'/dashboard',component:'dashboard'},
  {code:'CLIENT_RUNTIME_ERROR',route:'/dashboard',component:'dashboard'},
 ]);
 expect([...values.values()].join('')).toContain('[]');
});
it('retains an unsent incident when the CSRF session is missing instead of falsely claiming it was saved',async()=>{
 const values=browser();
 vi.stubGlobal('fetch',vi.fn(async()=>json({error:{code:'UNAUTHENTICATED'}},401)));
 const {reportClientError}=await import('../../src/lib/client-telemetry');
 reportClientError('CLIENT_UNHANDLED_REJECTION');
 await vi.waitFor(()=>expect(fetch).toHaveBeenCalledOnce());
 expect([...values.values()].join('')).toContain('CLIENT_UNHANDLED_REJECTION');
});
