import { pageLabels } from '../../lib/page-labels';
import { readPreference, writePreference, record, textValue, validDate } from '../../lib/ui-preferences';
import { useEffect,useState } from 'react';
import { AlertCircle,ArrowRight,RefreshCw,ShieldAlert,Activity,Database,Server,HardDrive } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { systemErrorService,type SystemErrorRecord,type ErrorFilters,type SystemHealthOverview } from './system-error-service';
import { SystemErrorDetail } from './SystemErrorDetail';
import { SystemErrorTable } from './SystemErrorTable';
import { SystemErrorSelect } from './SystemErrorSelect';
import { SystemErrorDatePicker } from './SystemErrorDatePicker';
import { SystemErrorPagination, SYSTEM_ERROR_PAGE_SIZE } from './SystemErrorPagination';
import './system-errors.css';

const severityOptions=[
 {value:'',label:'ทั้งหมด'}, {value:'warning',label:'เฝ้าระวัง (Warning)'},
 {value:'error',label:'ข้อผิดพลาด (Error)'},{value:'critical',label:'ร้ายแรง (Critical)'},
];
const sourceOptions=[
 {value:'',label:'ทั้งหมด'}, {value:'frontend',label:'หน้าเว็บ (Frontend)'},
 {value:'backend',label:'เซิร์ฟเวอร์ (Backend)'},{value:'database',label:'ฐานข้อมูล (Database)'},
 {value:'worker',label:'ตัวประมวลผล (Worker)'},
];
function cleanFilters(v:unknown):ErrorFilters {
 if(!record(v))return {};
 const severity=['warning','error','critical'].includes(String(v.severity))?String(v.severity):undefined;
 const source=['frontend','backend','database','worker'].includes(String(v.source))?String(v.source):undefined;
 const from=validDate(v.from)?v.from:undefined,to=validDate(v.to)?v.to:undefined;
 return {severity,source,error_code:textValue(v.error_code)||undefined,from,to:from&&to&&from>to?undefined:to};
}
export function SystemErrorsPage({onExpired,userId}:{onExpired:()=>void;userId?:string}){
 const [initial]=useState(()=>readPreference(userId,'system-errors',v=>{
  if(!record(v))return null;
  return {draft:cleanFilters(v.draft),filters:cleanFilters(v.filters),page:Number.isSafeInteger(v.page)&&Number(v.page)>0?Number(v.page):1,view:v.view==='all'||v.view==='authentication'?v.view:'attention'} as const;
 },{draft:{},filters:{},page:1,view:'attention' as const}));
 const [draft,setDraft]=useState<ErrorFilters>(initial.draft),[filters,setFilters]=useState<ErrorFilters>(initial.filters),[page,setPage]=useState(initial.page);
 const [view,setView]=useState<'all'|'attention'|'authentication'>(initial.view);
 const [overview,setOverview]=useState<SystemHealthOverview|null>(null),[overviewError,setOverviewError]=useState(false);
 const [items,setItems]=useState<SystemErrorRecord[]>([]),[total,setTotal]=useState(0),[totalPages,setTotalPages]=useState(1);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<SystemErrorRecord|null>(null),[reload,setReload]=useState(0),[busy,setBusy]=useState(true),[failure,setFailure]=useState('');
 useEffect(()=>{writePreference(userId,'system-errors',{draft,filters,page,view});},[userId,draft,filters,page,view]);
 useEffect(()=>{
  const controller=new AbortController();
  setBusy(true);setFailure('');
  void systemErrorService.list({...filters,view,page},controller.signal).then(data=>{
   if (controller.signal.aborted)return;
   if (data.page_size!==SYSTEM_ERROR_PAGE_SIZE || !Number.isInteger(data.total_items) || !Number.isInteger(data.total_pages) || !Number.isInteger(data.page)) {
    throw new Error('Unexpected System Errors pagination response');
   }
   setItems(data.items);setTotal(data.total_items);setTotalPages(data.total_pages);
   if(data.page!==page)setPage(data.page);
  }).catch(error=>{
   if(controller.signal.aborted)return;
   if(error instanceof ApiError&&error.status===401)onExpired();
   else setFailure('ไม่สามารถอ่านรายงานได้ โปรดลองอีกครั้ง');
  }).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[page,filters,view,reload,onExpired]);
 useEffect(()=>{
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let synthetic=false;
  setOverviewError(false);setOverview(null);
  const refresh=()=>void systemErrorService.overview(controller.signal).then(data=>{
    if(controller.signal.aborted)return;
    synthetic=data.factorySync?.source==='synthetic'||data.factorySync?.source==='factory';
    setOverview(data);setOverviewError(false);
   })
   .catch(error=>{
    if(controller.signal.aborted)return;
    setOverview(null);setOverviewError(true);
    if(error instanceof ApiError && error.status===401)onExpired();
   }).finally(()=>{if(synthetic&&!controller.signal.aborted)timer=setTimeout(refresh,15000);});
  refresh();
  return()=>{controller.abort();clearTimeout(timer);};
 },[reload,onExpired]);
 useEffect(()=>{
  if(!selected){setDetail(null);return;}
  const controller=new AbortController();
  void systemErrorService.detail(selected,controller.signal).then(setDetail).catch(error=>{
   if(controller.signal.aborted)return;
   if(error instanceof ApiError&&error.status===401)onExpired();
   else setFailure('ไม่สามารถโหลดรายละเอียดได้');
  });
  return()=>controller.abort();
 },[selected,onExpired]);
 function switchView(next:'all'|'attention'|'authentication'){setView(next);setPage(1);setSelected(null);}
 function openPattern(error_code:string,source:string){
  const updated={...filters,error_code,source};
  setDraft(updated);setFilters(updated);setView('all');setPage(1);setSelected(null);
 }
 function apply(){setPage(1);setSelected(null);setFilters({...draft});setReload(x=>x+1);}
 function clearFilters(){setDraft({});setFilters({});setPage(1);setSelected(null);setReload(x=>x+1);}
 function changePage(requested:number){if(busy || requested<1 || requested>totalPages || requested===page)return;setSelected(null);setPage(requested);}
 const update=(field:keyof ErrorFilters,value:string)=>setDraft(previous=>({...previous,[field]:value||undefined}));
 const updateDate=(field:'from'|'to',value:string)=>setDraft(previous=>{
  if(field==='from' && previous.to && value && value>previous.to)return {...previous,from:value,to:undefined};
  return {...previous,[field]:value||undefined};
 });
 return <main className="content system-errors-page">
  <div className="system-errors-heading"><div><span className="eyebrow">OPERATIONS / SYSTEM HEALTH</span><h1>{pageLabels['system-errors']}</h1><p className="muted">ขณะนี้แสดงบันทึกข้อผิดพลาดและเหตุการณ์ทางเทคนิคสำหรับ Admin · อ่านอย่างเดียว · แสดงข้อมูลที่ผ่านการจำกัดความอ่อนไหว</p></div><div className="system-errors-symbol"><ShieldAlert size={30}/></div></div>
  <section className="system-health-summary" aria-label="ภาพรวมสุขภาพระบบ">
   <div className="system-health-statusline"><Activity size={17}/><strong>ภาพรวมจากหลักฐานที่ตรวจสอบได้</strong><span>{overview ? 'ตรวจล่าสุด '+new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short'}).format(new Date(overview.checked_at)) : 'กำลังรอผลตรวจบริการ'}</span></div>
   {overviewError && <p className="system-health-unavailable" role="status">ไม่สามารถตรวจสถานะบริการและสรุปประวัติได้ในขณะนี้</p>}
   <div className="system-health-cards">
    <div className="system-health-card"><Server size={20}/><span>Backend API</span><strong>{overview?.services.backend==='responding'?'ตอบสนอง':'ยังยืนยันไม่ได้'}</strong></div>
    <div className="system-health-card"><Database size={20}/><span>PostgreSQL</span><strong>{overview?.services.database==='responding'?'อ่านข้อมูลได้':'ยังยืนยันไม่ได้'}</strong></div>
    <div className="system-health-card"><HardDrive size={20}/><span>Import Worker</span><strong>{overview?.services.worker==='ready'?'พร้อมรับงาน (ยืนยัน Lock)':overview?.services.worker==='not_ready'?'ไม่พบ Worker พร้อมรับงาน':'ยังยืนยันไม่ได้'}</strong></div>
    <div className="system-health-card"><ShieldAlert size={20}/><span>ประวัติที่ควรตรวจสอบ</span><strong>{overview?overview.attention.toLocaleString('th-TH'):'—'}</strong></div>
    <div className="system-health-card"><AlertCircle size={20}/><span>Critical ในประวัติ</span><strong>{overview?overview.critical.toLocaleString('th-TH'):'—'}</strong></div>
   </div>
   <p className="system-health-note">จำนวนเป็นประวัติสะสม ไม่ยืนยันว่าเหตุการณ์ยังดำเนินอยู่ · สถานะ Worker ตรวจจาก Leader + Readiness Lock ของ PostgreSQL ไม่ใช่การรับรองว่าทุก Import สำเร็จ · เวลาบันทึกก่อนการแก้ Prisma UTC อาจคลาดเคลื่อน 7 ชั่วโมง · ไม่ปรับประวัติย้อนหลังโดยอัตโนมัติ</p>
   {overview?.factorySync&&<section aria-label="สถานะการซิงค์">
    <h3>{overview.factorySync.source==='synthetic'?'การซิงค์ข้อมูลสังเคราะห์':overview.factorySync.source==='factory'?'สถานะการซิงค์ Factory'+(overview.factorySync.fixture?' · ข้อมูลทดสอบแยก (ไม่ใช่ Live)':''):'ปิดการซิงค์ Factory'}</h3>
    <div className="system-health-cards">{overview.factorySync.stations.map(station=>{
     const time=(value:string|null)=>value?new Date(value).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'}):'—';
     return <article key={station.station} className="system-health-card">
      <strong>{station.station.toUpperCase()}</strong>
      <span>Sync Worker · {station.worker}</span><span>การเชื่อมต่อ · {station.connection}</span>
      <span>ข้อมูลล่าสุด · {station.freshness}</span>
      <span>Runtime phase · {station.phase??'unknown'}</span><span>Catch-up · {station.caughtUp===null?'ไม่ทราบ':station.caughtUp?'ตามทัน':'กำลังตามข้อมูล'}</span>
      <span>ซิงค์สำเร็จ · {time(station.lastSuccess)}</span><span>พยายามล่าสุด · {time(station.lastAttempt)}</span>
      <span>รอบถัดไปโดยประมาณ · {time(station.nextAttempt)}</span><span>Retry · {station.retryCount}</span>
      <span>Quarantine · {station.quarantine}</span><span>Mapping proposals · {station.mappingProposals}</span>
      <span>Mapping coverage · {station.coverage.verified}/{station.coverage.total}</span>
     </article>;
    })}</div>
   </section>}
   {!!overview?.patterns?.length && <div className="system-health-patterns">
    <h3>รูปแบบเหตุการณ์ที่พบซ้ำ <small>จาก {overview.sample_size} รายการล่าสุด ไม่ใช่จำนวนทั้งฐานข้อมูล</small></h3>
    <div className="system-health-pattern-list">{overview.patterns.map(pattern=><div className="system-health-pattern" key={pattern.error_code+pattern.source+(pattern.path??'')}>
     <div><strong>{pattern.error_code}</strong><span>{pattern.source} · {pattern.path??'ไม่ระบุเส้นทาง'}</span></div>
     <span className="system-health-pattern-count">{pattern.count} ครั้ง</span>
     <button type="button" onClick={()=>openPattern(pattern.error_code,pattern.source)} aria-label={'ค้นหาตามรหัส '+pattern.error_code}>ค้นหาตามรหัส</button>
    </div>)}</div>
   </div>}
  </section>
  <section className="system-errors-panel" aria-label="ตัวกรองบันทึกข้อผิดพลาด"><div className="system-errors-panel-title"><span>01 / ค้นหาข้อมูล</span><button className="secondary button" type="button" onClick={()=>{setReload(v=>v+1);setSelected(null);}}><RefreshCw size={15}/> รีเฟรช</button></div>
   <form className="system-errors-filters" onSubmit={event=>{event.preventDefault();apply();}}>
    <SystemErrorSelect label="ระดับความรุนแรง" value={draft.severity??''} options={severityOptions} onChange={value=>update('severity',value)}/>
    <SystemErrorSelect label="แหล่งที่มา" value={draft.source??''} options={sourceOptions} onChange={value=>update('source',value)}/>
    <label className="system-filter-field">รหัสข้อผิดพลาด<input value={draft.error_code??''} onChange={e=>update('error_code',e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g,'').slice(0,70))} placeholder="เช่น INTERNAL_ERROR"/></label>
    <SystemErrorDatePicker label="จากวันที่" value={draft.from??''} onChange={value=>updateDate('from',value)}/>
    <SystemErrorDatePicker label="ถึงวันที่" value={draft.to??''} min={draft.from} onChange={value=>updateDate('to',value)}/>
    <button className="primary button" type="submit">ค้นหา <ArrowRight size={16}/></button>
    <button className="secondary button system-errors-clear" type="button" onClick={clearFilters}>ล้างตัวเลือก</button>
   </form>
  </section>
  <section className="system-errors-panel" aria-label="รายการข้อผิดพลาด" id="system-error-results">
   <nav className="system-health-views" aria-label="มุมมองเหตุการณ์">
    {([{id:'attention',label:'ควรตรวจสอบ'},{id:'all',label:'ประวัติทั้งหมด'},{id:'authentication',label:'Authentication'}] as const).map(option=><button type="button" key={option.id} className={view===option.id?'active':''} aria-pressed={view===option.id} onClick={()=>switchView(option.id)}>{option.label}</button>)}
   </nav>
   <div className="system-errors-panel-title"><span>02 / ผลลัพธ์</span><span className="muted" aria-live="polite">{busy?'กำลังโหลด':total+' รายการทั้งหมด · '+SYSTEM_ERROR_PAGE_SIZE+' รายการต่อหน้า'}</span></div>
   {failure&&<p className="error" role="alert">{failure}</p>}
   {busy?<div className="system-errors-state" role="status">กำลังดึงข้อมูล…</div>:!items.length?<div className="system-errors-state"><AlertCircle size={24}/><p>ไม่มีรายการตามเงื่อนไขที่เลือก</p></div>:<SystemErrorTable items={items} onOpen={setSelected}/>}
   {!busy && total>0 && <SystemErrorPagination page={page} totalPages={totalPages} totalItems={total} busy={busy} onPage={changePage}/>}
  </section>
  {selected&&<div className="system-error-detail-shade" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null);}}><SystemErrorDetail key={selected} record={detail?.error_log_id===selected?detail:null} onClose={()=>setSelected(null)}/></div>}
 </main>;
}
