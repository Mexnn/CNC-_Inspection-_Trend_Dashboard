import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, CheckCircle2, FileSpreadsheet, Hash, Info, ListChecks, UserRound } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { importErrorMessage, importService } from './user-import-service';
import { pendingConfirmation, statusLabels, type Batch, type ErrorPage } from './user-import-types';
import { BatchSummary, PaginationControls } from './UserImportCommon';
import './user-import-detail.css';
import { formatImportDate } from './user-import-date';

type Props={batchId:string;userId:string;onBack:()=>void;onContinue:(batch:Batch)=>void;onExpired:()=>void};

export function UserImportDetail({batchId,userId,onBack,onContinue,onExpired}:Props){
 const [batch,setBatch]=useState<Batch|null>(null),[errors,setErrors]=useState<ErrorPage|null>(null),[page,setPage]=useState(1),[error,setError]=useState(''),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true;setLoading(true);setError('');Promise.all([importService.detail(batchId),importService.errors(batchId,page)]).then(([current,details])=>{if(active){setBatch(current);setErrors(details);}}).catch(e=>{if(active){if(e instanceof ApiError&&e.status===401)onExpired();else setError(importErrorMessage(e));}}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[batchId,page,retry,onExpired]);
 useEffect(()=>{if(!batch||!['validating','importing'].includes(batch.status))return;let active=true;const timer=window.setInterval(()=>{if(document.visibilityState==='visible')importService.detail(batchId).then(next=>{if(active)setBatch(next);}).catch(e=>{if(active){if(e instanceof ApiError&&e.status===401)onExpired();else setError(importErrorMessage(e));}});},5000);return()=>{active=false;window.clearInterval(timer);};},[batchId,batch?.status,onExpired]);

 return <main className="content import-detail-page">
  <div className="import-detail-topline">
   <button type="button" className="button secondary" onClick={onBack}><ArrowLeft size={17} aria-hidden="true"/> กลับไปประวัติ</button>
   <span className="import-detail-breadcrumb">จัดการผู้ใช้ / ประวัติการนำเข้า / Batch {batchId}</span>
  </div>
  {loading?<div className="import-detail-loading" role="status">กำลังโหลดรายละเอียดการนำเข้า…</div>:error?<div className="error" role="alert">{error} <button className="button secondary" type="button" onClick={()=>setRetry(n=>n+1)}>ลองอีกครั้ง</button></div>:batch&&<>
   <header className="import-detail-hero">
    <div className="import-detail-hero-main">
     <span className="import-detail-kicker"><ListChecks size={15} aria-hidden="true"/> USER IMPORT / BATCH RECORD</span>
     <h1>รายละเอียด Batch <span>#{batch.batch_id}</span></h1>
     <p>ข้อมูลการตรวจสอบและผลลัพธ์การนำเข้าผู้ใช้งาน</p>
     <div className="import-detail-filename"><FileSpreadsheet size={19} aria-hidden="true"/><span title={batch.file_name}>{batch.file_name}</span></div>
    </div>
    <div className="import-detail-hero-status"><span>สถานะล่าสุด</span><strong className="batch-status" data-status={batch.status}>{statusLabels[batch.status]}</strong></div>
   </header>
   <section className="import-detail-metadata" aria-label="ข้อมูลของ Batch">
    <div><span className="import-detail-meta-icon"><Hash size={18} aria-hidden="true"/></span><div><small>หมายเลข Batch</small><strong>{batch.batch_id}</strong></div></div>
    <div><span className="import-detail-meta-icon"><CalendarClock size={18} aria-hidden="true"/></span><div><small>วันเวลาที่อัปโหลด</small><strong>{formatImportDate(batch.started_at)}</strong></div></div>
    <div><span className="import-detail-meta-icon"><UserRound size={18} aria-hidden="true"/></span><div><small>รหัสผู้ดำเนินการ</small><strong>{batch.uploaded_by_employee_id ?? '—'}</strong></div></div>
    <div><span className="import-detail-meta-icon"><CheckCircle2 size={18} aria-hidden="true"/></span><div><small>เสร็จสิ้นเมื่อ</small><strong>{formatImportDate(batch.finished_at)}</strong></div></div>
   </section>
   <section className="import-detail-results" aria-label="สรุปผลการนำเข้า">
    <div className="import-detail-section-heading"><div><span className="import-detail-section-number">01</span><div><h2>สรุปผลการนำเข้า</h2><p>ผลการตรวจข้อมูลและจำนวนบัญชีที่ประมวลผล</p></div></div>{pendingConfirmation(batch.status)&&batch.uploaded_by_user_id===userId&&<button type="button" className="button primary" onClick={()=>onContinue(batch)}>ดำเนินการต่อ</button>}</div>
    <BatchSummary batch={batch}/>
    {batch.status==='importing'&&<p className="import-detail-inline-info" role="status"><Info size={16} aria-hidden="true"/>งานกำลังนำเข้า สามารถกลับมาดูผลภายหลังได้</p>}
   </section>
   <section className="import-detail-errors" aria-label="รายละเอียดข้อผิดพลาด">
    <div className="import-detail-section-heading"><div><span className="import-detail-section-number">02</span><div><h2>รายละเอียดข้อผิดพลาด</h2><p>รายการแถวที่ระบบตรวจพบปัญหาในการประมวลผล</p></div></div><span className="import-detail-error-count">{errors?.errors.length??0} รายการในหน้านี้</span></div>
    {errors?.details_expired?<div className="import-detail-empty"><Info size={26} aria-hidden="true"/><strong>รายละเอียดครบกำหนดจัดเก็บแล้ว</strong><span>ข้อมูลสรุป Batch ด้านบนยังสามารถตรวจสอบได้</span></div>:errors?.errors.length?<><div className="table-wrap import-table" tabIndex={0} aria-label="ตารางข้อผิดพลาด เลื่อนแนวนอน"><table><thead><tr><th>แถว Excel</th><th>รหัสพนักงาน</th><th>คอลัมน์</th><th>ขั้นตอน</th><th>รหัส</th><th>เหตุผล</th></tr></thead><tbody>{errors.errors.map((row,index)=><tr key={`${row.excel_row_number}-${row.error_code}-${index}`}><td><span className="import-detail-row-no">{row.excel_row_number??'—'}</span></td><td>{row.employee_id_raw??'—'}</td><td>{row.column_name??'—'}</td><td>{row.error_stage}</td><td><code>{row.error_code}</code></td><td>{row.error_message_th}</td></tr>)}</tbody></table></div><PaginationControls pagination={errors.pagination} onPage={setPage}/></>:<div className="import-detail-empty"><CheckCircle2 size={30} aria-hidden="true"/><strong>ไม่พบรายละเอียดข้อผิดพลาด</strong><span>ไม่มีรายการที่ต้องแสดงสำหรับ Batch นี้</span></div>}
   </section>
  </>}
 </main>;
}
