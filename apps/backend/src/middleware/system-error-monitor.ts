import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { sanitizeIncident, type SafeIncident } from '../modules/system-errors/logger.js';

/**
 * One incident for every HTTP 4xx/5xx response (including route-owned errors).
 * Dedicated handlers may mark systemIncidentRecorded to avoid double reporting.
 * Never inspects request bodies, cookies, query params or raw exceptions.
 */
export const systemErrorMonitor:RequestHandler = (request,response,next)=>{
 if(typeof response.locals.requestId!=='string') {
  response.locals.requestId=randomUUID();
  response.set('X-Request-ID',response.locals.requestId as string);
 }
 const json=response.json.bind(response);
 response.json=(body:unknown)=>{
  if(response.statusCode>=400 && body && typeof body==='object' && 'error' in body) {
   const detail=body.error;
   if(detail && typeof detail==='object' && 'code' in detail && typeof detail.code==='string' &&
      /^[A-Z][A-Z0-9_]{0,69}$/.test(detail.code)) {
    response.locals.systemErrorCode=detail.code;
   }
  }
  return json(body);
 };
 response.once('finish',()=>{
  if(response.statusCode<400 || response.locals.systemIncidentRecorded===true)return;
  const writer:unknown=response.app.locals.systemIncidentWriter;
  if(typeof writer!=='function')return; // Unit/server composition without an installed incident writer.
  const code:unknown=response.locals.systemErrorCode;
  const errorCode=typeof code==='string'?code:`HTTP_${response.statusCode}_ERROR`;
  const incident:SafeIncident=sanitizeIncident({
   source:errorCode==='DASHBOARD_QUERY_FAILED'?'database':'backend',
   severity:response.statusCode>=500?'error':'warning',
   errorCode,
   requestId:typeof response.locals.requestId==='string'?response.locals.requestId:undefined,
   pagePath:request.path,
   httpStatus:response.statusCode,
  });
  void Promise.resolve().then(()=>(writer as (event:SafeIncident)=>Promise<boolean>)(incident))
    .catch(()=>{process.stderr.write(JSON.stringify({event:'SYSTEM_ERROR_RECORD_FAILED',code:errorCode})+'\n');});
 });
 next();
};
