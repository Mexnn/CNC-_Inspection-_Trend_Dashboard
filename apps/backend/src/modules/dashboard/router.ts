import { Busy, clientSignal, readContext } from '../admission.js';
import { createReadAdmission } from './read-admission.js';
import type { AuthenticatedUser } from '../auth/authorization.js';
import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import type { SafeIncident } from '../system-errors/logger.js';
import { registry } from './point-registry.js';
import { createDashboardService } from './service.js';
import { createLiveRepository } from './live-repository.js';
import { createDistributionRepository } from './distribution-repository.js';
import { createDashboardFreshness } from './freshness.js';
import type { ReadDatabase } from './contracts.js';

const section=z.enum(['center','arm','boom']);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
 const parsed=new Date(value+'T00:00:00Z');
 return !value.startsWith('0000')&&Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
});
const month=z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
const station=z.strictObject({section});
const period=station.extend({from:date,to:date}).refine(({from,to})=>{
 const days=(Date.parse(to)-Date.parse(from))/86400000;
 return days>=0&&days<366;
});
const model=z.string().trim().min(1).max(300);
const part=z.string().trim().min(1).max(300);
const pointFilter={model,choice_encoding:z.literal('one-ok-v2').optional(),point_id:z.string().min(1).max(80)};

function dashboardUnavailable(response:Response,path:string){
 const requestId=response.locals.requestId as string;
 const writer:unknown=response.app.locals.systemIncidentWriter;
 if(typeof writer==='function'){
  const incident:SafeIncident={source:'database',severity:'error',errorCode:'DASHBOARD_DATA_UNAVAILABLE',requestId,pagePath:path,httpStatus:503};
  response.locals.systemIncidentRecorded=true;
  void (writer as (value:SafeIncident)=>Promise<void>)(incident).catch(()=>{
   process.stderr.write(JSON.stringify({event:'DASHBOARD_DATA_UNAVAILABLE',request_id:requestId})+'\n');
  });
 }
 response.status(503).json({error:{code:'DASHBOARD_DATA_UNAVAILABLE',message_th:'ไม่สามารถอ่านข้อมูล Dashboard ได้ในขณะนี้'},request_id:requestId});
}

export function dashboardRouter(config:AccessConfig,lookup:SessionLookup,db:ReadDatabase,
 verify:()=>Promise<void>=async()=>{},freshness=createDashboardFreshness(),shutdown=new AbortController().signal){
 const read=createReadAdmission();
 const metadata=new Set(['sections','points','boom-availability','distribution-groups']);
 const router=Router(), prefix='/api/v1/dashboard';
 const service=createDashboardService(db);
 const live=createLiveRepository(db);
 const distribution=createDistributionRepository(db);
 router.use(prefix,(request,response,next)=>{
  response.locals.requestId=response.locals.requestId??randomUUID();
  response.set('Cache-Control','no-store');
  next();
 },requireSession(config,lookup));

 function get<T>(name:string,schema:z.ZodType<T>,load:(query:T)=>unknown|Promise<unknown>,ready=true){
  router.get(prefix+'/'+name,async(request,response)=>{
   const parsed=schema.safeParse(request.query);
   const requestId=response.locals.requestId as string;
   function invalid(code:string){
    response.status(400).json({error:{code,message_th:'ตัวกรองไม่ถูกต้อง'},request_id:requestId});
   }
   if(!parsed.success){invalid('INVALID_QUERY');return;}
   try{
    const client=clientSignal(response);
    const signal=AbortSignal.any([client,shutdown]);
    const user=response.locals.user as AuthenticatedUser;
    const session=response.locals.sessionId as string;
    const data=!ready ? await load(parsed.data) : await read(user.userId,signal,async()=>{
     if(metadata.has(name))return null;
     const state=await freshness();
     return state.status==='confirmed'
      ? JSON.stringify([user.userId,session,user.role,name,parsed.data,state.version]) : null;
    },async()=>{
     // Readiness is shared across sessions. Its transaction belongs to the server.
     await readContext.run({key:'readiness',signal:shutdown,deadline:performance.now()+1400},verify);
     if(readContext.getStore()?.signal.aborted)throw new Busy();
     return load(parsed.data);
    });
    if(client.aborted)return;
    if(data===undefined){invalid('INVALID_POINT');return;}
    response.json({data,meta:{request_id:requestId}});
   }catch(error){
    if(response.destroyed)return;
    if(error instanceof Busy){
     response.set('Retry-After','2').status(429).json({error:{code:'DASHBOARD_BUSY',message_th:'ระบบกำลังอ่านข้อมูลจำนวนมาก กรุณาลองใหม่'},request_id:requestId});
     return;
    }
    dashboardUnavailable(response,prefix+'/'+name);
   }
  });
 }

 get('freshness',z.strictObject({}),freshness,false);
 get('sections',z.strictObject({scope:z.literal('core').optional()}),()=>service.sections());
 get('boom-availability',z.strictObject({}),()=>({available:true}));
 get('live',station,async({section})=>live.snapshot(section,(await freshness()).version));
 get('distribution-groups',station,({section})=>({groups:distribution.groups(section)}));
 get('distribution-models',station,async({section})=>({models:await distribution.models(section)}));
 get('distribution-parts',station.extend({model}),async({section,model})=>({parts:await distribution.parts(section,model)}));
 get('distribution',station.extend({model,from:date.optional(),to:date.optional(),part:part.optional(),latest_part:z.literal('1').optional()})
  .refine(({section,part,latest_part,from,to})=>from===undefined&&to===undefined
    ?!part||!latest_part
    :!!latest_part&&!part&&period.safeParse({section,from,to}).success),
 ({section,model,part,latest_part,from,to})=>distribution.snapshot(section,model,part,latest_part==='1',from&&to?{from,to}:undefined));
 get('points',station,({section})=>service.points(section));
 get('available-dates',station,async({section})=>({dates:await service.dates(section)}));
 get('available-months',station,async({section})=>({months:await service.availableMonths(section)}));
 get('calendar-month',station.extend({month}),async({section,month})=>({month,days:await service.calendarMonth(section,month)}));
 get('period-availability',period,({section,from,to})=>service.periodAvailability(section,from,to));
 get('models',station.extend({date}),async({section,date})=>({models:await service.models(section,date)}));
 get('models-range',period,async({section,from,to})=>({models:await service.modelsRange(section,from,to)}));
 get('result',station.extend({date,...pointFilter}),async({section,date,model,point_id})=>{
  const point=registry[section].points.find(point=>point.point_id===point_id);
  if(!point)return;
  const result=await service.result(section,date,model,point);
  return result.kind==='choice'?{...result,choice_encoding:'one-ok-v2'}:result;
 });
 get('range-result',period.safeExtend(pointFilter),async({section,from,to,model,point_id})=>{
  const point=registry[section].points.find(point=>point.point_id===point_id);
  if(!point)return;
  const result=await service.rangeResult(section,from,to,model,point);
  return result.kind==='choice'?{...result,choice_encoding:'one-ok-v2'}:result;
 });
 return router;
}
