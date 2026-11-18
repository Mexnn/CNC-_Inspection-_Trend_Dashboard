import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import { registry, type Section } from './point-registry.js';
import { createDashboardService } from './service.js';
import { createLiveRepository } from './live-repository.js';
import { createDistributionRepository } from './distribution-repository.js';
import type { ReadDatabase } from './contracts.js';
import type { SafeIncident } from '../system-errors/logger.js';
const section=z.enum(['center','arm','boom']);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(`${s}T00:00:00Z`);return !s.startsWith('0000')&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;});
const month=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).refine(s=>Number(s.slice(0,4))>=2000);
const schemas={sections:z.strictObject({}), 'available-dates':z.strictObject({section}), 'available-months':z.strictObject({section}), 'calendar-month':z.strictObject({section,month}), 'period-availability':z.strictObject({section,from:date,to:date}), points:z.strictObject({section}), models:z.strictObject({section,date}),result:z.strictObject({section,date,model:z.string().trim().min(1).max(300),point_id:z.string().min(1).max(80)})};
const rangeBase=z.strictObject({section,from:date,to:date});
const rangeQuery=rangeBase.extend({model:z.string().trim().min(1).max(300),point_id:z.string().min(1).max(80)});
const rangeValid=(from:string,to:string)=>{const days=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;return days>=0&&days<366;};
export function dashboardRouter(config:AccessConfig,lookup:SessionLookup,db:ReadDatabase){
 const router=Router(),service=createDashboardService(db),live=createLiveRepository(db),distribution=createDistributionRepository(db);
 router.use('/api/v1/dashboard',(request,response,next)=>{
  response.locals.requestId=randomUUID();response.set('Cache-Control','no-store');
  const json=response.json.bind(response);
  response.json=(body:unknown)=>{
   if(response.statusCode>=400&&body&&typeof body==='object'&&!('request_id' in body)){
    const error='error' in body&&body.error&&typeof body.error==='object'?body.error:{};
    const code='code' in error&&typeof error.code==='string'?error.code:'DASHBOARD_QUERY_FAILED';
    return json({error:{code,message_th:'ไม่สามารถดำเนินการได้ กรุณาตรวจสอบสิทธิ์หรือคำขอ'},request_id:response.locals.requestId});
   }return json(body);
  };next();
 },requireSession(config,lookup));
 // Separate read-only Center monitoring endpoint. Detailed Analysis selection rules stay untouched.
 router.get('/api/v1/dashboard/live',async(request,response)=>{
  const parsed=z.strictObject({section:z.enum(['center','arm'])}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  try {
   response.json({data:await live.snapshot(parsed.data.section),meta:{request_id:response.locals.requestId}});
  } catch {
   const writer: unknown = response.app.locals.systemIncidentWriter;
   const requestId=response.locals.requestId as string;
   if(typeof writer==='function'){
    const incident:SafeIncident={source:'database',severity:'error',errorCode:'DASHBOARD_QUERY_FAILED',requestId,pagePath:request.path,httpStatus:500};
    response.locals.systemIncidentRecorded=true;
    void (writer as (incident:SafeIncident)=>Promise<void>)(incident).catch(()=>{process.stderr.write(JSON.stringify({event:'DASHBOARD_QUERY_FAILED',request_id:requestId})+'\\n');});
   } else process.stderr.write(JSON.stringify({event:'DASHBOARD_QUERY_FAILED',request_id:requestId})+'\\n');
   response.status(500).json({error:{code:'DASHBOARD_QUERY_FAILED'}});
  }
 });
 // Authenticated read-only Distribution: owner-approved CENTER + ARM, no Source writes.
 router.get('/api/v1/dashboard/distribution-groups',(request,response)=>{
  const parsed=z.strictObject({section:z.enum(['center','arm'])}).safeParse(request.query);
  if(!parsed.success){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
  response.json({data:{groups:distribution.groups(parsed.data.section)},meta:{request_id:response.locals.requestId}});
 });
 router.get('/api/v1/dashboard/distribution-models',async(request,response)=>{
  const parsed=z.strictObject({section:z.enum(['center','arm'])}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  try{response.json({data:{models:await distribution.models(parsed.data.section)},meta:{request_id:response.locals.requestId}});}
  catch{response.status(500).json({error:{code:'DASHBOARD_QUERY_FAILED'}});}
 });
 router.get('/api/v1/dashboard/distribution',async(request,response)=>{
  const parsed=z.strictObject({section:z.enum(['center','arm']),model:z.string().trim().min(1).max(300)}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  try{
   const {section:selected,model}=parsed.data;
   response.json({data:await distribution.snapshot(selected,model),meta:{request_id:response.locals.requestId}});
  }catch{
   response.status(500).json({error:{code:'DASHBOARD_QUERY_FAILED'}});
  }
 });
 for(const name of Object.keys(schemas) as (keyof typeof schemas)[]){
  router.get(`/api/v1/dashboard/${name}`,async(request,response)=>{
   const parsed=schemas[name].safeParse(request.query);
   const error=(status:number,code:string,message_th:string)=>response.status(status).json({error:{code,message_th},request_id:response.locals.requestId});
   if(!parsed.success){error(400,'INVALID_QUERY','ตัวกรองไม่ถูกต้อง');return;}
   const query=parsed.data;
   if('section' in query&&query.section==='boom'){error(422,'SECTION_NOT_AVAILABLE','BOOM ยังไม่พร้อมใช้งาน');return;}
   try{
    let data:unknown;
    if(name==='sections')data=service.sections();
    else if('section' in query){
     const selected=query.section as Section;
     if(name==='points')data=service.points(selected);
     else if(name==='available-dates')data={dates:await service.dates(selected)};
     else if(name==='available-months')data={months:await service.availableMonths(selected)};
     else if(name==='calendar-month' && 'month' in query)data={month:query.month,days:await service.calendarMonth(selected,query.month)};
     else if(name==='period-availability' && 'from' in query && 'to' in query){
      if(!rangeValid(query.from,query.to)){error(400,'INVALID_DATE_RANGE','ช่วงวันที่ไม่ถูกต้อง');return;}
      data=await service.periodAvailability(selected,query.from,query.to);
     }
     else if('date' in query){
      if(name==='models')data={models:await service.models(selected,query.date)};
      else if('point_id' in query){const point=registry[selected].points.find(p=>p.point_id===query.point_id);if(!point){error(400,'INVALID_POINT','จุดตรวจไม่ตรงกับ Section');return;}data=await service.result(selected,query.date,query.model,point);}
     }
    }
    response.json({data,meta:{request_id:response.locals.requestId}});
   }catch{
    const writer: unknown = response.app.locals.systemIncidentWriter;
    if (typeof writer === 'function') {
      const incident: SafeIncident = { source: 'database', severity: 'error', errorCode: 'DASHBOARD_QUERY_FAILED', requestId: response.locals.requestId as string, pagePath: request.path, httpStatus: 500 };
      response.locals.systemIncidentRecorded=true;
    void (writer as (incident: SafeIncident) => Promise<void>)(incident).catch(() => { process.stderr.write(JSON.stringify({event:'DASHBOARD_QUERY_FAILED',request_id:response.locals.requestId})+'\n'); });
    } else process.stderr.write(JSON.stringify({event:'DASHBOARD_QUERY_FAILED',request_id:response.locals.requestId})+'\n');
    error(500,'DASHBOARD_QUERY_FAILED','ไม่สามารถอ่านข้อมูล Dashboard ได้');
   }
  });
 }
 // Multi-day analysis: all complete unique Serials, unlike the unchanged 30-vehicle daily API.
 for (const name of ['models-range', 'range-result'] as const) {
  router.get('/api/v1/dashboard/' + name, async (request, response) => {
   const parsed = (name === 'models-range' ? rangeBase : rangeQuery).safeParse(request.query);
   if (!parsed.success) { response.status(400).json({error:{code:'INVALID_QUERY'}}); return; }
   const query = parsed.data;
   if (query.section === 'boom') { response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}}); return; }
   if (!rangeValid(query.from, query.to)) { response.status(400).json({error:{code:'INVALID_DATE_RANGE'}}); return; }
   try {
    const selected = query.section as Section;
    if (name === 'models-range') {
     const models = await service.modelsRange(selected, query.from, query.to);
     response.json({data:{models},meta:{request_id:response.locals.requestId}});
    } else {
     const filter = query as z.infer<typeof rangeQuery>;
     const point = registry[selected].points.find(p => p.point_id === filter.point_id);
     if (!point) { response.status(400).json({error:{code:'INVALID_POINT'}}); return; }
     const result = await service.rangeResult(selected, filter.from, filter.to, filter.model, point);
     response.json({data:result,meta:{request_id:response.locals.requestId}});
    }
   } catch {
    const writer: unknown = response.app.locals.systemIncidentWriter;
    const requestId=response.locals.requestId as string;
    if (typeof writer === 'function') {
     const incident:SafeIncident={source:'database',severity:'error',errorCode:'DASHBOARD_QUERY_FAILED',
      requestId,pagePath:request.path,httpStatus:500};
     response.locals.systemIncidentRecorded=true;
    void (writer as (incident:SafeIncident)=>Promise<void>)(incident).catch(()=>{});
    }
    response.status(500).json({error:{code:'DASHBOARD_QUERY_FAILED'}});
   }
  });
 }
 return router;
}
