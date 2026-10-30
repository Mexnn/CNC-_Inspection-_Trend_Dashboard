import { accountService, ApiError } from '../../lib/account-service';
import type { Batch, ErrorPage, Pagination, Preview } from './user-import-types';
export class ImportError extends Error {constructor(public readonly status:number,public readonly code:string,public readonly requestId:string|null,message:string,public readonly batch?:Batch){super(message);}}
const base='/api/v1/admin/user-import';
export function createImportService(fetcher:typeof fetch=fetch,ensure:()=>Promise<boolean>=async()=>!!(await accountService.currentSession())){
 async function response(path:string,options:RequestInit={},retryRead=true):Promise<Response>{
  const send=()=>fetcher(path,{...options,credentials:'same-origin',cache:'no-store'});
  let result=await send();
  if(result.status===401 && retryRead){if(!await ensure())throw new ApiError(401,'UNAUTHENTICATED');result=await send();}
  if(!result.ok){const body:{error?:{code?:string;message_th?:string};request_id?:string;data?:{batch?:Batch}}=await result.json().catch(()=>({}));if(result.status===401)throw new ApiError(401,'UNAUTHENTICATED');throw new ImportError(result.status,body.error?.code??'UNKNOWN',body.request_id??null,body.error?.message_th??(body.error?.code==='IMPORT_WORKER_UNAVAILABLE'?'ตัวประมวลผลงานยังไม่พร้อม กรุณาลองใหม่ภายหลัง':'ไม่สามารถดำเนินการได้ กรุณาลองอีกครั้ง'),body.data?.batch);}
  return result;
 }
 async function get<T>(path:string):Promise<T>{const value=await (await response(`${base}${path}`)).json() as {data:T};return value.data;}
 async function post<T>(path:string,body?:FormData):Promise<T>{
  if(!await ensure())throw new ApiError(401,'UNAUTHENTICATED');
  const csrf=await (await response('/api/v1/auth/csrf')).json() as {csrfToken:string};
  const result=await response(`${base}${path}`,{method:'POST',headers:{'X-CSRF-Token':csrf.csrfToken},...(body?{body}:{})},false);
  return (await result.json() as {data:T}).data;
 }
 const id=(batchId:string)=>encodeURIComponent(batchId);
 return {
  template:async()=>await (await response(`${base}/template`)).blob(),
  upload:async(file:File)=>{const form=new FormData();form.append('file',file);return (await post<{batch:Batch}>('/batches',form)).batch;},
  history:(page:number)=>get<{batches:Batch[];pagination:Pagination}>(`/batches?page=${page}`),
  detail:async(batchId:string)=>(await get<{batch:Batch}>(`/batches/${id(batchId)}`)).batch,
  preview:(batchId:string,page:number)=>get<Preview>(`/batches/${id(batchId)}/preview?page=${page}`),
  errors:(batchId:string,page:number)=>get<ErrorPage>(`/batches/${id(batchId)}/errors?page=${page}`),
  cancel:async(batchId:string)=>(await post<{batch:Batch}>(`/batches/${id(batchId)}/cancel`)).batch,
  confirm:async(batchId:string)=>(await post<{batch:Batch}>(`/batches/${id(batchId)}/confirm`)).batch,
  activity:async(batchId:string)=>{await post(`/batches/${id(batchId)}/activity`);},
 };
}
export const importService=createImportService();
export function importErrorMessage(error:unknown):string {if(error instanceof ImportError)return `${error.message}${error.requestId?` (Request ID: ${error.requestId})`:''}`;if(error instanceof ApiError)return error.message;return 'ไม่สามารถติดต่อบริการได้ กรุณาตรวจสอบประวัติก่อนลองอีกครั้ง';}
