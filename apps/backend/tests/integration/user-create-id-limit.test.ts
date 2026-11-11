import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { usersRouter, type UserStore } from '../../src/modules/users/router.js';

it('rejects new manual user IDs beyond five digits at API boundary, preserves 00000', async () => {
 const config={accessSecret:'a'.repeat(64),issuer:'issuer',audience:'audience'};
 const created:string[]=[];
 const store:UserStore={
  lookup:async()=>({userId:'1',employeeId:'00000',fullName:'Test Admin',role:'admin',isActive:true}),
  list:async()=>[],
  get:async()=>null,
  create:async(_actor,data)=>{
   created.push(data.employee_id);
   return {user_id:'2',employee_id:data.employee_id,full_name:data.full_name,role:data.role,is_active:true,last_login:null};
  },
  update:async()=>null,
 };
 const app=express();
 app.use(express.json());
 app.use(usersRouter(config,store));
 const server=app.listen(0,'127.0.0.1');
 await once(server,'listening');
 const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/users`;
 const cookie=`access_token=${createAccessToken('1','sid',config)}`;
 const post=(employee_id:string)=>fetch(url,{
  method:'POST',
  headers:{cookie,'Content-Type':'application/json'},
  body:JSON.stringify({employee_id,full_name:'Sample User',role:'viewer'}),
 });
 try {
  for (const employeeId of ['000000','123456','000001','ABC01']) {
   const result=await post(employeeId);
   assert.equal(result.status,400);
   const body=await result.json() as {error:{code:string;message_th:string}};
   assert.equal(body.error.code,'EMPLOYEE_ID_INVALID');
   assert.match(body.error.message_th,/1–5 หลัก/);
  }
  assert.deepEqual(created,[],'invalid values must never reach store.create');
  const valid=await post('00000');
  assert.equal(valid.status,201);
  const response=await valid.json() as {user:{employee_id:string}};
  assert.equal(response.user.employee_id,'00000');
  assert.deepEqual(created,['00000']);
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});
