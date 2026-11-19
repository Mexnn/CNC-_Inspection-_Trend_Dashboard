import { usePreference } from '../../lib/ui-preferences';
import { useEffect, useState } from 'react';
import { ArrowLeft, History, LoaderCircle, RefreshCw } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { importErrorMessage, importService } from './user-import-service';
import { formatImportDate } from './user-import-date';
import { statusLabels, type Batch, type Pagination } from './user-import-types';
import { UserImportHistoryPagination } from './UserImportHistoryPagination';
import './user-import-history.css';

type Props={userId?:string;onOpen:(id:string)=>void;onBack:()=>void;onExpired:()=>void};

export function UserImportHistory({onOpen,onBack,onExpired,userId}:Props){
 const [page,setPage]=usePreference<number>(userId,'import-history-page',v=>Number.isSafeInteger(v)&&Number(v)>0?Number(v):null,1);
 const [batches,setBatches]=useState<Batch[]>([]);
 const [pagination,setPagination]=useState<Pagination|null>(null);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  setLoading(true);setError('');
  importService.history(page)
   .then(result=>{if(active){const bounded=Math.max(1,Math.min(page,result.pagination.total_pages));if(bounded!==page){setPage(bounded);return;}setBatches(result.batches);setPagination(result.pagination);}})
   .catch(e=>{if(active){if(e instanceof ApiError&&e.status===401)onExpired();else setError(importErrorMessage(e));}})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[page,retry,onExpired]);

 return <main className="content import-history-page" aria-labelledby="import-history-title">
  <header className="import-history-heading">
   <div className="import-history-heading-copy">
    <span className="eyebrow">ADMIN / USER IMPORT AUDIT</span>
    <h1 id="import-history-title">ประวัติการเพิ่มผู้ใช้</h1>
    <p className="muted">ติดตามผลการนำเข้ารายชื่อผู้ใช้ · เรียงจาก Batch 1 ไปจนถึง Batch ล่าสุด</p>
   </div>
   <div className="import-history-heading-actions">
    <span className="import-history-symbol" aria-hidden="true"><History size={30}/></span>
    <button type="button" className="button secondary import-history-back" onClick={onBack}>
     <ArrowLeft size={16} aria-hidden="true"/>กลับไปจัดการผู้ใช้
    </button>
   </div>
  </header>
  <section className="import-history-panel" aria-label="ประวัติ Batch การเพิ่มผู้ใช้">
   <div className="import-history-panel-heading">
    <div className="import-history-section-label">
     <strong>01 / ประวัติการนำเข้า</strong>
     <span>ดูสถานะและเปิดรายละเอียดของแต่ละ Batch</span>
    </div>
    <div className="import-history-panel-actions">
     {!loading && !error && <span className="import-history-total" aria-live="polite">
      {pagination?.total_rows ?? batches.length} Batch ทั้งหมด
     </span>}
     <button className="button secondary import-history-refresh" type="button" disabled={loading}
      onClick={()=>setRetry(n=>n+1)}>
      <RefreshCw size={15} aria-hidden="true"/>รีเฟรช
     </button>
    </div>
   </div>
   {loading?<div className="import-history-state" role="status"><LoaderCircle className="spinning" size={26} aria-hidden="true"/><p>กำลังโหลดประวัติ…</p></div>
    :error?<div role="alert" className="import-history-state import-history-error"><p>{error}</p><button type="button" className="button secondary" onClick={()=>setRetry(n=>n+1)}>ลองอีกครั้ง</button></div>
    :batches.length===0?<div className="import-history-state import-history-empty"><span className="import-history-empty-icon"><History size={26} aria-hidden="true"/></span><h2>ยังไม่มีประวัติการเพิ่มผู้ใช้</h2><p>เมื่อเพิ่มรายชื่อผ่านไฟล์ Excel คุณจะติดตามสถานะและดูผลลัพธ์ได้ที่นี่</p></div>
    :<>
     <div className="table-wrap import-table import-history-table" tabIndex={0} aria-label="ตารางประวัติการเพิ่มผู้ใช้ เลื่อนแนวนอน">
      <table>
       <thead><tr><th>Batch</th><th>ไฟล์</th><th>วันที่และเวลา</th><th>รหัสพนักงานผู้นำเข้า</th><th>สถานะ</th><th>สร้างแล้ว / ทั้งหมด</th><th>รายละเอียด</th></tr></thead>
       <tbody>{batches.map(batch=><tr key={batch.batch_id}>
        <td><strong>{batch.batch_id}</strong></td>
        <td>{batch.file_name}</td>
        <td><time dateTime={batch.started_at}>{formatImportDate(batch.started_at)}</time></td>
        <td><span className="import-history-employee-code">{batch.uploaded_by_employee_id??'—'}</span></td>
        <td><span className="batch-status" data-status={batch.status}>{statusLabels[batch.status]}</span></td>
        <td>{batch.inserted_count} / {batch.total_rows}</td>
        <td><button type="button" className="text-button" onClick={()=>onOpen(batch.batch_id)} aria-label={`ดูรายละเอียด batch ${batch.batch_id}`}>ดูรายละเอียด</button></td>
       </tr>)}</tbody>
      </table>
     </div>
     {pagination&&<UserImportHistoryPagination pagination={pagination} currentRows={batches.length} onPage={setPage}/>}
    </>}
  </section>
 </main>;
}
