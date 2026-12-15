import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { authRouter, type AuthStore } from '../../src/modules/auth/router.js';

it('rejects a login without CSRF and returns a generic error for bad credentials', async () => {
  const burstSignals: unknown[] = [];
  const store: AuthStore = {
    login: async () => null,
    refresh: async () => null,
    logout: async () => {},
    lookup: async () => null,
  };
  const app = express();
  app.use(express.json());
  app.locals.systemIncidentWriter = async (incident: unknown) => { burstSignals.push(incident); return true; };
  app.use(authRouter({ origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false, accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' }, store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const headers = { 'content-type': 'application/json', origin: 'http://localhost:5173' };
    const body = JSON.stringify({ employee_id: '00001', password: 'wrong' });
    assert.equal((await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers, body })).status, 403);
    const csrf = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await csrf.json() as { csrfToken: string }).csrfToken;
    const cookie = csrf.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const result = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { ...headers, cookie, 'x-csrf-token': token }, body });
    assert.equal(result.status, 401);
    assert.deepEqual(await result.json(), { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' } });
    for (let attempt = 0; attempt < 25; attempt++) {
      assert.equal((await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { ...headers, cookie, 'x-csrf-token': token }, body })).status, 401);
    }
    assert.equal(burstSignals.length, 1, 'A burst must be signalled once, without account lockout');
    assert.deepEqual(burstSignals[0], {source:'backend',severity:'warning',errorCode:'LOGIN_FAILURE_BURST',component:'auth_login',pagePath:'/api/v1/auth/login',httpStatus:401});
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

it('sets scoped HTTP-only cookies and rotates the CSRF nonce after login', async () => {
  const user = { userId: '2', employeeId: '00001', fullName: 'Viewer', role: 'viewer' as const, isActive: true };
  const store: AuthStore = {
    login: async () => ({ user, sessionId: 'session-id', refreshToken: 'test-refresh', expiresAt: new Date(Date.now() + 28_800_000) }),
    refresh: async () => null,
    logout: async () => {},
    lookup: async () => user,
  };
  const app = express();
  app.use(express.json());
  app.use(authRouter({ origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false, accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' }, store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const csrf = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await csrf.json() as { csrfToken: string }).csrfToken;
    const cookie = csrf.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const result = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { origin: 'http://localhost:5173', cookie, 'content-type': 'application/json', 'x-csrf-token': token }, body: JSON.stringify({ employee_id: '00001', password: 'test-password' }) });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const payload = await result.json() as { user: { user_id: string; employee_id: string; full_name: string; role: string; is_active: boolean }; access_expires_at: string; session_expires_at: string; server_time: string };
    assert.deepEqual(payload.user, { user_id: '2', employee_id: '00001', full_name: 'Viewer', role: 'viewer', is_active: true });
    const accessTtl=Date.parse(payload.access_expires_at)-Date.parse(payload.server_time);
    const sessionTtl=Date.parse(payload.session_expires_at)-Date.parse(payload.server_time);
    assert.ok(accessTtl>12*60_000 && accessTtl<=900_000, 'JWT expiry metadata is measured against the server, not the browser clock');
    assert.ok(sessionTtl>7*3600_000 && sessionTtl<=8*3600_000, 'absolute session expiry remains eight hours');
    assert.ok(payload.access_expires_at && payload.session_expires_at && payload.server_time);
    const cookies = result.headers.getSetCookie();
    assert.ok(cookies.some((item) => item.startsWith('access_token=') && item.includes('HttpOnly') && item.includes('Path=/api/v1;')));
    assert.ok(cookies.some((item) => item.startsWith('refresh_token=') && item.includes('HttpOnly') && item.includes('Path=/api/v1/auth;')));
    assert.ok(cookies.some((item) => item.startsWith('csrf_nonce=;') && item.includes('Expires=Thu, 01 Jan 1970')));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

it('passes the current access session to logout even without a refresh cookie', async () => {
  let revoked = false;
  const store: AuthStore = {
    login: async () => null,
    refresh: async () => null,
    logout: async (_refresh, claims) => { revoked = claims?.userId === '2' && claims.sessionId === 'session-id'; },
    lookup: async () => null,
  };
  const config = { origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false, accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' };
  const app = express();
  app.use(authRouter(config, store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const { createAccessToken } = await import('../../src/modules/auth/security.js');
    const access = `access_token=${createAccessToken('2', 'session-id', config)}`;
    const initial = await fetch(`${base}/api/v1/auth/csrf`, { headers: { cookie: access } });
    const token = (await initial.json() as { csrfToken: string }).csrfToken;
    const nonce = initial.headers.get('set-cookie')?.split(';')[0];
    assert.ok(nonce);
    assert.equal((await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { origin: config.origin, cookie: `${access}; ${nonce}`, 'x-csrf-token': token } })).status, 204);
    assert.equal(revoked, true);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

it('allows successful Login, then pauses only the targeted employee after 51 bad passwords', async () => {
  const user = { userId: '2', employeeId: '00001', fullName: 'Viewer', role: 'viewer' as const, isActive: true };
  let passwordCorrect = true;
  const store: AuthStore = {
    login: async () => passwordCorrect
      ? { user, sessionId: 'session-qa', refreshToken: 'refresh-qa', expiresAt: new Date(Date.now() + 900_000) }
      : null,
    refresh: async () => null,
    logout: async () => {},
    lookup: async () => user,
  };
  const app = express();
  app.use(express.json());
  app.use(authRouter({ origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64),
    secure: false, accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' }, store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const csrf = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await csrf.json() as {csrfToken: string}).csrfToken;
    const cookie = csrf.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const headers = { origin: 'http://localhost:5173', cookie,
      'content-type': 'application/json', 'x-csrf-token': token };
    const body = JSON.stringify({employee_id:'00001',password:'password'});
    for (let i = 0; i < 7; i++) {
      const response = await fetch(`${base}/api/v1/auth/login`, {method:'POST',headers,body});
      assert.equal(response.status,200,'Successful logins should not exhaust the failure limit');
    }
    passwordCorrect = false;
    for (let i = 0; i < 50; i++) {
      const response = await fetch(`${base}/api/v1/auth/login`, {method:'POST',headers,body});
      assert.equal(response.status,401,'The first 50 failed passwords should be 401');
      assert.equal(response.headers.get('retry-after'),null);
    }
    const fiftyFirst = await fetch(`${base}/api/v1/auth/login`, {method:'POST',headers,body});
    assert.equal(fiftyFirst.status,429);
    assert.equal(fiftyFirst.headers.get('retry-after'),'300');
    assert.deepEqual(await fiftyFirst.json(),{error:{code:'LOGIN_COOLDOWN',message:'Try again later'}});
    passwordCorrect = true;
    const stillBlocked = await fetch(`${base}/api/v1/auth/login`, {method:'POST',headers,body});
    assert.equal(stillBlocked.status,429,'A correct password must not bypass the five-minute pause');
    const missingCsrf = await fetch(`${base}/api/v1/auth/login`, {method:'POST',headers:{...headers,'x-csrf-token':''},body});
    assert.equal(missingCsrf.status,403,'CSRF must still be enforced for a paused account');
    const anotherEmployee = await fetch(`${base}/api/v1/auth/login`, {
      method:'POST',headers,body:JSON.stringify({employee_id:'00002',password:'password'})
    });
    assert.equal(anotherEmployee.status,200,'A different employee on the same IP must be unaffected');
  } finally {
    await new Promise<void>((resolve,reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

it('limits repeated failed refresh requests independently of Login cooldown and CSRF',async()=>{
 const store:AuthStore={login:async()=>null,refresh:async()=>null,logout:async()=>{},lookup:async()=>null};
 const app=express();app.use(express.json());
 const config={origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false,accessSecret:'a'.repeat(64),issuer:'issuer',audience:'audience'};
 app.use(authRouter(config,store));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try{
  const pre=await fetch(base+'/api/v1/auth/refresh',{method:'POST',headers:{origin:config.origin}});
  assert.equal(pre.status,403);
  const nonce=await fetch(base+'/api/v1/auth/csrf');
  const token=(await nonce.json() as {csrfToken:string}).csrfToken;
  const cookie=nonce.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const headers={origin:config.origin,cookie,'x-csrf-token':token};
  for(let n=0;n<50;n++){
   assert.equal((await fetch(base+'/api/v1/auth/refresh',{method:'POST',headers})).status,401);
  }
  const limited=await fetch(base+'/api/v1/auth/refresh',{method:'POST',headers});
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get('retry-after'))>0);
  const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({employee_id:'00001',password:'incorrect'})});
  assert.equal(login.status,401,'The refresh limiter must not cause Login lockout');
 } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

it('exposes only non-secret time metadata on authenticated refresh and me without extending absolute expiry',async()=>{
  const user={userId:'2',employeeId:'00001',fullName:'Viewer',role:'viewer' as const,isActive:true};
  const fixedExpiry=new Date(Date.now()+8*3600_000);
  const store:AuthStore={
    login:async()=>({user,sessionId:'session-qa',refreshToken:'qa-refresh',expiresAt:fixedExpiry}),
    refresh:async()=>({user,sessionId:'session-qa',refreshToken:'qa-rotated-refresh',expiresAt:fixedExpiry}),
    logout:async()=>{},
    lookup:async()=>({...user,sessionExpiresAt:fixedExpiry}),
  };
  const config={origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false,accessSecret:'a'.repeat(64),issuer:'issuer',audience:'audience'};
  const app=express();app.use(express.json());app.use(authRouter(config,store));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  try{
    const csrf=await fetch(base+'/api/v1/auth/csrf',{headers:{cookie:'refresh_token=session-qa.qa-refresh'}});
    const token=(await csrf.json() as {csrfToken:string}).csrfToken;
    const nonce=csrf.headers.get('set-cookie')?.split(';')[0];
    assert.ok(nonce);
    const refreshed=await fetch(base+'/api/v1/auth/refresh',{method:'POST',headers:{origin:config.origin,cookie:'refresh_token=session-qa.qa-refresh; '+nonce,'x-csrf-token':token}});
    assert.equal(refreshed.status,200);
    const body=await refreshed.json() as Record<string,unknown>;
    assert.deepEqual(body.user,{user_id:'2',employee_id:'00001',full_name:'Viewer',role:'viewer',is_active:true});
    assert.equal(body.session_expires_at,fixedExpiry.toISOString());
    assert.ok(typeof body.server_time==='string'&&typeof body.access_expires_at==='string');
    assert.equal(Object.prototype.hasOwnProperty.call(body,'refresh_token'),false);
    assert.equal(Object.prototype.hasOwnProperty.call(body,'access_token'),false);
    const accessCookie=refreshed.headers.getSetCookie().find(c=>c.startsWith('access_token='))?.split(';')[0];
    assert.ok(accessCookie);
    const me=await fetch(base+'/api/v1/auth/me',{headers:{cookie:accessCookie}});
    assert.equal(me.status,200);
    const meBody=await me.json() as Record<string,unknown>;
    assert.equal(meBody.session_expires_at,fixedExpiry.toISOString());
    assert.ok(Date.parse(String(meBody.access_expires_at))<=Date.parse(String(meBody.session_expires_at)));
    assert.equal(meBody.server_time===undefined,false);
    assert.equal(me.headers.get('cache-control'),'no-store');
  }finally{
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  }
});
it('rejects shutdown admission as busy without authentication or cookies', async () => {
  const burstSignals: unknown[] = [];
  const store: AuthStore = {
    login: async () => assert.fail(),
    refresh: async () => null,
    logout: async () => {},
    lookup: async () => null,
  };
  const app = express();
  app.use(express.json());
  app.locals.systemIncidentWriter = async (incident: unknown) => { burstSignals.push(incident); return true; };
  app.use(authRouter({ origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false, accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' }, store, AbortSignal.abort()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const headers = { 'content-type': 'application/json', origin: 'http://localhost:5173' };
    const body = JSON.stringify({ employee_id: '00001', password: 'wrong' });
    assert.equal((await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers, body })).status, 403);
    const csrf = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await csrf.json() as { csrfToken: string }).csrfToken;
    const cookie = csrf.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const result = await fetch(`${base}/api/v1/auth/login`, { method:'POST', headers:{...headers,cookie,'x-csrf-token':token}, body });
    assert.equal(result.status,429);
    assert.equal(result.headers.get('retry-after'),'2');
    assert.equal(result.headers.get('set-cookie'),null);
    assert.equal(((await result.json()) as {error:{code:string}}).error.code,'LOGIN_BUSY');
    assert.equal(burstSignals.length,0);
  } finally {server.close();}
});
