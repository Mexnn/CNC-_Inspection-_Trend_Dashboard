import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireSession, type AuthenticatedUser, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import { registry, type Section } from './point-registry.js';
import { createDashboardService } from './service.js';
import { createLiveRepository } from './live-repository.js';
import { createDistributionRepository } from './distribution-repository.js';
import type { ReadDatabase, Result } from './contracts.js';
import type { RangeResult } from './range-repository.js';
import { readReadyBoomMirror } from './boom-mirror-gate.js';
import { verifyBoomApproval, type BoomDashboardCandidate, type BoomSourceStatus } from './boom-approval.js';
import { createBoomReadQueue } from './boom-read-queue.js';
import type { SafeIncident } from '../system-errors/logger.js';
import { createCenterDashboardReader, type CenterDashboardCandidate } from './center-dashboard.js';
import type { CenterStdInterpretation } from './center-factory.js';
import type { createFactoryObservedPreview } from './factory-observed-preview.js';
import type { createImportedFactorySource } from './factory-imported-source.js';
import type { createFactoryDashboardCandidate, createSyntheticDashboardSource } from './factory-v2-source.js';
const section=z.enum(['center','arm','boom']);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(`${s}T00:00:00Z`);return !s.startsWith('0000')&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;});
const month=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).refine(s=>Number(s.slice(0,4))>=2000);
const schemas={'available-dates':z.strictObject({section}), 'available-months':z.strictObject({section}), 'calendar-month':z.strictObject({section,month}), 'period-availability':z.strictObject({section,from:date,to:date}), points:z.strictObject({section}), models:z.strictObject({section,date}),result:z.strictObject({section,date,model:z.string().trim().min(1).max(300),choice_encoding:z.literal('one-ok-v2').optional(),point_id:z.string().min(1).max(80)})};
const rangeBase=z.strictObject({section,from:date,to:date});
const rangeQuery=rangeBase.extend({model:z.string().trim().min(1).max(300),choice_encoding:z.literal('one-ok-v2').optional(),point_id:z.string().min(1).max(80)});
const rangeValid=(from:string,to:string)=>{const days=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;return days>=0&&days<366;};
export function dashboardRouter(config:AccessConfig,lookup:SessionLookup,db:ReadDatabase,boomMirror?:BoomDashboardCandidate,centerFactory?:CenterDashboardCandidate,factoryPreview?:ReturnType<typeof createFactoryObservedPreview>,factoryImport?:ReturnType<typeof createImportedFactorySource>|ReturnType<typeof createSyntheticDashboardSource>|ReturnType<typeof createFactoryDashboardCandidate>){
 const router=Router();
 const bind=(database:ReadDatabase)=>({
  service:createDashboardService(database),
  live:createLiveRepository(database),
  distribution:createDistributionRepository(database),
 });
 const existing=bind(db);
 const queue=boomMirror && createBoomReadQueue();
 function approval(){
  try{
   if(boomMirror?.stationReleased?.()!==true)return null;
   return verifyBoomApproval(boomMirror.approval(),boomMirror.approvalKey,boomMirror.factory,boomMirror.destination);
  }catch{return null;}
 }
 async function readSection<T>(response:Response,selected:Section,route:string,filters:object,read:(repo:typeof existing)=>Promise<T>){
  if(factoryImport){
   const imported=(await factoryImport.status()).stations?.[selected];
   if(!imported?.displayed)return null;
   response.locals.factorySource=imported;
   return read(bind(factoryImport.reader(db,selected)));
  }
  if(response.req.get('X-CNC-Data-Source')==='factory_snapshot'){
   if(!factoryPreview||!factoryPreview.ready(selected))return null;
   response.locals.factorySource=factoryPreview.meta(selected);
   return read(bind(factoryPreview.reader(db,selected)));
  }
  if(selected==='center'&&centerFactory){
   const active=await centerFactory.snapshot();
   if(!active)return null;
   response.locals.centerSource={generation:active.candidate.generation,captured_at:active.candidate.capturedAt,stale:active.stale};
   const thickness=new Map(active.candidate.rows.map(row=>[String(row.fields.rep_top_id),row.thickness]));
   response.locals.centerThickness=thickness;
   return read(bind(createCenterDashboardReader(db,active.candidate)));
  }
  if(selected!=='boom')return read(existing);
  if(!boomMirror||!queue)return null;
  const first=approval();
  const user=response.locals.user as AuthenticatedUser|undefined;
  const sessionId:unknown=response.locals.sessionId;
  if(!first||!user||typeof sessionId!=='string'||response.destroyed)return null;
  // Full authorization runs for each request. Scope keys never leave this process.
  const key=JSON.stringify([user.userId,sessionId,user.role,route,filters,'json-v1',first.id]);
  const client=new AbortController();
  const close=()=>client.abort();
  response.once('close',close);
  try{
   const result=await queue.read(key,client.signal,async signal=>{
    if(approval()?.id!==first.id)return null;
    const data=await readReadyBoomMirror({...boomMirror,approvedSnapshot:first.models},
     mirror=>read(bind(mirror)),signal);
    const latest=approval();
    return data===null||latest?.id!==first.id ? null : {data};
   });
   // Recheck before each response, including a caller resumed after a rotation.
   const current=approval();
   if(!result||current?.id!==first.id||client.signal.aborted)return null;
   response.locals.boomSource=current.sourceStatus;
   return result.data;
  }finally{response.removeListener('close',close);}
 }
 router.use('/api/v1/dashboard',(request,response,next)=>{
  response.locals.requestId=randomUUID();response.set('Cache-Control','no-store');
  const json=response.json.bind(response);
  response.json=(body:unknown)=>{
   if(response.statusCode>=400&&body&&typeof body==='object'&&!('request_id' in body)){
    const error='error' in body&&body.error&&typeof body.error==='object'?body.error:{};
    const code='code' in error&&typeof error.code==='string'?error.code:'DASHBOARD_QUERY_FAILED';
    return json({error:{code,message_th:'ไม่สามารถดำเนินการได้ กรุณาตรวจสอบสิทธิ์หรือคำขอ'},request_id:response.locals.requestId});
   }
   const boomSource=response.locals.boomSource as BoomSourceStatus|undefined;
   const centerSource:unknown=response.locals.centerSource;
   const factorySource:unknown=response.locals.factorySource;
   if((boomSource||centerSource||factorySource)&&body&&typeof body==='object'&&'meta' in body&&body.meta&&typeof body.meta==='object'){
    return json({...body,meta:{...body.meta,...(boomSource?{boom_source:boomSource}:{}),...(centerSource?{center_source:centerSource}:{}),...(factorySource?{factory_snapshot_source:factorySource}:{})}});
   }
   return json(body);
  };next();
 },requireSession(config,lookup));
 router.get('/api/v1/dashboard/preview-status',async(_request,response)=>{
  if(factoryImport){
   response.json({data:await factoryImport.status(),meta:{request_id:response.locals.requestId}});
   return;
  }
  const available=Boolean(factoryPreview);
  response.json({data:{available,stations:available?Object.fromEntries((['center','arm','boom'] as const).map(s=>[s,factoryPreview!.meta(s)])):null},meta:{request_id:response.locals.requestId}});
 });
 router.get('/api/v1/dashboard/sections',async(request,response)=>{
  const parsed=z.strictObject({scope:z.literal('core').optional()}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  if(request.get('X-CNC-Data-Source')==='factory_snapshot'&&!factoryPreview&&!factoryImport){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
  const ready=!factoryImport&&parsed.data.scope==='core'&&request.get('X-CNC-Data-Source')!=='factory_snapshot' ? false : await readSection(response,'boom','sections',{},async()=>true);
  response.json({data:existing.service.sections(ready===true),meta:{request_id:response.locals.requestId}});
 });
 router.get('/api/v1/dashboard/boom-availability',async(request,response)=>{
  if(!z.strictObject({}).safeParse(request.query).success){
   response.status(400).json({error:{code:'INVALID_QUERY'}});return;
  }
  const ready=await readSection(response,'boom','availability',{},async()=>true);
  response.json({data:{available:ready===true},meta:{request_id:response.locals.requestId}});
 });
 // Separate read-only Center monitoring endpoint. Detailed Analysis selection rules stay untouched.
 router.get('/api/v1/dashboard/live',async(request,response)=>{
  const parsed=z.strictObject({section}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  try {
   const data=await readSection(response,parsed.data.section,'live',parsed.data,repo=>repo.live.snapshot(parsed.data.section));
   if(data===null){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
   response.json({data,meta:{request_id:response.locals.requestId}});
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
 router.get('/api/v1/dashboard/distribution-groups',async(request,response)=>{
  const parsed=z.strictObject({section}).safeParse(request.query);
  if(!parsed.success){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
  const groups=await readSection(response,parsed.data.section,'distribution-groups',parsed.data,async repo=>repo.distribution.groups(parsed.data.section));
  if(groups===null){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
  response.json({data:{groups},meta:{request_id:response.locals.requestId}});
 });
 router.get('/api/v1/dashboard/distribution-models',async(request,response)=>{
  const parsed=z.strictObject({section}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  try{
   const models=await readSection(response,parsed.data.section,'distribution-models',parsed.data,repo=>repo.distribution.models(parsed.data.section));
   if(models===null){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
   response.json({data:{models},meta:{request_id:response.locals.requestId}});
  }
  catch{response.status(500).json({error:{code:'DASHBOARD_QUERY_FAILED'}});}
 });
 router.get('/api/v1/dashboard/distribution',async(request,response)=>{
  const parsed=z.strictObject({section,model:z.string().trim().min(1).max(300)}).safeParse(request.query);
  if(!parsed.success){response.status(400).json({error:{code:'INVALID_QUERY'}});return;}
  const {section:selected,model}=parsed.data;
  try{
   const data=await readSection(response,selected,'distribution',parsed.data,repo=>repo.distribution.snapshot(selected,model));
   if(data===null){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
   const thickness=response.locals.centerThickness as Map<string,CenterStdInterpretation>|undefined;
   if(thickness){
    const component=data.groups.flatMap(group=>group.components).find(item=>item.id==='c6_2_thickness');
    for(const sample of component?.samples??[]){
     const interpretation=thickness.get(sample.reportId);
     if(interpretation)sample.stdInterpretation=interpretation;
    }
   }
   response.json({data,meta:{request_id:response.locals.requestId}});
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
   try{
    const selected=query.section;
    const result=await readSection(response,selected,name,query,async({service})=>{
     if(name==='points')return {data:service.points(selected)};
     if(name==='available-dates')return {data:{dates:await service.dates(selected)}};
     if(name==='available-months')return {data:{months:await service.availableMonths(selected)}};
     if(name==='calendar-month'){
      const {month}=query as z.infer<typeof schemas['calendar-month']>;
      return {data:{month,days:await service.calendarMonth(selected,month)}};
     }
     if(name==='period-availability'){
      const {from,to}=query as z.infer<typeof schemas['period-availability']>;
      if(!rangeValid(from,to))return {code:'INVALID_DATE_RANGE',message:'ช่วงวันที่ไม่ถูกต้อง'};
      return {data:await service.periodAvailability(selected,from,to)};
     }
     if(name==='models'){
      const {date}=query as z.infer<typeof schemas.models>;
      return {data:{models:await service.models(selected,date)}};
     }
     const {date,model,point_id}=query as z.infer<typeof schemas.result>;
     const point=registry[selected].points.find(p=>p.point_id===point_id);
     if(!point)return {code:'INVALID_POINT',message:'จุดตรวจไม่ตรงกับ Section'};
     const data=await service.result(selected,date,model,point);
     if(data.kind==='choice')return choiceResponse(data,query);
     return {data:withCenterThickness(response,data)};
    });
    if(result===null){error(422,'SECTION_NOT_AVAILABLE',selected==='boom'?'BOOM ยังไม่พร้อมใช้งาน':'CENTER ยังไม่พร้อมใช้งาน');return;}
    if("code" in result && result.code){error(400,result.code,result.message);return;}
    response.json({data:result.data,meta:{request_id:response.locals.requestId}});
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
 // Multi-day analysis covers all unique Serials. Daily analysis is capped at 30.
 for (const name of ['models-range', 'range-result'] as const) {
  router.get('/api/v1/dashboard/' + name, async (request, response) => {
   const parsed = (name === 'models-range' ? rangeBase : rangeQuery).safeParse(request.query);
   if (!parsed.success) { response.status(400).json({error:{code:'INVALID_QUERY'}}); return; }
   const query = parsed.data;
   try {
    const selected = query.section;
    const result=await readSection(response,selected,name,query,async({service})=>{
     if (!rangeValid(query.from,query.to)) return {code:'INVALID_DATE_RANGE'};
     if (name === 'models-range') return {data:{models:await service.modelsRange(selected,query.from,query.to)}};
     const filter = query as z.infer<typeof rangeQuery>;
     const point = registry[selected].points.find(p => p.point_id === filter.point_id);
     if (!point) return {code:'INVALID_POINT'};
     const data=await service.rangeResult(selected,filter.from,filter.to,filter.model,point);
     if(data.kind==='choice')return choiceResponse(data,query);
     return {data:withCenterThickness(response,data)};
    });
    if(result===null){response.status(422).json({error:{code:'SECTION_NOT_AVAILABLE'}});return;}
    if(result.code){response.status(400).json({error:{code:result.code}});return;}
    response.json({data:result.data,meta:{request_id:response.locals.requestId}});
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

function withCenterThickness<T extends Result|RangeResult>(response:Response,data:T):T{
 if(data.section!=='center'||data.point_id!=='c6_2_thickness'||data.kind!=='measurement')return data;
 const thickness=response.locals.centerThickness as Map<string,CenterStdInterpretation>|undefined;
 if(!thickness)return data;
 for(const item of data.items){
  const interpretation=thickness.get(item.rep_top_id);
  if(interpretation)item.std_interpretation=interpretation;
 }
 return data;
}

function choiceResponse(data:Extract<Result|RangeResult,{kind:'choice'}>, query:object) {
 if('choice_encoding' in query)return {data:{...data,choice_encoding:'one-ok-v2'}};
 // Older clients assume every nonzero or missing value is NG.
 if(data.items.some(item=>item.value===null))
  return {code:'CHOICE_ENCODING_REQUIRED',message:'กรุณาอัปเดตหน้า Dashboard เพื่อดูผล N/A'};
 return {data:{...data,choice_encoding:'zero-ok-v1',items:data.items.map(item=>({...item,value:item.value===1?0:1}))}};
}
