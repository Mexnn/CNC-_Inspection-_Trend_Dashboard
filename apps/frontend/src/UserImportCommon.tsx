import type { Batch, ImportStatus, Pagination } from './user-import-types';
import { statusLabels } from './user-import-types';
export function ImportSteps({status}:{status?:ImportStatus}) {
 const active=!status?0:status==='validating'||status==='awaiting_confirmation'?1:status==='importing'?2:3;
 if(status&&['failed','validation_failed','cancelled'].includes(status))return null;
 return <ol className="import-steps" aria-label="ขั้นตอนการเพิ่มผู้ใช้">{['เลือกไฟล์','ตรวจสอบและยืนยัน','นำเข้าข้อมูล','ดูผลลัพธ์'].map((label,index)=><li key={label} aria-current={index===active?'step':undefined} data-state={index<active?'complete':index===active?'current':'upcoming'}><span aria-hidden="true">{index+1}. </span>{label}</li>)}</ol>;
}
export function BatchSummary({batch}:{batch:Batch}){
 const counts=[['ทั้งหมด',batch.total_rows],['ใช้ได้',batch.valid_rows],['ไม่ผ่าน',batch.invalid_rows],['สร้างแล้ว',batch.inserted_count],['ข้าม',batch.skipped_count],['ล้มเหลว',batch.failed_count],['ยังไม่ประมวลผล',batch.unprocessed_count]] as const;
 return <div className="import-summary"><div className="batch-summary-head"><strong>สรุปการนำเข้า</strong><span className="batch-status" data-status={batch.status}>สถานะ: {statusLabels[batch.status]}</span></div><dl className="batch-metrics">{counts.map(([label,count])=><div className="batch-metric" key={label}><dt>{label}</dt><dd><strong>{count}</strong></dd></div>)}</dl>{batch.status==='importing'&&<div className="import-progress" role="progressbar" aria-label="กำลังนำเข้ารายชื่อผู้ใช้" aria-valuetext="กำลังประมวลผล ดูจำนวนรายการที่สรุปด้านบน"><div className="indeterminate-progress"/></div>}{batch.error_summary && <p className="error">{batch.error_summary}</p>}</div>;
}
export function PaginationControls({pagination,onPage}:{pagination:Pagination;onPage:(page:number)=>void}){return <div className="import-pagination"><button className="button secondary" type="button" disabled={pagination.page<=1} onClick={()=>onPage(pagination.page-1)}>ก่อนหน้า</button><span>หน้า {pagination.page} / {Math.max(1,pagination.total_pages)}</span><button className="button secondary" type="button" disabled={pagination.page>=pagination.total_pages} onClick={()=>onPage(pagination.page+1)}>ถัดไป</button></div>}
