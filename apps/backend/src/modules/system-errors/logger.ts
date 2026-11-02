import type { PrismaClient } from '../../generated/prisma/client.js';
export type SafeIncident={source:'frontend'|'backend'|'database'|'worker';severity:'warning'|'error'|'critical';errorCode:string;requestId?:string;pagePath?:string;httpStatus?:number;component?:string};
const code=(value:string)=>/^[A-Z0-9_]{1,70}$/.test(value)?value:'INTERNAL_ERROR';
function safeRoute(path:string|undefined){if(!path)return undefined;const pathname=path.split('?')[0];return /^\/(api\/v1\/)?[A-Za-z/-]{1,110}$/.test(pathname)?pathname:undefined;}
export function createSystemErrorLogger(db:Pick<PrismaClient,'systemErrorLog'>){
 return async function record(incident:SafeIncident){
  const event={source:incident.source,severity:incident.severity,errorCode:code(incident.errorCode),requestId:incident.requestId?.slice(0,100),pagePath:safeRoute(incident.pagePath),httpStatus:incident.httpStatus&&incident.httpStatus>=400&&incident.httpStatus<=599?incident.httpStatus:undefined};
  try{await db.systemErrorLog.create({data:{source:event.source,severity:event.severity,errorCode:event.errorCode,requestId:event.requestId,pagePath:event.pagePath,httpStatus:event.httpStatus,messageTh:'พบข้อผิดพลาดในการทำงานของระบบ',safeContext:incident.component?{component:incident.component.replace(/[^A-Za-z0-9_-]/g,'').slice(0,60)}:undefined},select:{errorLogId:true}});return true;}
  catch{process.stderr.write(JSON.stringify({event:'SYSTEM_ERROR_LOG_FALLBACK',code:event.errorCode,source:event.source,request_id:event.requestId??null})+'\n');return false;}
 };
}
