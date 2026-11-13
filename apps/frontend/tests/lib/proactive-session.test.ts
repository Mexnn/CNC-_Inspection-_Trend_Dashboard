import {afterEach,expect,it,vi} from 'vitest';
import {createAccountService,RefreshOutcomeUnknownError,timingFromEnvelope,PROACTIVE_REFRESH_MARGIN_MS,type Session,type AccountService} from '../../src/lib/account-service';
import {startProactiveSessionLifecycle} from '../../src/lib/proactive-session';
import type {RefreshCoordinator} from '../../src/lib/cross-tab-refresh';

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});
const user:Session={user_id:'1',employee_id:'00001',full_name:'QA',role:'viewer',is_active:true};
const envelope=(accessMs:number,sessionMs=8*3600_000)=>{
 const now=Date.now();return {user,access_expires_at:new Date(now+accessMs).toISOString(),session_expires_at:new Date(now+sessionMs).toISOString(),server_time:new Date(now).toISOString()};
};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});

it('uses server-relative expiry without trusting a skewed browser wall clock',()=>{
 const serverTime='2026-11-12T08:00:00.000Z';
 const value={user,server_time:serverTime,access_expires_at:'2026-11-12T08:15:00.000Z',session_expires_at:'2026-11-12T16:00:00.000Z'};
 const t=timingFromEnvelope(value,1200)!;
 expect(t.accessRemainingMs).toBe(898800);
 expect(t.sessionRemainingMs).toBe(28798800);
 expect(timingFromEnvelope({...value,access_expires_at:'bad'},10)).toBeNull();
});
it('actually rotates before expiry even when /auth/me returns 200, not just rechecks',async()=>{
 let updated=false,rotations=0;
 const fetcher=vi.fn(async(path:RequestInfo|URL)=>{
  const p=String(path);
  if(p==='/api/v1/auth/me')return json(envelope(updated?900000:55_000));
  if(p==='/api/v1/auth/csrf')return json({csrfToken:'csrf'});
  if(p==='/api/v1/auth/refresh'){updated=true;rotations++;return json(envelope(900000));}
  throw Error('unexpected:'+p);
 }) as typeof fetch;
 const coordinate:RefreshCoordinator=async work=>work();
 const service=createAccountService(fetcher,coordinate);
 expect(await service.currentSession()).not.toBeNull();
 expect(service.getSessionTiming!()!.accessRemainingMs).toBeLessThan(PROACTIVE_REFRESH_MARGIN_MS);
 expect((await service.proactiveRefresh!())?.user_id).toBe(user.user_id);
 expect(rotations).toBe(1);
 expect(service.getSessionTiming!()!.accessRemainingMs).toBeGreaterThan(800_000);
 await service.proactiveRefresh!();
 expect(rotations).toBe(1);
});
it('coordinates two tabs: second tab sees newly issued token and does NOT replay refresh',async()=>{
 let last=Promise.resolve(),renewed=false,rotations=0;
 const serial:RefreshCoordinator=async work=>{
  const prev=last;let release!:()=>void;last=new Promise<void>(resolve=>release=resolve);await prev;
  try{return await work();}finally{release();}
 };
 const fetcher=vi.fn(async(path:RequestInfo|URL)=>{
  const p=String(path);
  if(p==='/api/v1/auth/me')return json(envelope(renewed?900000:50_000));
  if(p==='/api/v1/auth/csrf')return json({csrfToken:'csrf'});
  if(p==='/api/v1/auth/refresh'){rotations++;renewed=true;return json(envelope(900000));}
  throw Error(p);
 }) as typeof fetch;
 const a=createAccountService(fetcher,serial),b=createAccountService(fetcher,serial);
 await Promise.all([a.currentSession(),b.currentSession()]);
 expect(await Promise.all([a.proactiveRefresh!(),b.proactiveRefresh!()])).toEqual([user,user]);
 expect(rotations).toBe(1);
});
it('does not automatically replay a refresh when POST outcome is ambiguous',async()=>{
 let posts=0;
 const fetcher=vi.fn(async(path:RequestInfo|URL)=>{
  const p=String(path);
  if(p==='/api/v1/auth/me')return json(envelope(45_000));
  if(p==='/api/v1/auth/csrf')return json({csrfToken:'csrf'});
  if(p==='/api/v1/auth/refresh'){posts++;throw new TypeError('network lost after send');}
  throw Error(p);
 }) as typeof fetch;
 const service=createAccountService(fetcher,async work=>work());
 await service.currentSession();
 await expect(service.proactiveRefresh!()).rejects.toBeInstanceOf(RefreshOutcomeUnknownError);
 await expect(service.proactiveRefresh!()).rejects.toBeInstanceOf(RefreshOutcomeUnknownError);
 expect(posts).toBe(1);
});
it('will not start a stale rotation when logout occurs while a tab waits for a lock',async()=>{
 let release!:()=>void,rotations=0;
 const queued:RefreshCoordinator=async work=>{await new Promise<void>(resolve=>{release=resolve;});return work();};
 const fetcher=vi.fn(async(path:RequestInfo|URL)=>{
  const p=String(path);
  if(p==='/api/v1/auth/me')return json(envelope(30_000));
  if(p==='/api/v1/auth/csrf')return json({csrfToken:'csrf'});
  if(p==='/api/v1/auth/refresh'){rotations++;return json(envelope(900000));}
  if(p==='/api/v1/auth/logout')return new Response(null,{status:204});
  throw Error(p);
 }) as typeof fetch;
 const service=createAccountService(fetcher,queued);
 await service.currentSession();
 const pending=service.proactiveRefresh!();
 await service.logout();
 release();
 await expect(pending).rejects.toThrow('SESSION_CHANGED_DURING_REFRESH');
 expect(rotations).toBe(0);
 expect(service.getSessionTiming!()).toBeNull();
});
function fakeBrowser(){
 const doc=new EventTarget() as Document;let visible='visible';
 Object.defineProperty(doc,'visibilityState',{get:()=>visible});
 const win=new EventTarget() as Window;
 vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
 return {doc,win,setVisibility:(v:'hidden'|'visible')=>{visible=v;doc.dispatchEvent(new Event('visibilitychange'));}};
}
it('schedules one proactive rotation at minute 13, cleans up and does not tie to 15s polling',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
 fakeBrowser();let deadline=Date.now()+900_000;const next=vi.fn(async()=>{deadline=Date.now()+900_000;return user;});
 const service:AccountService={currentSession:async()=>user,login:async()=>user,logout:async()=>{},listUsers:async()=>[],createUser:async()=>{},updateUser:async()=>{},
  getSessionTiming:()=>({accessRemainingMs:deadline-Date.now(),sessionRemainingMs:8*3600_000-(Date.now()-Date.parse('2026-11-12T00:00:00Z'))}),
  proactiveRefresh:next};
 const onSession=vi.fn(),onExpired=vi.fn();
 const stop=startProactiveSessionLifecycle(service,onSession,onExpired);
 await vi.advanceTimersByTimeAsync(12*60_000);
 expect(next).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(60_000);
 expect(next).toHaveBeenCalledTimes(1);
 expect(onSession).toHaveBeenCalledTimes(1);
 stop();expect(vi.getTimerCount()).toBe(0);
 await vi.advanceTimersByTimeAsync(60*60_000);
 expect(next).toHaveBeenCalledTimes(1);expect(onExpired).not.toHaveBeenCalled();
});
it('hidden tab pauses schedule; wake after simulated sleep checks once without runaway refresh',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
 const browser=fakeBrowser();
 let deadline=Date.now()+900_000,refreshes=0;
 const service:AccountService={currentSession:async()=>user,login:async()=>user,logout:async()=>{},listUsers:async()=>[],createUser:async()=>{},updateUser:async()=>{},
 getSessionTiming:()=>({accessRemainingMs:deadline-Date.now(),sessionRemainingMs:8*3600_000}),
 proactiveRefresh:async()=>{refreshes++;deadline=Date.now()+900_000;return user;}};
 const stop=startProactiveSessionLifecycle(service,()=>{},()=>{});
 browser.setVisibility('hidden');
 await vi.advanceTimersByTimeAsync(16*60_000);expect(refreshes).toBe(0);
 browser.setVisibility('visible');await vi.advanceTimersByTimeAsync(0);expect(refreshes).toBe(1);
 stop();expect(vi.getTimerCount()).toBe(0);
});
it('does not extend absolute eight-hour life and calls expiry handler only on confirmed null',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-12T00:00:00Z'));
 fakeBrowser();const ends=Date.now()+8*3600_000;
 const expired=vi.fn(),checks=vi.fn(async()=>Date.now()>ends?null:user);
 const service:AccountService={currentSession:async()=>user,login:async()=>user,logout:async()=>{},listUsers:async()=>[],createUser:async()=>{},updateUser:async()=>{},
 getSessionTiming:()=>({accessRemainingMs:ends-Date.now(),sessionRemainingMs:ends-Date.now()}),proactiveRefresh:checks};
 const stop=startProactiveSessionLifecycle(service,()=>{},expired);
 await vi.advanceTimersByTimeAsync(8*3600_000+2000);
 expect(expired).toHaveBeenCalledTimes(1);
 stop();expect(vi.getTimerCount()).toBe(0);
});

it('does not blindly rotate on focus when the server has no expiration contract yet',async()=>{
 let rotations=0;
 const fetcher=vi.fn(async(path:RequestInfo|URL)=>{
  const p=String(path);
  if(p==='/api/v1/auth/me')return json({user});
  if(p==='/api/v1/auth/refresh'){rotations++;return json({user});}
  throw Error(p);
 }) as typeof fetch;
 const service=createAccountService(fetcher,async work=>work());
 expect(await service.currentSession()).toEqual(user);
 expect(service.getSessionTiming!()).toBeNull();
 expect(await service.proactiveRefresh!()).toEqual(user);
 expect(rotations).toBe(0);
});
