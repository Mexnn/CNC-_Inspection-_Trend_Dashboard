import type { PrismaClient } from '../../generated/prisma/client.js';
import { IMPORT_LEADER_LOCK, IMPORT_READY_LOCK } from '../user-import/reconcile.js';
import {classifyIncident, routineAuthCheck, type IncidentCategory, type IncidentPriority, type IncidentView} from './classification.js';
export type ErrorFilters = { view?:IncidentView; severity?:'warning'|'error'|'critical'; source?:'frontend'|'backend'|'database'|'worker'; error_code?:string; from?:string; to?:string; cursor?:string; page?:number; limit:number };
export type ErrorRecord = { error_log_id:string; occurred_at:string; severity:string; source:string; error_code:string|null; message_th:string; request_id:string|null; page_path:string|null; http_status:number|null; safe_context:Record<string,string|boolean>|null; category:IncidentCategory; priority:IncidentPriority };
export type ErrorListResult = {items:ErrorRecord[];next_cursor:string|null;total_items?:number;total_pages?:number;page?:number;page_size?:number};
export type SystemHealthPattern = {error_code:string; source:string; path:string|null; count:number; category:IncidentCategory; priority:IncidentPriority};
export type SystemHealthOverview = { total:number; attention:number; routine_auth:number; critical:number; checked_at:string; services:{backend:'responding'; database:'responding'; worker:'ready'|'not_ready'|'unknown'}; sample_size:number; patterns:SystemHealthPattern[] };
export interface SystemErrorStore { list(filters:ErrorFilters):Promise<ErrorListResult>; detail(id:string):Promise<ErrorRecord|null>; overview?():Promise<SystemHealthOverview>; }
// SQL NOT over nullable columns yields UNKNOWN. Explicit NULL branches retain Worker/Frontend incidents.
export const attentionWhere = {OR:[{NOT:routineAuthCheck},{errorCode:null},{pagePath:null},{httpStatus:null}]};
const allowedKeys = new Set(['section','point_id','batch_id','operation','component','retryable']);
function sanitizedContext(input:unknown):Record<string,string|boolean>|null {
 if(!input || typeof input!=='object'||Array.isArray(input))return null;
 const output:Record<string,string|boolean>={};
 for(const [key,value] of Object.entries(input)){
  if(!allowedKeys.has(key))continue;
  if(typeof value==='boolean' && key==='retryable')output[key]=value;
  else if(typeof value==='string' && /^[\w./-]{1,64}$/.test(value))output[key]=value;
 }
 return Object.keys(output).length?output:null;
}
function safeText(input:string|null,max:number){return input && /^[A-Za-z0-9_-]+$/.test(input) ? input.slice(0,max):null;}
export function serializeSystemError(row:{errorLogId:bigint;occurredAt:Date;severity:string;source:string;errorCode:string|null;requestId:string|null;pagePath:string|null;httpStatus:number|null;safeContext:unknown}):ErrorRecord{
 const safeCode=safeText(row.errorCode,100);
 const safePath=row.pagePath && /^\/[a-z0-9_/-]{1,120}$/i.test(row.pagePath)?row.pagePath:null;
 return {error_log_id:row.errorLogId.toString(),occurred_at:row.occurredAt.toISOString(),severity:row.severity,source:row.source,error_code:safeCode,message_th:'พบข้อผิดพลาดในระบบ โปรดใช้รหัสและเวลาในการตรวจสอบ',request_id:safeText(row.requestId,100),page_path:safePath,http_status:row.httpStatus,safe_context:sanitizedContext(row.safeContext),...classifyIncident({severity:row.severity,source:row.source,errorCode:safeCode,pagePath:safePath,httpStatus:row.httpStatus})};
}
const dateBoundary=(date:string,end=false)=>new Date(Date.parse(date+(end?'T23:59:59.999+07:00':'T00:00:00.000+07:00')));
export function createSystemErrorRepository(db:PrismaClient):SystemErrorStore{
 const select={errorLogId:true,occurredAt:true,severity:true,source:true,errorCode:true,requestId:true,pagePath:true,httpStatus:true,safeContext:true} as const;
 return {
  async list(filters){
   const where={...(filters.severity?{severity:filters.severity}:{}),...(filters.source?{source:filters.source}:{}),...(filters.error_code?{errorCode:filters.error_code}:{}),...(filters.cursor?{errorLogId:{lt:BigInt(filters.cursor)}}:{}),...(filters.view==='attention'?attentionWhere:filters.view==='authentication'?{OR:[{errorCode:'UNAUTHENTICATED'},{pagePath:{startsWith:'/api/v1/auth/'}}]}:{}),...(filters.from||filters.to?{occurredAt:{...(filters.from?{gte:dateBoundary(filters.from)}:{}),...(filters.to?{lte:dateBoundary(filters.to,true)}:{})}}:{})};
   if (filters.page !== undefined) {
    // Numbered pagination intentionally uses a fixed 15-row page; cursor mode remains
    // available for older consumers. Count and rows use the identical safe filters.
    const pageSize=15;
    const total=await db.systemErrorLog.count({where});
    const totalPages=Math.max(1,Math.ceil(total/pageSize));
    const page=Math.max(1,Math.min(filters.page,totalPages));
    const rows=await db.systemErrorLog.findMany({
     where,select,orderBy:{errorLogId:'desc'},skip:(page-1)*pageSize,take:pageSize
    });
    return {items:rows.map(serializeSystemError),next_cursor:null,total_items:total,total_pages:totalPages,page,page_size:pageSize};
   }
   const rows=await db.systemErrorLog.findMany({where,select,orderBy:{errorLogId:'desc'},take:filters.limit+1});
   const page=rows.slice(0,filters.limit);
   return {items:page.map(serializeSystemError),next_cursor:rows.length>filters.limit?page.at(-1)?.errorLogId.toString()??null:null};
  },
  async detail(id){const row=await db.systemErrorLog.findUnique({where:{errorLogId:BigInt(id)},select});return row?serializeSystemError(row):null;},
  async overview(){
   // Persistent audit totals, NOT current incident resolution or worker liveness.
   const [total,attention,routine_auth,critical]=await Promise.all([
    db.systemErrorLog.count(),
    db.systemErrorLog.count({where:attentionWhere}),
    db.systemErrorLog.count({where:routineAuthCheck}),
    db.systemErrorLog.count({where:{severity:'critical'}}),
   ]);
   // Bounded sample from the newest IDs: groups help triage, but are NEVER presented as whole-history totals.
   const latest=await db.systemErrorLog.findMany({select:{errorCode:true,source:true,pagePath:true,httpStatus:true,severity:true},orderBy:{errorLogId:'desc'},take:300});
   const groups=new Map<string,SystemHealthPattern>();
   for(const entry of latest){
    const error_code=safeText(entry.errorCode,70) ?? 'HTTP_EVENT';
    const source=/^(frontend|backend|database|worker)$/.test(entry.source)?entry.source:'backend';
    const path=entry.pagePath && /^\/[a-z0-9_/-]{1,120}$/i.test(entry.pagePath)?entry.pagePath:null;
    const key=JSON.stringify([error_code,source,path]);
    const previous=groups.get(key);
    if(previous)previous.count++;
    else groups.set(key,{error_code,source,path,count:1,...classifyIncident({errorCode:error_code,source,pagePath:path,severity:entry.severity,httpStatus:entry.httpStatus})});
   }
   const patterns=[...groups.values()].sort((a,b)=>b.count-a.count||a.error_code.localeCompare(b.error_code)).slice(0,5);
   // The Worker publishes both advisory locks only after startup reconciliation and readiness.
   // One live PID must hold leader+ready; no database writes or fabricated "green" heartbeat.
   let worker:'ready'|'not_ready'|'unknown';
   try {
    const locks=await db.$queryRaw<{ready:boolean}[]>`
     SELECT EXISTS (
      SELECT 1 FROM pg_locks readiness
      JOIN pg_locks leader ON leader.pid=readiness.pid
       AND leader.database=readiness.database AND leader.locktype='advisory'
       AND leader.granted AND leader.classid=0 AND leader.objid=${IMPORT_LEADER_LOCK}::oid AND leader.objsubid=1
      WHERE readiness.locktype='advisory' AND readiness.granted
       AND readiness.classid=0 AND readiness.objid=${IMPORT_READY_LOCK}::oid AND readiness.objsubid=1
       AND readiness.database=(SELECT oid FROM pg_database WHERE datname=current_database())
     ) AS ready`;
    worker=locks[0]?.ready===true?'ready':locks[0]?.ready===false?'not_ready':'unknown';
   } catch { worker='unknown'; }
   return {total,attention,routine_auth,critical,checked_at:new Date().toISOString(),services:{backend:'responding',database:'responding',worker},sample_size:latest.length,patterns};
  }
 };
}
