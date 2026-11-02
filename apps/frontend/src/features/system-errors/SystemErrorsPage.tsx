import { useEffect,useState } from 'react';
import { AlertCircle,ArrowRight,ChevronLeft,ChevronRight,RefreshCw,ShieldAlert } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { systemErrorService,type SystemErrorRecord,type ErrorFilters } from './system-error-service';
import './system-errors.css';
const thaiTime=(value:string)=>new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
const defaults:ErrorFilters={};
export function SystemErrorsPage({onExpired}:{onExpired:()=>void}){
 const [draft,setDraft]=useState<ErrorFilters>(defaults),[filters,setFilters]=useState<ErrorFilters>(defaults),[cursor,setCursor]=useState('');
 const [history,setHistory]=useState<string[]>([]),[items,setItems]=useState<SystemErrorRecord[]>([]),[next,setNext]=useState<string|null>(null);
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<SystemErrorRecord|null>(null),[reload,setReload]=useState(0),[busy,setBusy]=useState(true),[failure,setFailure]=useState('');
 useEffect(()=>{const controller=new AbortController();setBusy(true);setFailure('');
  void systemErrorService.list({...filters,cursor:cursor||undefined},controller.signal).then(data=>{setItems(data.items);setNext(data.next_cursor);}).catch(error=>{if(controller.signal.aborted)return;if(error instanceof ApiError&&error.status===401)onExpired();else setFailure('ไม่สามารถอ่านรายงานได้ โปรดลองอีกครั้ง');}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[cursor,filters,reload,onExpired]);
 useEffect(()=>{if(!selected){setDetail(null);return;}const controller=new AbortController();void systemErrorService.detail(selected,controller.signal).then(setDetail).catch(error=>{if(controller.signal.aborted)return;if(error instanceof ApiError&&error.status===401)onExpired();else setFailure('ไม่สามารถโหลดรายละเอียดได้');});return()=>controller.abort();},[selected,onExpired]);
 function apply(){setHistory([]);setCursor('');setSelected(null);setFilters({...draft});setReload(x=>x+1);}
 function clearFilters(){setDraft({});setFilters({});setHistory([]);setCursor('');setSelected(null);setReload(x=>x+1);}
 function nextPage(){if(!next)return;setHistory(previous=>[...previous,cursor]);setCursor(next);setSelected(null);}
 function previousPage(){if(!history.length)return;setCursor(history.at(-1)??'');setHistory(previous=>previous.slice(0,-1));setSelected(null);}
 const update=(field:keyof ErrorFilters,value:string)=>setDraft(previous=>({...previous,[field]:value||undefined}));
 return <main className="content system-errors-page">
  <div className="system-errors-heading"><div><span className="eyebrow">OPERATIONS / SYSTEM HEALTH</span><h1>บันทึกข้อผิดพลาดระบบ</h1><p className="muted">ค้นหาเหตุการณ์ทางเทคนิคสำหรับ Admin · อ่านอย่างเดียว · แสดงข้อมูลที่ผ่านการจำกัดความอ่อนไหว</p></div><div className="system-errors-symbol"><ShieldAlert size={30}/></div></div>
  <section className="system-errors-panel" aria-label="ตัวกรองบันทึกข้อผิดพลาด"><div className="system-errors-panel-title"><span>01 / ค้นหาข้อมูล</span><button className="secondary button" type="button" onClick={()=>{setReload(v=>v+1);setSelected(null);}}><RefreshCw size={15}/> รีเฟรช</button></div>
   <form className="system-errors-filters" onSubmit={event=>{event.preventDefault();apply();}}>
    <label>ระดับความรุนแรง<select value={draft.severity??''} onChange={e=>update('severity',e.target.value)}><option value="">ทั้งหมด</option><option value="warning">Warning</option><option value="error">Error</option><option value="critical">Critical</option></select></label>
    <label>แหล่งที่มา<select value={draft.source??''} onChange={e=>update('source',e.target.value)}><option value="">ทั้งหมด</option><option value="frontend">Frontend</option><option value="backend">Backend</option><option value="database">Database</option><option value="worker">Worker</option></select></label>
    <label>รหัสข้อผิดพลาด<input value={draft.error_code??''} onChange={e=>update('error_code',e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g,'').slice(0,70))} placeholder="เช่น INTERNAL_ERROR"/></label>
    <label>จากวันที่<input type="date" value={draft.from??''} onChange={e=>update('from',e.target.value)}/></label>
    <label>ถึงวันที่<input type="date" value={draft.to??''} onChange={e=>update('to',e.target.value)} min={draft.from}/></label>
    <button className="primary button" type="submit">ค้นหา <ArrowRight size={16}/></button>
    <button className="secondary button system-errors-clear" type="button" onClick={clearFilters}>ล้างตัวเลือก</button>
   </form></section>
  <section className="system-errors-panel" aria-label="รายการข้อผิดพลาด"><div className="system-errors-panel-title"><span>02 / ผลลัพธ์</span><span className="muted">{busy?'กำลังโหลด':items.length+' รายการในหน้านี้'}</span></div>
   {failure&&<p className="error" role="alert">{failure}</p>}
   {busy?<div className="system-errors-state" role="status">กำลังดึงข้อมูล…</div>:!items.length?<div className="system-errors-state"><AlertCircle size={24}/><p>ไม่มีรายการตามเงื่อนไขที่เลือก</p></div>:<div className="table-wrap system-errors-table-wrap"><table className="system-errors-table"><thead><tr><th>วันที่และเวลา</th><th>ระดับ</th><th>แหล่งที่มา</th><th>รหัสเหตุการณ์</th><th>Request ID</th><th>รายละเอียด</th></tr></thead><tbody>{items.map(item=><tr key={item.error_log_id}><td>{thaiTime(item.occurred_at)}</td><td><span className={'system-severity '+item.severity}>{item.severity}</span></td><td>{item.source}</td><td><code>{item.error_code??'—'}</code></td><td><code>{item.request_id??'—'}</code></td><td><button className="text-button" onClick={()=>setSelected(item.error_log_id)} type="button">เปิดดู <ChevronRight size={15}/></button></td></tr>)}</tbody></table></div>}
   <div className="system-errors-pages"><button type="button" className="button secondary" onClick={previousPage} disabled={!history.length||busy}><ChevronLeft size={15}/> ก่อนหน้า</button><span>หน้า {history.length+1}</span><button type="button" className="button secondary" onClick={nextPage} disabled={!next||busy}>ถัดไป <ChevronRight size={15}/></button></div>
  </section>
  {selected&&<div className="system-error-detail-shade" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null);}}><section className="system-error-detail" role="dialog" aria-modal="true" aria-label="รายละเอียดข้อผิดพลาด"><div className="system-errors-panel-title"><strong>รายละเอียดเหตุการณ์</strong><button className="button secondary" onClick={()=>setSelected(null)} type="button">ปิด</button></div>{detail?<dl>{Object.entries({เลขอ้างอิง:detail.error_log_id,เวลา:thaiTime(detail.occurred_at),ระดับ:detail.severity,แหล่งที่มา:detail.source,'Error Code':detail.error_code??'—','Request ID':detail.request_id??'—',เส้นทาง:detail.page_path??'—','HTTP Status':detail.http_status?.toString()??'—',คำอธิบาย:detail.message_th}).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>:<p>กำลังโหลดรายละเอียด…</p>}{detail?.safe_context&&<pre>{JSON.stringify(detail.safe_context,null,2)}</pre>}</section></div>}
 </main>;
}
