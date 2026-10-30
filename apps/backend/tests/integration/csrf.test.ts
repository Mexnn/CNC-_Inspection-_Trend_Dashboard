import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { csrfProtection } from '../../src/modules/auth/csrf.js';

it('requires the allowed origin and a CSRF token bound to the nonce and session', async () => {
  const app = express();
  app.use(csrfProtection({ origin: 'http://localhost:5173', secret: 'x'.repeat(64), secure: false }, () => 'anonymous'));
  app.post('/mutation', (_req, res) => { res.sendStatus(204); });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const initial = await fetch(`${base}/api/v1/auth/csrf`);
    const body = await initial.json() as { csrfToken: string };
    const cookie = initial.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const repeated = await fetch(`${base}/api/v1/auth/csrf`, { headers: { cookie } });
    assert.ok((await repeated.json() as { csrfToken: string }).csrfToken === body.csrfToken);
    const headers = { origin: 'http://localhost:5173', cookie, 'x-csrf-token': body.csrfToken };
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers })).status, 204);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { ...headers, origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { ...headers, 'x-csrf-token': 'invalid' } })).status, 403);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { cookie, 'x-csrf-token': body.csrfToken } })).status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

it('accepts only the current machine LAN IPv4 with matching web Host in development', async (t) => {
  const { networkInterfaces } = await import('node:os');
  const { isIP } = await import('node:net');
  const lan = Object.values(networkInterfaces()).flat().find(address => {
    if (address?.family !== 'IPv4' || address.internal || isIP(address.address) !== 4) return false;
    const [a, b] = address.address.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  })?.address;
  if (!lan) { t.skip('No active private LAN interface on this test machine'); return; }
  const app = express();
  const config = { origin: 'http://127.0.0.1:5173', secret: 'x'.repeat(64), secure: false, allowLanOrigins: true };
  app.use(csrfProtection(config, () => 'anonymous'));
  app.post('/mutation', (_req,res)=>res.sendStatus(204));
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const start=await fetch(base+'/api/v1/auth/csrf');
    const cookie=start.headers.get('set-cookie')?.split(';')[0];
    const token=(await start.json() as {csrfToken:string}).csrfToken;
    assert.ok(cookie);
    const good={cookie,'x-csrf-token':token,origin:`http://${lan}:5173`,host:`${lan}:5173`};
    const call=(headers:Record<string,string>)=>new Promise<{status:number}>((resolve,reject)=>{
      const request=httpRequest(base+'/mutation',{method:'POST',headers},response=>{
        response.resume();response.on('end',()=>resolve({status:response.statusCode??0}));
      });
      request.on('error',reject);request.end();
    });
    assert.equal((await call(good)).status,204,'Current LAN interface should pass');
    assert.equal((await call({...good,host:'192.168.254.254:5173'})).status,403,'Unmatched Host must fail');
    assert.equal((await call({...good,origin:'http://192.168.254.254:5173',host:'192.168.254.254:5173'})).status,403,'Unassigned IP must fail');
    assert.equal((await call({...good,origin:`http://${lan}:9999`,host:`${lan}:9999`})).status,403,'Wrong web port must fail');
    assert.equal((await call({...good,origin:'http://malicious.example:5173',host:'malicious.example:5173'})).status,403,'Hostname rebinding must fail');
    assert.equal((await call({...good,'x-csrf-token':'bad'})).status,403,'CSRF token still required');
  } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

it('does not allow dynamic LAN origins when the mode is disabled',async (t)=>{
  const {networkInterfaces}=await import('node:os');
  const lan=Object.values(networkInterfaces()).flat().find(address=>address?.family==='IPv4' && !address.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(address.address))?.address;
  if(!lan){t.skip('No private LAN interface');return;}
  const app=express();
  app.use(csrfProtection({origin:'http://127.0.0.1:5173',secret:'x'.repeat(64),secure:false,allowLanOrigins:false},()=> 'anonymous'));
  app.post('/mutation',(_req,res)=>res.sendStatus(204));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const first=await fetch(base+'/api/v1/auth/csrf');
    const cookie=first.headers.get('set-cookie')?.split(';')[0]??'';
    const token=(await first.json() as {csrfToken:string}).csrfToken;
    assert.equal((await fetch(base+'/mutation',{method:'POST',headers:{cookie,'x-csrf-token':token,origin:`http://${lan}:5173`,host:`${lan}:5173`}})).status,403);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
