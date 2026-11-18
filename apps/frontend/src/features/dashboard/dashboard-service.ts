import { accountService, ApiError } from '../../lib/account-service';
import { reportClientError } from '../../lib/client-telemetry';
import type { DashboardResult, RangeResult, CalendarDay, PeriodAvailability, Point, Section, SectionId } from './dashboard-types';
import type { LiveSnapshot } from '../live/live-types';
import type { DistributionGroupOption, DistributionSnapshot } from '../process-capability/distribution-types';
export class DashboardError extends Error {
 constructor(public readonly status:number, public readonly code:string, public readonly requestId:string | null, message:string) { super(message); }
}
export function createDashboardService(fetcher:typeof fetch=fetch) {
 async function get<T>(endpoint:string, query:Record<string,string>, signal:AbortSignal):Promise<T> {
  const params=new URLSearchParams(query); const url=`/api/v1/dashboard/${endpoint}${params.size ? `?${params}` : ''}`;
  async function send() { return fetcher(url,{credentials:'same-origin',cache:'no-store',signal}); }
  let response=await send();
  if(response.status===401) {
   // A timed-out/unmounted Live poll must not trigger stale session recovery or a second request.
   if(signal.aborted) throw signal.reason ?? new DOMException('Aborted','AbortError');
   const session=await accountService.currentSession();
   if(signal.aborted) throw signal.reason ?? new DOMException('Aborted','AbortError');
   if(!session) throw new ApiError(401,'UNAUTHENTICATED');
   response=await send();
  }
  if(!response.ok) {
   const body: {error?:{code?:string;message_th?:string};request_id?:string} = await response.json().catch(()=>({}));
   if(response.status===401) throw new ApiError(401,'UNAUTHENTICATED');
   if(response.status>=500) reportClientError('CLIENT_API_FAILURE','dashboard');
   throw new DashboardError(response.status,body.error?.code ?? 'UNKNOWN',body.request_id ?? null,body.error?.message_th ?? 'ไม่สามารถโหลดข้อมูลได้ กรุณาลองอีกครั้ง');
  }
  const envelope=await response.json() as {data:T}; return envelope.data;
 }
 return {
  sections:async(signal:AbortSignal)=>(await get<{sections:Section[]}>('sections',{},signal)).sections,
  live:(section:'center'|'arm',signal:AbortSignal)=>get<LiveSnapshot>('live',{section},signal),
  dates:async(section:SectionId,signal:AbortSignal)=>(await get<{dates:string[]}>('available-dates',{section},signal)).dates,
  availableMonths:async(section:SectionId,signal:AbortSignal)=>(await get<{months:string[]}>('available-months',{section},signal)).months,
  calendarMonth:async(section:SectionId,month:string,signal:AbortSignal)=>(await get<{days:CalendarDay[]}>('calendar-month',{section,month},signal)).days,
  periodAvailability:(section:SectionId,from:string,to:string,signal:AbortSignal)=>get<PeriodAvailability>('period-availability',{section,from,to},signal),
  models:async(section:SectionId,date:string,signal:AbortSignal)=>(await get<{models:string[]}>('models',{section,date},signal)).models,
  distributionGroups:async(section:'center'|'arm',signal:AbortSignal)=>(await get<{groups:DistributionGroupOption[]}>('distribution-groups',{section},signal)).groups,
  distributionModels:async(section:'center'|'arm',signal:AbortSignal)=>(await get<{models:string[]}>('distribution-models',{section},signal)).models,
  distribution:(section:'center'|'arm',model:string,signal:AbortSignal)=>get<DistributionSnapshot>('distribution',{section,model},signal),
  points:async(section:SectionId,signal:AbortSignal)=>(await get<{points:Point[]}>('points',{section},signal)).points,
  result:(section:SectionId,date:string,model:string,point_id:string,signal:AbortSignal)=>get<DashboardResult>('result',{section,date,model,point_id},signal),
  modelsRange:async(section:SectionId,from:string,to:string,signal:AbortSignal)=>(await get<{models:string[]}>('models-range',{section,from,to},signal)).models,
  rangeResult:(section:SectionId,from:string,to:string,model:string,point_id:string,signal:AbortSignal)=>get<RangeResult>('range-result',{section,from,to,model,point_id},signal),
 };
}
export const dashboardService=createDashboardService();
