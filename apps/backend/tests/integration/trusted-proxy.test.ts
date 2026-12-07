import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { createApp } from '../../src/app.js';
import { validateConfig } from '../../src/config/config.js';
import { authRouter, type AuthStore } from '../../src/modules/auth/router.js';

const baseConfig={
 NODE_ENV:'production',PUBLIC_APP_ORIGIN:'auto',COOKIE_SECURE:'auto',ALLOW_HTTP_PRODUCTION:'true',
 DATABASE_URL:'postgresql://runtime@127.0.0.1/test',DB_EXPECTED_OWNER:'approved_owner',
 JWT_ACCESS_SECRET:'a'.repeat(64),CSRF_SIGNING_SECRET:'b'.repeat(64),
 JWT_ISSUER:'factory',JWT_AUDIENCE:'browser',SHARED_LOGIN_PASSWORD_FILE:'C:/synthetic/password',
};
const user={userId:'2',employeeId:'00001',fullName:'Operator',role:'viewer' as const,isActive:true};
const store:AuthStore={
 login:async(_,password)=>password==='correct' ? {user,sessionId:'sid',refreshToken:'refresh',expiresAt:new Date(Date.now()+600_000)}:null,
 refresh:async()=>null,logout:async()=>{},lookup:async()=>user,
};
const browserHeaders=(host:string, protocol:string)=>({
 host,'x-forwarded-host':host,'x-forwarded-proto':protocol,
});
it('automatically serves HTTP and HTTPS cookie policies for different factory hosts from one Backend',async()=>{
 const config=validateConfig(baseConfig);
 const app=createApp([authRouter(config,store)],{
  autoPublicOrigin:config.autoPublicOrigin,
  trustedProxyIps:config.trustedProxyIps,
  allowHttpProduction:config.allowHttpProduction,
 });
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try{
  for(const [host,protocol,secure] of [
   ['10.20.30.40:5173','http',false],['qc.factory.example','https',true],
   ['cnc-alt.factory.local','http',false],
  ] as const){
   const proxy=browserHeaders(host,protocol);
   const origin=protocol+'://'+host;
   const csrf=await fetch(base+'/api/v1/auth/csrf',{headers:proxy});
   assert.equal(csrf.status,200,JSON.stringify({host,protocol,body:await csrf.clone().json()}));
   assert.equal(csrf.headers.get('strict-transport-security'),null,'HTTP-capable deployment must not set HSTS');
   const page=await fetch(base+'/',{headers:proxy});
   const csp=page.headers.get('content-security-policy')??'';
   assert.match(csp,/script-src 'self'/);
   assert.equal(csp.includes('upgrade-insecure-requests'),secure,'HTTP LAN assets must retain the approved HTTP origin');
   const cookie=csrf.headers.getSetCookie().find(x=>x.startsWith('csrf_nonce='));
   assert.ok(cookie);assert.match(cookie,/HttpOnly/);
   assert.equal(/; Secure(?:;|$)/i.test(cookie),secure);
   const token=(await csrf.json() as {csrfToken:string}).csrfToken;
   const headers={...proxy,origin,cookie:cookie.split(';')[0],
    'content-type':'application/json','x-csrf-token':token};
   const data=JSON.stringify({employee_id:'00001',password:'correct'});
   const forged=await fetch(base+'/api/v1/auth/login',{
    method:'POST',headers:{...headers,origin:'http://attacker.invalid'},body:data});
   assert.equal(forged.status,403,'Cross-origin must fail');
   const noCsrf=await fetch(base+'/api/v1/auth/login',{
    method:'POST',headers:{...headers,'x-csrf-token':''},body:data});
   assert.equal(noCsrf.status,403,'Missing CSRF must fail');
   const bad=await fetch(base+'/api/v1/auth/login',{
    method:'POST',headers,body:JSON.stringify({employee_id:'00001',password:'wrong'})});
   assert.equal(bad.status,401);
   const good=await fetch(base+'/api/v1/auth/login',{method:'POST',headers,body:data});
   assert.equal(good.status,200);
   for(const name of ['access_token','refresh_token']){
    const issued=good.headers.getSetCookie().find(x=>x.startsWith(name+'='));
    assert.ok(issued);assert.match(issued,/HttpOnly/);
    assert.match(issued,/SameSite=Lax/);
    assert.equal(/; Secure(?:;|$)/i.test(issued),secure);
   }
  }
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
it('rejects missing, malformed and ambiguous proxy headers instead of trusting the client',async()=>{
 const config=validateConfig(baseConfig);
 const app=createApp([authRouter(config,store)],{autoPublicOrigin:true,trustedProxyIps:['127.0.0.1'],allowHttpProduction:true});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/auth/csrf';
 try{
  for(const headers of [
   {host:'factory.local'},
   {host:'factory.local','x-forwarded-host':'factory.local','x-forwarded-proto':'javascript'},
   {host:'factory.local','x-forwarded-host':'evil.local/path','x-forwarded-proto':'http'},
   {host:'factory.local','x-forwarded-host':'factory.local,evil.local','x-forwarded-proto':'https'},
   {host:'factory.local','x-forwarded-host':'factory.local','x-forwarded-proto':'https,http'},
   {host:'factory.local','x-forwarded-host':'user@factory.local','x-forwarded-proto':'https'},
  ]){
   const safeHeaders=new Headers();
   for(const [key,value] of Object.entries(headers)) if(typeof value==='string') safeHeaders.set(key,value);
   const response=await fetch(base,{headers:safeHeaders});
   assert.equal(response.status,403,'Invalid forwarded browser context must be rejected');
   assert.equal(response.headers.get('set-cookie'),null);
   assert.match(response.headers.get('content-security-policy')??'',/upgrade-insecure-requests/);
  }
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
it('rejects auto-mode requests from untrusted peers and disallows HTTP in HTTPS-only auto mode',async()=>{
 for(const settings of [
  {trustedProxyIps:['192.0.2.2'],allowHttpProduction:true,protocol:'https'},
  {trustedProxyIps:['127.0.0.1'],allowHttpProduction:false,protocol:'http'},
 ]){
  const config=validateConfig({...baseConfig,ALLOW_HTTP_PRODUCTION:String(settings.allowHttpProduction)});
  const app=createApp([authRouter({...config,trustedProxyIps:settings.trustedProxyIps},store)],{
   autoPublicOrigin:true,trustedProxyIps:settings.trustedProxyIps,allowHttpProduction:settings.allowHttpProduction,
  });
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{
   const result=await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/auth/csrf',{
    headers:browserHeaders('cnc.factory.local',settings.protocol),
   });
   assert.equal(result.status,403);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
 }
});

it('accepts localhost, numeric loopback and internal LAN browser origins automatically in Development without changing the static Production fallback', async () => {
 const config=validateConfig({...baseConfig,NODE_ENV:'development',ALLOW_HTTP_PRODUCTION:'false'});
 assert.equal(config.autoPublicOrigin,true);
 assert.equal(config.allowProxyHttp,true,'Development can use HTTP without opting Production into HTTP');
 assert.equal(config.secure,false);
 const app=createApp([authRouter(config,store)],{autoPublicOrigin:config.autoPublicOrigin,trustedProxyIps:config.trustedProxyIps});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try {
  for(const host of ['localhost:5173','127.0.0.1:5173','192.168.10.20:5173']){
   const headers=browserHeaders(host,'http');
   const csrf=await fetch(base+'/api/v1/auth/csrf',{headers});
   assert.equal(csrf.status,200);
   const cookie=csrf.headers.getSetCookie().find(x=>x.startsWith('csrf_nonce='));
   assert.ok(cookie);
   assert.doesNotMatch(cookie,/; Secure(?:;|$)/i);
   const {csrfToken}=(await csrf.json()) as {csrfToken:string};
   const browser={...headers,origin:'http://'+host,'x-csrf-token':csrfToken,cookie:cookie.split(';')[0],'content-type':'application/json'};
   const invalid=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:browser,body:'{}'});
   assert.equal(invalid.status,400,'Valid same-origin request should reach payload validation');
   const spoofed=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{...browser,origin:'http://outsider.invalid'},body:'{}'});
   assert.equal(spoofed.status,403,'Cross-origin request must still be rejected');
   const missingToken=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{...browser,'x-csrf-token':''},body:'{}'});
   assert.equal(missingToken.status,403);
  }
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
