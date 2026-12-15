import { afterEach, expect, it, vi } from 'vitest';
import { createAccountService } from '../../src/lib/account-service';
import type { RefreshCoordinator } from '../../src/lib/cross-tab-refresh';

afterEach(() => vi.restoreAllMocks());
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers:{'Content-Type':'application/json'}});
const user = {user_id:'1', employee_id:'00000', full_name:'Admin Test', role:'admin', is_active:true};
it('preserves employee ID and obtains a fresh CSRF token around login', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({csrfToken:'before'})).mockResolvedValueOnce(json({user})).mockResolvedValueOnce(json({csrfToken:'after'}));
  const service = createAccountService(fetcher);
  expect((await service.login('00000','test')).employee_id).toBe('00000');
  const options = fetcher.mock.calls[1][1] as RequestInit;
  expect(JSON.parse(String(options.body))).toEqual({employee_id:'00000',password:'test'});
  expect(new Headers(options.headers).get('X-CSRF-Token')).toBe('before');
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it('refreshes once after an expired access session and reads rotated CSRF', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({},401)).mockResolvedValueOnce(json({csrfToken:'before'})).mockResolvedValueOnce(json({user})).mockResolvedValueOnce(json({csrfToken:'after'})).mockResolvedValueOnce(json({user}));
  expect((await createAccountService(fetcher).currentSession())?.employee_id).toBe('00000');
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/v1/auth/me','/api/v1/auth/csrf','/api/v1/auth/refresh','/api/v1/auth/csrf','/api/v1/auth/me']);
});
it('loads all user pages and excludes is_active from creation', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({users:[{...user,last_login:null}],next_cursor:'1'})).mockResolvedValueOnce(json({users:[],next_cursor:null})).mockResolvedValueOnce(json({user})).mockResolvedValueOnce(json({csrfToken:'csrf'})).mockResolvedValueOnce(json({user},201));
  const service = createAccountService(fetcher);
  expect(await service.listUsers()).toHaveLength(1);
  await service.createUser({employee_id:'00001',full_name:'Viewer Test',role:'viewer',is_active:true});
  expect(JSON.parse(String((fetcher.mock.calls[4][1] as RequestInit).body))).toEqual({employee_id:'00001',full_name:'Viewer Test',role:'viewer'});
});

it('reads complete 100-record cursor pages and rejects duplicated IDs or incomplete envelopes',async()=>{
  const rows=Array.from({length:301},(_,index)=>({...user,user_id:String(index+1),last_login:null}));
  const fetcher=vi.fn()
    .mockResolvedValueOnce(json({users:rows.slice(0,100),next_cursor:'100'}))
    .mockResolvedValueOnce(json({users:rows.slice(100,200),next_cursor:'200'}))
    .mockResolvedValueOnce(json({users:rows.slice(200,300),next_cursor:'300'}))
    .mockResolvedValueOnce(json({users:rows.slice(300),next_cursor:null}));
  expect(await createAccountService(fetcher).listUsers()).toEqual(rows);
  expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([
    '/api/v1/admin/users?limit=100',
    '/api/v1/admin/users?limit=100&cursor=100',
    '/api/v1/admin/users?limit=100&cursor=200',
    '/api/v1/admin/users?limit=100&cursor=300',
  ]);
  fetcher.mockReset().mockResolvedValueOnce(json({users:rows.slice(0,100),next_cursor:'100'}))
    .mockResolvedValueOnce(json({users:rows.slice(99,102),next_cursor:null}));
  await expect(createAccountService(fetcher).listUsers()).rejects.toThrow('ไม่สามารถโหลดรายชื่อผู้ใช้ครบได้');
  fetcher.mockReset().mockResolvedValueOnce(json({users:rows.slice(0,100),next_cursor:'100'}))
    .mockResolvedValueOnce(json({users:rows.slice(100,102)}));
  await expect(createAccountService(fetcher).listUsers()).rejects.toThrow('ไม่สามารถโหลดรายชื่อผู้ใช้ครบได้');
});

it('does not fetch later pages after cancellation',async()=>{
  const controller=new AbortController();
  const fetcher=vi.fn(async (_path: RequestInfo|URL, options?: RequestInit)=>{
    expect(options?.signal).toBe(controller.signal);
    controller.abort();
    return json({users:[{...user,last_login:null}],next_cursor:'1'});
  });
  await expect(createAccountService(fetcher).listUsers(controller.signal)).rejects.toMatchObject({name:'AbortError'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('cancels the list wait during shared authentication recovery without replaying the list',async()=>{
  const controller=new AbortController();
  let finishRefresh!: (response:Response)=>void;
  let enteredRefresh!: ()=>void;
  const entered=new Promise<void>(resolve=>{enteredRefresh=resolve;});
  const fetcher=vi.fn(async (path: RequestInfo|URL)=>{
    const endpoint=String(path);
    if(endpoint.includes('/admin/users'))return json({},401);
    if(endpoint.endsWith('/csrf'))return json({csrfToken:'synthetic'});
    enteredRefresh();
    return new Promise<Response>(resolve=>{finishRefresh=resolve;});
  });
  const service=createAccountService(fetcher);
  const list=service.listUsers(controller.signal);
  await entered;
  controller.abort();
  await expect(list).rejects.toMatchObject({name:'AbortError'});
  finishRefresh(json({user}));
  await Promise.resolve();
  expect(fetcher.mock.calls.filter(([path])=>String(path).includes('/admin/users'))).toHaveLength(1);
});


it('returns a safe conflict message for a duplicate employee ID', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({user})).mockResolvedValueOnce(json({csrfToken:'csrf'})).mockResolvedValueOnce(json({error:{code:'EMPLOYEE_ID_DUPLICATE',message:'internal detail'}},409));
  const service = createAccountService(fetcher);
  await expect(service.createUser({employee_id:'00000',full_name:'Admin Test',role:'admin',is_active:true})).rejects.toMatchObject({status:409,code:'EMPLOYEE_ID_DUPLICATE',message:'รหัสพนักงานนี้มีอยู่แล้ว'});
});
it('shows a clear Thai message when manual user creation rejects a six-digit employee ID', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({user}))
    .mockResolvedValueOnce(json({csrfToken:'csrf'}))
    .mockResolvedValueOnce(json({error:{code:'EMPLOYEE_ID_INVALID',message:'Employee ID must contain 1 to 5 digits'}},400));
  await expect(createAccountService(fetcher).createUser({
    employee_id:'000000',full_name:'Invalid Example',role:'viewer',is_active:true,
  })).rejects.toMatchObject({
    status:400,code:'EMPLOYEE_ID_INVALID',message:'รหัสพนักงานต้องเป็นตัวเลข 0–9 จำนวน 1–5 หลัก เช่น 00000 (ห้ามเกิน 5 หลัก)',
  });
});

it('does not refresh forbidden requests', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({error:{code:'FORBIDDEN'}},403));
  await expect(createAccountService(fetcher).listUsers()).rejects.toMatchObject({status:403});
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('shares a session recovery across simultaneous checks', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({},401)).mockResolvedValueOnce(json({csrfToken:'before'})).mockResolvedValueOnce(json({user})).mockResolvedValueOnce(json({csrfToken:'after'})).mockResolvedValueOnce(json({user}));
  const service = createAccountService(fetcher);
  const sessions = await Promise.all([service.currentSession(), service.currentSession()]);
  expect(sessions.map(session => session?.employee_id)).toEqual(['00000','00000']);
  expect(fetcher).toHaveBeenCalledTimes(5);
});
it('serializes concurrent stale refreshes across tabs and rechecks the shared cookie under the lock', async () => {
  let predecessor = Promise.resolve();
  const coordinate: RefreshCoordinator = async work => {
    const previous = predecessor;
    let release!: () => void;
    predecessor = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await work(); } finally { release(); }
  };
  let accessExpired = true;
  let refreshCount = 0;
  const fetcher = vi.fn(async (path: RequestInfo | URL) => {
    const url = String(path);
    if (url === '/api/v1/auth/me') return accessExpired ? json({}, 401) : json({user});
    if (url === '/api/v1/auth/csrf') return json({csrfToken:'test'});
    if (url === '/api/v1/auth/refresh') {
      refreshCount++;
      if (!accessExpired) return json({error:{code:'UNAUTHENTICATED'}},401);
      accessExpired = false; // The same cookie jar is shared by both browser tabs.
      return json({user});
    }
    throw new Error('Unexpected fetch path: '+url);
  }) as unknown as typeof fetch;
  const first = createAccountService(fetcher, coordinate);
  const second = createAccountService(fetcher, coordinate);
  const [left,right] = await Promise.all([first.currentSession(), second.currentSession()]);
  expect(left?.employee_id).toBe('00000');
  expect(right?.employee_id).toBe('00000');
  expect(refreshCount).toBe(1);
});

it('does not rotate a token when a cross-tab session recheck fails with server error', async () => {
  const coordinate: RefreshCoordinator = async work => work();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({},401))
    .mockResolvedValueOnce(json({},503));
  await expect(createAccountService(fetcher,coordinate).currentSession()).rejects.toMatchObject({status:503});
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/v1/auth/me','/api/v1/auth/me']);
});

it('returns signed out after the absolute session is rejected without retrying indefinitely', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(json({},401)).mockResolvedValueOnce(json({csrfToken:'before'})).mockResolvedValueOnce(json({error:{code:'UNAUTHENTICATED'}},401));
  expect(await createAccountService(fetcher).currentSession()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('shows the actual server retry window for HTTP 429 without another login attempt', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({csrfToken:'csrf'}))
    .mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'RATE_LIMITED'}}),{
      status:429,headers:{'Content-Type':'application/json','Retry-After':'95'},
    }));
  const service = createAccountService(fetcher);
  await expect(service.login('00001','wrong')).rejects.toMatchObject({
    status:429,code:'RATE_LIMITED',retryAfterSeconds:95,
    message:'คำขอเข้าสู่ระบบมากเกินไป กรุณารอประมาณ 2 นาที',
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('parses safe Retry-After seconds and HTTP-date without assuming missing values', async () => {
  const {parseRetryAfter} = await import('../../src/lib/account-service');
  expect(parseRetryAfter('120')).toBe(120);
  expect(parseRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT',Date.parse('2015-10-21T07:27:00Z'))).toBe(60);
  expect(parseRetryAfter(null)).toBeNull();
  expect(parseRetryAfter('garbage')).toBeNull();
  expect(parseRetryAfter('-5')).toBeNull();
});
it('shows an account-scoped five-minute cooldown from backend Retry-After', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(json({csrfToken:'csrf'}))
    .mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'LOGIN_COOLDOWN'}}), {
      status:429, headers:{'Content-Type':'application/json','Retry-After':'300'},
    }));
  await expect(createAccountService(fetcher).login('00001','wrong')).rejects.toMatchObject({
    status:429, code:'LOGIN_COOLDOWN', retryAfterSeconds:300,
    message:'กรอกรหัสผ่านผิดเกิน 50 ครั้ง บัญชีนี้พักการเข้าสู่ระบบชั่วคราว 5 นาที',
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
