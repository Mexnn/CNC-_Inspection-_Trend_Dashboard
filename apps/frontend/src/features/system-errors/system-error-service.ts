import { accountService, ApiError } from '../../lib/account-service';
export type SystemErrorRecord={error_log_id:string;occurred_at:string;severity:string;source:string;error_code:string|null;message_th:string;request_id:string|null;page_path:string|null;http_status:number|null;safe_context:Record<string,string|boolean>|null;category?:'authentication'|'authorization'|'database'|'worker'|'frontend'|'application';priority?:'context'|'review'|'urgent'};
export type ErrorFilters={view?:'all'|'attention'|'authentication';severity?:string;source?:string;error_code?:string;from?:string;to?:string;cursor?:string;page?:number};
export type ErrorListPage={items:SystemErrorRecord[];next_cursor:string|null;total_items:number;total_pages:number;page:number;page_size:number};
type SyncStationHealth={
 station:'center'|'arm'|'boom'; worker:'processing'|'ready'|'offline'; connection:'unavailable'|'unknown'|'stale'|'reachable';
 lastAttempt:string|null; lastSuccess:string|null; nextAttempt:string|null; caughtUp:boolean|null;
 freshness:'disabled'|'unknown'|'error'|'stale'|'catching-up'|'fresh'; retryCount:number; quarantine:number;
 phase?:'historical'|'awaiting-evidence'|'incremental'|'caught-up'|'unknown';
 mappingProposals:number; coverage:{verified:number;total:number};
};
export type SystemHealthOverview={total:number;attention:number;routine_auth:number;critical:number;checked_at:string;services:{backend:'responding'|'unknown';database:'responding'|'unknown';worker:'ready'|'not_ready'|'unknown'};sample_size:number;patterns:{error_code:string;source:string;path:string|null;count:number;category:string;priority:'context'|'review'|'urgent'}[];
 factorySync?:{source:'synthetic'|'factory'|'disabled';fixture?:boolean;stations:SyncStationHealth[]}};
export class ReportError extends Error {constructor(public readonly status:number,public readonly code:string){super('ไม่สามารถโหลดรายงาน System Errors ได้ กรุณาลองอีกครั้ง');}}
export async function getAdminReport<T>(path:string,params?:Record<string,string>,signal?:AbortSignal):Promise<T>{
 const query=new URLSearchParams(params),url=path+(query.size?'?'+query:'');
 const send=()=>fetch(url,{credentials:'same-origin',cache:'no-store',signal});
 let response=await send();
 if(response.status===401){
  if(signal?.aborted)throw signal.reason;
  const current=await accountService.currentSession();
  if(signal?.aborted)throw signal.reason;
  if(!current)throw new ApiError(401,'UNAUTHENTICATED');
  response=await send();
 }
 if(!response.ok){if(response.status===401)throw new ApiError(401,'UNAUTHENTICATED');const payload:unknown=await response.json().catch(()=>null);let code='UNKNOWN';if(payload && typeof payload==='object' && 'error' in payload && payload.error && typeof payload.error==='object' && 'code' in payload.error && typeof payload.error.code==='string')code=payload.error.code;throw new ReportError(response.status,code);}
 const envelope=await response.json() as {data:T};return envelope.data;
}
const base='/api/v1/admin/system-errors';
export const systemErrorService={
 list:(filters:ErrorFilters,signal:AbortSignal)=>getAdminReport<ErrorListPage>(base,Object.fromEntries(
  Object.entries(filters).filter((entry):entry is [string,string|number]=>typeof entry[1]==='string'||typeof entry[1]==='number')
   .filter(([,value])=>value!=='' && value!==undefined).map(([key,value])=>[key,String(value)])
 ),signal),
 detail:(id:string,signal:AbortSignal)=>getAdminReport<SystemErrorRecord>(base+'/'+encodeURIComponent(id),undefined,signal),
 overview:(signal:AbortSignal)=>getAdminReport<SystemHealthOverview>(base+'/overview',undefined,signal)
};
