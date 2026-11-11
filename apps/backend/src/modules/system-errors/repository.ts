import type { PrismaClient } from '../../generated/prisma/client.js';
export type ErrorFilters = { severity?:'warning'|'error'|'critical'; source?:'frontend'|'backend'|'database'|'worker'; error_code?:string; from?:string; to?:string; cursor?:string; page?:number; limit:number };
export type ErrorRecord = { error_log_id:string; occurred_at:string; severity:string; source:string; error_code:string|null; message_th:string; request_id:string|null; page_path:string|null; http_status:number|null; safe_context:Record<string,string|boolean>|null };
export type ErrorListResult = {items:ErrorRecord[];next_cursor:string|null;total_items?:number;total_pages?:number;page?:number;page_size?:number};
export interface SystemErrorStore { list(filters:ErrorFilters):Promise<ErrorListResult>; detail(id:string):Promise<ErrorRecord|null>; }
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
function serialize(row:{errorLogId:bigint;occurredAt:Date;severity:string;source:string;errorCode:string|null;requestId:string|null;pagePath:string|null;httpStatus:number|null;safeContext:unknown}):ErrorRecord{
 return {error_log_id:row.errorLogId.toString(),occurred_at:row.occurredAt.toISOString(),severity:row.severity,source:row.source,error_code:safeText(row.errorCode,100),message_th:'พบข้อผิดพลาดในระบบ โปรดใช้รหัสและเวลาในการตรวจสอบ',request_id:safeText(row.requestId,100),page_path:row.pagePath && /^\/[a-z0-9_/-]{1,120}$/i.test(row.pagePath)?row.pagePath:null,http_status:row.httpStatus,safe_context:sanitizedContext(row.safeContext)};
}
const dateBoundary=(date:string,end=false)=>new Date(Date.parse(date+(end?'T23:59:59.999+07:00':'T00:00:00.000+07:00')));
export function createSystemErrorRepository(db:PrismaClient):SystemErrorStore{
 const select={errorLogId:true,occurredAt:true,severity:true,source:true,errorCode:true,requestId:true,pagePath:true,httpStatus:true,safeContext:true} as const;
 return {
  async list(filters){
   const where={...(filters.severity?{severity:filters.severity}:{}),...(filters.source?{source:filters.source}:{}),...(filters.error_code?{errorCode:filters.error_code}:{}),...(filters.cursor?{errorLogId:{lt:BigInt(filters.cursor)}}:{}),...(filters.from||filters.to?{occurredAt:{...(filters.from?{gte:dateBoundary(filters.from)}:{}),...(filters.to?{lte:dateBoundary(filters.to,true)}:{})}}:{})};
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
    return {items:rows.map(serialize),next_cursor:null,total_items:total,total_pages:totalPages,page,page_size:pageSize};
   }
   const rows=await db.systemErrorLog.findMany({where,select,orderBy:{errorLogId:'desc'},take:filters.limit+1});
   const page=rows.slice(0,filters.limit);
   return {items:page.map(serialize),next_cursor:rows.length>filters.limit?page.at(-1)?.errorLogId.toString()??null:null};
  },
  async detail(id){const row=await db.systemErrorLog.findUnique({where:{errorLogId:BigInt(id)},select});return row?serialize(row):null;}
 };
}
