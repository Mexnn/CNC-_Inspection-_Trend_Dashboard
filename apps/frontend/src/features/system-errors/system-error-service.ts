import { ApiError } from '../../lib/account-service';
export type SystemErrorRecord={error_log_id:string;occurred_at:string;severity:string;source:string;error_code:string|null;message_th:string;request_id:string|null;page_path:string|null;http_status:number|null;safe_context:Record<string,string|boolean>|null};
export type ErrorFilters={severity?:string;source?:string;error_code?:string;from?:string;to?:string;cursor?:string;limit?:number};
export class ReportError extends Error {constructor(public readonly status:number,public readonly code:string){super('ไม่สามารถโหลดรายงาน System Errors ได้ กรุณาลองอีกครั้ง');}}
async function get<T>(path:string,params?:Record<string,string>,signal?:AbortSignal):Promise<T>{
 const query=new URLSearchParams(params),response=await fetch(path+(query.size?'?'+query:''),{credentials:'same-origin',cache:'no-store',signal});
 if(!response.ok){if(response.status===401)throw new ApiError(401,'UNAUTHENTICATED');const payload:unknown=await response.json().catch(()=>null);let code='UNKNOWN';if(payload && typeof payload==='object' && 'error' in payload && payload.error && typeof payload.error==='object' && 'code' in payload.error && typeof payload.error.code==='string')code=payload.error.code;throw new ReportError(response.status,code);}
 const envelope=await response.json() as {data:T};return envelope.data;
}
const base='/api/v1/admin/system-errors';
export const systemErrorService={
 list:(filters:ErrorFilters,signal:AbortSignal)=>get<{items:SystemErrorRecord[];next_cursor:string|null}>(base,Object.fromEntries(Object.entries(filters).filter((entry):entry is [string,string]=>typeof entry[1]==='string'&&entry[1]!=='')),signal),
 detail:(id:string,signal:AbortSignal)=>get<SystemErrorRecord>(base+'/'+encodeURIComponent(id),undefined,signal)
};
