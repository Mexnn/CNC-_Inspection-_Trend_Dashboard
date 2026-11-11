import { useEffect,useState } from 'react';
import { AlertCircle,ArrowRight,RefreshCw,ShieldAlert } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { systemErrorService,type SystemErrorRecord,type ErrorFilters } from './system-error-service';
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
export function SystemErrorsPage({onExpired}:{onExpired:()=>void}){
 const [draft,setDraft]=useState<ErrorFilters>({}),[filters,setFilters]=useState<ErrorFilters>({}),[page,setPage]=useState(1);
 const [items,setItems]=useState<SystemErrorRecord[]>([]),[total,setTotal]=useState(0),[totalPages,setTotalPages]=useState(1);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<SystemErrorRecord|null>(null),[reload,setReload]=useState(0),[busy,setBusy]=useState(true),[failure,setFailure]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  setBusy(true);setFailure('');
  void systemErrorService.list({...filters,page},controller.signal).then(data=>{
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
 },[page,filters,reload,onExpired]);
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
 function apply(){setPage(1);setSelected(null);setFilters({...draft});setReload(x=>x+1);}
 function clearFilters(){setDraft({});setFilters({});setPage(1);setSelected(null);setReload(x=>x+1);}
 function changePage(requested:number){if(busy || requested<1 || requested>totalPages || requested===page)return;setSelected(null);setPage(requested);}
 const update=(field:keyof ErrorFilters,value:string)=>setDraft(previous=>({...previous,[field]:value||undefined}));
 const updateDate=(field:'from'|'to',value:string)=>setDraft(previous=>{
  if(field==='from' && previous.to && value && value>previous.to)return {...previous,from:value,to:undefined};
  return {...previous,[field]:value||undefined};
 });
 return <main className="content system-errors-page">
  <div className="system-errors-heading"><div><span className="eyebrow">OPERATIONS / SYSTEM HEALTH</span><h1>บันทึกข้อผิดพลาดระบบ</h1><p className="muted">ค้นหาเหตุการณ์ทางเทคนิคสำหรับ Admin · อ่านอย่างเดียว · แสดงข้อมูลที่ผ่านการจำกัดความอ่อนไหว</p></div><div className="system-errors-symbol"><ShieldAlert size={30}/></div></div>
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
   <div className="system-errors-panel-title"><span>02 / ผลลัพธ์</span><span className="muted" aria-live="polite">{busy?'กำลังโหลด':total+' รายการทั้งหมด · '+SYSTEM_ERROR_PAGE_SIZE+' รายการต่อหน้า'}</span></div>
   {failure&&<p className="error" role="alert">{failure}</p>}
   {busy?<div className="system-errors-state" role="status">กำลังดึงข้อมูล…</div>:!items.length?<div className="system-errors-state"><AlertCircle size={24}/><p>ไม่มีรายการตามเงื่อนไขที่เลือก</p></div>:<SystemErrorTable items={items} onOpen={setSelected}/>}
   {!busy && total>0 && <SystemErrorPagination page={page} totalPages={totalPages} totalItems={total} busy={busy} onPage={changePage}/>}
  </section>
  {selected&&<div className="system-error-detail-shade" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null);}}><SystemErrorDetail key={selected} record={detail?.error_log_id===selected?detail:null} onClose={()=>setSelected(null)}/></div>}
 </main>;
}
