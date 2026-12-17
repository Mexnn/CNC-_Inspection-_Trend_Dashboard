import {afterEach, expect, it, vi} from 'vitest';
import {createAccountService, RefreshOutcomeUnknownError, type Session} from '../../src/lib/account-service';

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
function deferred<T>() {
 let resolve!:(value:T)=>void;
 const promise=new Promise<T>(done=>{resolve=done;});
 return {resolve,promise};
}
const user:Session={user_id:'1',employee_id:'00001',full_name:'QA',role:'viewer',is_active:true};
const json=(body:unknown,status=200)=>Response.json(body,{status});
const valid=()=>json({user,server_time:new Date().toISOString(),access_expires_at:new Date(Date.now()+900000).toISOString(),session_expires_at:new Date(Date.now()+28800000).toISOString()});
const denied=()=>json({},401);
const csrf=()=>json({csrfToken:'fixture'});

it('keeps anonymous bootstrap bounded and preserves 401',async()=>{
 const calls:string[]=[];
 const service=createAccountService(async path=>{
  calls.push(String(path).split('/').pop()!);
  return String(path).endsWith('/csrf')?csrf():denied();
 },async work=>work());
 expect(await service.currentSession()).toBeNull();
 expect(calls).toEqual(['me','me','csrf','refresh']);
});
it.each(['offline','503'])('recovers after %s on CSRF GET before rotation',async failure=>{
 let online=false,posts=0,renewed=false;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return renewed?valid():denied();
  if(String(path).endsWith('/csrf')){
   if(online)return csrf();
   if(failure==='offline')throw new TypeError('offline');
   return json({},503);
  }
  posts++;renewed=true;return valid();
 },async work=>work());
 await expect(service.currentSession()).rejects.toThrow();
 expect(posts).toBe(0);online=true;
 expect(await service.currentSession()).toEqual(user);
 expect(posts).toBe(1);
});
it('honors refresh Retry-After across checks but still allows safe me reads',async()=>{
 vi.useFakeTimers();
 let posts=0,renewed=false;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return renewed?valid():denied();
  if(String(path).endsWith('/csrf'))return csrf();
  if(++posts===1)return Response.json({},{status:429,headers:{'Retry-After':'90'}});
  renewed=true;return valid();
 },async work=>work());
 await expect(service.currentSession()).rejects.toMatchObject({status:429});
 await vi.advanceTimersByTimeAsync(60000);
 await expect(service.currentSession()).rejects.toMatchObject({status:429,retryAfterSeconds:30});
 expect(posts).toBe(1);
 await vi.advanceTimersByTimeAsync(30000);
 expect(await service.currentSession()).toEqual(user);
 expect(posts).toBe(2);
});
it('does not rotate after logout during pending refresh CSRF',async()=>{
 const pending=deferred<Response>(),started=deferred<void>();
 let waiting=true,posts=0;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return denied();
  if(String(path).endsWith('/csrf')&&waiting){waiting=false;started.resolve();return pending.promise;}
  if(String(path).endsWith('/refresh'))posts++;
  return csrf();
 },async work=>work());
 const check=service.currentSession();
 await started.promise;await service.logout();pending.resolve(csrf());
 await expect(check).rejects.toThrow('SESSION_CHANGED');
 expect(posts).toBe(0);
});
it('discards delayed 401 from previous identity before recovery',async()=>{
 const pending=deferred<Response>();
 let posts=0;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return pending.promise;
  if(String(path).endsWith('/login'))return valid();
  if(String(path).endsWith('/refresh'))posts++;
  return csrf();
 },async work=>work());
 const check=service.currentSession();
 await service.login(user.employee_id,'fixture');
 pending.resolve(denied());
 await expect(check).rejects.toThrow('SESSION_CHANGED');
 expect(posts).toBe(0);
 expect(service.getSessionTiming!()).not.toBeNull();
});
it('fails closed if the HTTP lease changes during CSRF',async()=>{
 let lease:string|null=null,posts=0;
 vi.stubGlobal('navigator',{});
 vi.stubGlobal('window',{localStorage:{getItem:()=>lease,setItem:(_:string,v:string)=>{lease=v;},removeItem:()=>{lease=null;}}});
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return denied();
  if(String(path).endsWith('/csrf')){lease=JSON.stringify({owner:'other',expires:Date.now()+15000});return csrf();}
  posts++;return denied();
 });
 await expect(service.currentSession()).rejects.toThrow();
 expect(posts).toBe(0);
});
it.each(['lost','500'])('never replays ambiguous POST (%s), recovers via me when cookie arrives',async failure=>{
 let posts=0,received=false;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return received?valid():denied();
  if(String(path).endsWith('/csrf'))return csrf();
  posts++;if(failure==='lost')throw new TypeError('lost');
  return json({},500);
 },async work=>work());
 for(let i=0;i<2;i++)await expect(service.currentSession()).rejects.toBeInstanceOf(RefreshOutcomeUnknownError);
 received=true;
 expect(await service.currentSession()).toEqual(user);
 expect(posts).toBe(1);
});
it('does not let another HTTP tab repeat an ambiguous refresh after the lease is released',async()=>{
 const shared=new Map<string,string>();
 vi.stubGlobal('navigator',{});
 vi.stubGlobal('window',{localStorage:{
  getItem:(k:string)=>shared.get(k)??null,
  setItem:(k:string,v:string)=>shared.set(k,v),
  removeItem:(k:string)=>shared.delete(k),
 }});
 let posts=0,restored=false;
 const fetcher:typeof fetch=async path=>{
  if(String(path).endsWith('/me'))return restored?valid():denied();
  if(String(path).endsWith('/csrf'))return csrf();
  posts++;throw new TypeError('response lost');
 };
 const first=createAccountService(fetcher),second=createAccountService(fetcher);
 await expect(first.currentSession()).rejects.toBeInstanceOf(RefreshOutcomeUnknownError);
 await expect(second.currentSession()).rejects.toBeInstanceOf(RefreshOutcomeUnknownError);
 expect(posts).toBe(1);
 restored=true;
 expect(await second.currentSession()).toEqual(user);
 expect(shared.size).toBe(0);
});

it('ignores a late refresh rejection after logout and login as another user',async()=>{
 const pending=deferred<Response>(),started=deferred<void>();
 const other={...user,user_id:'2',role:'admin'};
 let rotated=0,loggedIn=false;
 const service=createAccountService(async path=>{
  const url=String(path);
  if(url.endsWith('/me'))return loggedIn?valid():denied();
  if(url.endsWith('/login')){
   loggedIn=true;
   return json({...await valid().json(),user:other});
  }
  if(url.endsWith('/refresh')){rotated++;started.resolve();return pending.promise;}
  return csrf();
 },async work=>work());
 const stale=service.currentSession();
 await started.promise;
 await service.logout();
 expect(await service.login('00002','fixture')).toEqual(other);
 pending.resolve(denied());
 await expect(stale).rejects.toThrow('SESSION_CHANGED');
 expect(await service.proactiveRefresh!()).toEqual(other);
 expect(rotated).toBe(1);
});

it('does not replay a user mutation when its response is lost',async()=>{
 let writes=0;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me'))return valid();
  if(String(path).endsWith('/csrf'))return csrf();
  writes++;throw new TypeError('offline');
 });
 await expect(service.updateUser('1',user)).rejects.toThrow('offline');
 expect(writes).toBe(1);
});

it('does not rotate on timed out me and accepts a later successful check',async()=>{
 let first=true;
 const service=createAccountService(async (path,init)=>{
  expect(String(path)).toMatch(/\/me$/);
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  if(first){first=false;throw new DOMException('timeout','TimeoutError');}
  return valid();
 },async work=>work());
 await expect(service.currentSession()).rejects.toMatchObject({name:'TimeoutError'});
 expect(await service.currentSession()).toEqual(user);
});

it('rejects an expired lease after timer throttling even if ownership has not changed',async()=>{
 vi.useFakeTimers();
 const shared=new Map<string,string>();
 vi.stubGlobal('navigator',{});
 vi.stubGlobal('window',{localStorage:{
  getItem:(k:string)=>shared.get(k)??null,
  setItem:(k:string,v:string)=>shared.set(k,v),
  removeItem:(k:string)=>shared.delete(k),
 }});
 let posts=0;
 const service=createAccountService(async path=>{
  if(String(path).endsWith('/me')){vi.setSystemTime(Date.now()+16000);return denied();}
  if(String(path).endsWith('/csrf'))return csrf();
  posts++;return denied();
 });
 const result=expect(service.currentSession()).rejects.toThrow();
 await vi.advanceTimersByTimeAsync(200);
 await result;
 expect(posts).toBe(0);
});
