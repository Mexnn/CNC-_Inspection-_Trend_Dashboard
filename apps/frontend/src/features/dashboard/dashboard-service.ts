import { accountService, ApiError } from '../../lib/account-service';
import { reportClientError } from '../../lib/client-telemetry';
import type { DashboardFreshness, DashboardSourceMetadata, WebsiteSourceStatus, DashboardResult, RangeResult, CalendarDay, PeriodAvailability, Point, Section, SectionId } from './dashboard-types';
import type { LiveSnapshot } from '../live/live-types';
import type { DistributionGroupOption, DistributionSnapshot } from '../process-capability/distribution-types';
export class DashboardError extends Error {
 constructor(public readonly status:number, public readonly code:string, public readonly requestId:string | null, message:string) { super(message); }
}
export function createDashboardService(fetcher:typeof fetch=fetch) {
 const retryAt = new Map<string, number>();
 async function get<T extends object>(endpoint:string, query:Record<string,string>, signal:AbortSignal):Promise<T> {
  const params=new URLSearchParams(query); const url=`/api/v1/dashboard/${endpoint}${params.size ? `?${params}` : ''}`;
  const retryKey=JSON.stringify([accountService.sessionEpoch?.(),url]);
  if(signal.aborted) throw signal.reason;
  if((retryAt.get(retryKey) ?? 0)>Date.now())
   throw new DashboardError(429,'DASHBOARD_BUSY',null,'ระบบกำลังอ่านข้อมูลจำนวนมาก กรุณาลองใหม่');
  retryAt.delete(retryKey);
  async function send() { return fetcher(url,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(10_000)])}); }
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
   if(response.status===429 && body.error?.code==='DASHBOARD_BUSY' && !signal.aborted) {
    const seconds=Math.min(60,Math.max(1,Number(response.headers.get('Retry-After'))||2));
    if(retryAt.size>=128)retryAt.delete(retryAt.keys().next().value!);
    retryAt.set(retryKey,Date.now()+seconds*1000);
   }
   if(response.status>=500&&body.error?.code!=='DASHBOARD_DATA_UNAVAILABLE') reportClientError('CLIENT_API_FAILURE','dashboard');
   throw new DashboardError(response.status,body.error?.code ?? 'UNKNOWN',body.request_id ?? null,body.error?.message_th ?? 'ไม่สามารถโหลดข้อมูลได้ กรุณาลองอีกครั้ง');
  }
  const envelope=await response.json() as {data:T;meta?:DashboardSourceMetadata & {factory_snapshot_source?:unknown}};
  if(query.choice_encoding && 'kind' in envelope.data && envelope.data.kind==='choice' &&
     (!('choice_encoding' in envelope.data) || envelope.data.choice_encoding!==query.choice_encoding))
   throw new DashboardError(409,'CHOICE_ENCODING_MISMATCH',null,'รุ่นข้อมูลผลการตรวจไม่ตรงกับ Dashboard');
  const website=envelope.meta?.factory_snapshot_source;
  if((endpoint==='result'||endpoint==='range-result')&&website&&typeof website==='object'&&'website_local' in website){
   const status=website as Partial<WebsiteSourceStatus>;
   if(status.website_local!==true||status.station!==query.section||!('section' in envelope.data)||envelope.data.section!==query.section||
      status.freshness!=='unknown'||(status.phase!=='awaiting-evidence'&&status.phase!=='historical'&&status.phase!=='unknown')||
      typeof status.displayed!=='number'||!Number.isSafeInteger(status.displayed)||status.displayed<0||
      typeof status.quarantined!=='number'||!Number.isSafeInteger(status.quarantined)||status.quarantined<0||
      !(status.captured_at===null||(typeof status.captured_at==='string'&&Number.isFinite(Date.parse(status.captured_at)))))
    throw new DashboardError(409,'WEBSITE_SOURCE_SCOPE',null,'ไม่สามารถยืนยันแหล่งข้อมูล Website ของ Section ที่เลือกได้');
   return {...envelope.data,website_source:{station:status.station,website_local:true,displayed:status.displayed,
    captured_at:status.captured_at,quarantined:status.quarantined,freshness:status.freshness,phase:status.phase}};
  }
  const center=envelope.meta?.center_source;
  if(query.section==='center'&&center&&typeof center.stale==='boolean'&&
    Number.isSafeInteger(center.generation)&&center.generation>0&&
    typeof center.captured_at==='string'&&Number.isFinite(Date.parse(center.captured_at))){
   return {...envelope.data,center_source:center};
  }
  const source=envelope.meta?.boom_source;
  if(query.section==='boom'&&source&&(source.state==='fresh'||source.state==='stale')&&
     typeof source.sourceAt==='string'&&Number.isFinite(Date.parse(source.sourceAt))){
   return {...envelope.data,boom_source:source};
  }
  return envelope.data;
 }
 return {
  freshness:async(signal:AbortSignal)=>{
   const data=await get<DashboardFreshness>('freshness',{},signal);
   if((data?.status==='partial'||data?.status==='outdated')&&typeof data.version==='string'&&/^[a-f0-9]{64}$/.test(data.version)&&
      (data.last_confirmed_at===null||typeof data.last_confirmed_at==='string'&&Number.isFinite(Date.parse(data.last_confirmed_at))))return data;
   if(data?.status==='confirmed'&&typeof data.version==='string'&&/^[a-f0-9]{64}$/.test(data.version)&&
      typeof data.last_confirmed_at==='string'&&Number.isFinite(Date.parse(data.last_confirmed_at)))return data;
   if((data?.status==='stale'||data?.status==='unavailable')&&data.version===null&&data.last_confirmed_at===null)return data;
   throw new DashboardError(503,'DASHBOARD_FRESHNESS_INVALID',null,'ตรวจสอบสถานะอัปเดตไม่ได้');
  },
  sections:async(signal:AbortSignal)=>(await get<{sections:Section[]}>('sections',{scope:'core'},signal)).sections,
  live:(section:SectionId,signal:AbortSignal)=>get<LiveSnapshot>('live',{section},signal),
  dates:async(section:SectionId,signal:AbortSignal)=>(await get<{dates:string[]}>('available-dates',{section},signal)).dates,
  availableMonths:async(section:SectionId,signal:AbortSignal)=>(await get<{months:string[]}>('available-months',{section},signal)).months,
  calendarMonth:async(section:SectionId,month:string,signal:AbortSignal)=>(await get<{days:CalendarDay[]}>('calendar-month',{section,month},signal)).days,
  periodAvailability:(section:SectionId,from:string,to:string,signal:AbortSignal)=>get<PeriodAvailability>('period-availability',{section,from,to},signal),
  models:async(section:SectionId,date:string,signal:AbortSignal)=>(await get<{models:string[]}>('models',{section,date},signal)).models,
  distributionGroups:async(section:SectionId,signal:AbortSignal)=>(await get<{groups:DistributionGroupOption[]}>('distribution-groups',{section},signal)).groups,
  distributionModels:async(section:SectionId,signal:AbortSignal)=>(await get<{models:string[]}>('distribution-models',{section},signal)).models,
  distribution:(section:SectionId,model:string,signal:AbortSignal,range?:{from:string;to:string})=>get<DistributionSnapshot>('distribution',{section,model,latest_part:'1',...range},signal),
  points:async(section:SectionId,signal:AbortSignal)=>(await get<{points:Point[]}>('points',{section},signal)).points,
  result:(section:SectionId,date:string,model:string,point_id:string,signal:AbortSignal)=>get<DashboardResult>('result',{section,date,model,point_id,choice_encoding:'one-ok-v2'},signal),
  modelsRange:async(section:SectionId,from:string,to:string,signal:AbortSignal)=>(await get<{models:string[]}>('models-range',{section,from,to},signal)).models,
  rangeResult:(section:SectionId,from:string,to:string,model:string,point_id:string,signal:AbortSignal)=>get<RangeResult>('range-result',{section,from,to,model,point_id,choice_encoding:'one-ok-v2'},signal),
 };
}
export const dashboardService=createDashboardService();
