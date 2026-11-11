import type { PrismaClient } from '../../generated/prisma/client.js';
import type { IncidentSpool } from './spool.js';

export type SafeIncident = {
  source:'frontend'|'backend'|'database'|'worker';
  severity:'warning'|'error'|'critical';
  errorCode:string;
  requestId?:string;
  pagePath?:string;
  httpStatus?:number;
  component?:string;
};
const code=(value:string)=>/^[A-Z0-9_]{1,70}$/.test(value)?value:'INTERNAL_ERROR';
const sources=new Set(['frontend','backend','database','worker']);
const severities=new Set(['warning','error','critical']);
const components=new Set(['app','dashboard','auth','auth_login','users','user_import','system_errors']);
function safeRoute(path:string|undefined){
 if(!path)return undefined;
 const normalized=path.split('?')[0].replace(/\/\d+(?=\/|$)/g,'/_id');
 return /^\/(api\/v1\/)?[A-Za-z/_-]{1,110}$/.test(normalized)?normalized:undefined;
}
/** No exception messages, request body, filename, token, SQL, IP or raw stack may enter this channel. */
export function sanitizeIncident(value:SafeIncident):SafeIncident {
 return {
  source:sources.has(value.source)?value.source:'backend',
  severity:severities.has(value.severity)?value.severity:'error',
  errorCode:code(typeof value.errorCode==='string'?value.errorCode:'INTERNAL_ERROR'),
  requestId:typeof value.requestId==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value.requestId)?value.requestId:undefined,
  pagePath:typeof value.pagePath==='string'?safeRoute(value.pagePath):undefined,
  httpStatus:Number.isInteger(value.httpStatus)&&value.httpStatus!>=400&&value.httpStatus!<=599?value.httpStatus:undefined,
  component:value.component && components.has(value.component)?value.component:undefined,
 };
}
const trace=(event:string,codeValue:string)=>process.stderr.write(JSON.stringify({event,code:codeValue})+'\n');
export function createSystemErrorLogger(db:Pick<PrismaClient,'systemErrorLog'>, spool?:IncidentSpool) {
 const persist=async (raw:SafeIncident,occurredAt?:Date)=>{
  const event=sanitizeIncident(raw);
  await db.systemErrorLog.create({data:{
   source:event.source,severity:event.severity,errorCode:event.errorCode,
   requestId:event.requestId,pagePath:event.pagePath,httpStatus:event.httpStatus,
   messageTh:'พบข้อผิดพลาดในการทำงานของระบบ',
   safeContext:event.component?{component:event.component}:undefined,
   ...(occurredAt?{occurredAt}:{})
  },select:{errorLogId:true}});
 };
 const record=async (incident:SafeIncident)=>{
  const safe=sanitizeIncident(incident);
  try { await persist(safe); return true; }
  catch {
   const queued=spool?await spool.enqueue(safe):false;
   trace(queued?'SYSTEM_ERROR_QUEUED_FOR_RETRY':'SYSTEM_ERROR_LOG_FALLBACK',safe.errorCode);
   return false;
  }
 };
 const replay=async ()=>spool?.replay(async pending=>{
  if(!pending || typeof pending.id!=='string' || !/^[0-9a-f-]{36}$/.test(pending.id) ||
     typeof pending.occurredAt!=='string' || !Number.isFinite(Date.parse(pending.occurredAt)) ||
     !pending.incident || typeof pending.incident!=='object') throw new Error('Invalid queued incident');
  await persist(pending.incident, new Date(pending.occurredAt));
 })??0;
 return Object.assign(record,{replay});
}
export function startIncidentRecovery(logger:ReturnType<typeof createSystemErrorLogger>,intervalMs=30000){
 let draining=false;
 const drain=async()=>{
  if(draining)return;
  draining=true;
  try{await logger.replay();}catch{trace('SYSTEM_ERROR_REPLAY_UNAVAILABLE','REPLAY_FAILED');}
  finally{draining=false;}
 };
 void drain();
 const timer=setInterval(()=>{void drain();},intervalMs);
 timer.unref();
 return ()=>clearInterval(timer);
}
