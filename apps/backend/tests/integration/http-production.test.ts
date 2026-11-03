import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { validateConfig } from '../../src/config/config.js';
import { authRouter, type AuthStore } from '../../src/modules/auth/router.js';

it('HTTP Production opt-in keeps same-origin CSRF, scoped non-Secure HttpOnly cookies and successful login', async () => {
 const runtime = validateConfig({
   NODE_ENV:'production',PUBLIC_APP_ORIGIN:'http://inspection.factory.example',
   COOKIE_SECURE:'false',ALLOW_HTTP_PRODUCTION:'true',
   DATABASE_URL:'postgresql://runtime@127.0.0.1/inspection',DB_EXPECTED_OWNER:'approved_owner',
   JWT_ACCESS_SECRET:'a'.repeat(64),CSRF_SIGNING_SECRET:'b'.repeat(64),
   JWT_ISSUER:'factory',JWT_AUDIENCE:'browser',SHARED_LOGIN_PASSWORD_FILE:'C:/protected/password'
 });
 assert.equal(runtime.httpProductionApproved,true);
 const user={userId:'2',employeeId:'00001',fullName:'Operator',role:'viewer' as const,isActive:true};
 const store:AuthStore={
  login:async(_,password)=> password==='right-password' ? {user,sessionId:'session',refreshToken:'refresh',expiresAt:new Date(Date.now()+900_000)} : null,
  refresh:async()=>null,logout:async()=>{},lookup:async()=>user
 };
 const app=express();app.use(express.json());
 app.use(authRouter({origin:runtime.origin,secure:runtime.secure,csrfSecret:runtime.csrfSecret,accessSecret:runtime.accessSecret,issuer:runtime.issuer,audience:runtime.audience,allowLanOrigins:runtime.allowLanOrigins},store));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try{
  const csrf=await fetch(base+'/api/v1/auth/csrf');
  assert.equal(csrf.status,200);
  const nonceCookie=csrf.headers.getSetCookie().find(x=>x.startsWith('csrf_nonce='));
  assert.ok(nonceCookie);
  assert.match(nonceCookie,/HttpOnly/);
  assert.doesNotMatch(nonceCookie,/; Secure(?:;|$)/i);
  const nonce=nonceCookie.split(';')[0];
  const token=(await csrf.json() as {csrfToken:string}).csrfToken;
  const send=(origin:string,csrfToken:string|undefined,password:string)=>fetch(base+'/api/v1/auth/login',{
   method:'POST',headers:{origin,'content-type':'application/json',cookie:nonce,...(csrfToken?{'x-csrf-token':csrfToken}:{})},
   body:JSON.stringify({employee_id:'00001',password})
  });
  assert.equal((await send('http://evil.invalid',token,'right-password')).status,403);
  assert.equal((await send(runtime.origin,undefined,'right-password')).status,403);
  assert.equal((await send(runtime.origin,token,'wrong-password')).status,401);
  const response=await send(runtime.origin,token,'right-password');
  assert.equal(response.status,200);
  const cookies=response.headers.getSetCookie();
  for(const name of ['access_token','refresh_token']){
   const cookie=cookies.find(x=>x.startsWith(name+'='));
   assert.ok(cookie);
   assert.match(cookie,/HttpOnly/);
   assert.match(cookie,/SameSite=Lax/);
   assert.doesNotMatch(cookie,/; Secure(?:;|$)/i);
  }
  assert.equal((await response.json() as {user:{employee_id:string}}).user.employee_id,'00001');
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
