import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, CalendarClock, CheckCircle2, ChevronDown, Clock3, FileSpreadsheet, Hash, Info, LoaderCircle, RefreshCw, UserRound, UsersRound } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { importErrorMessage, importService } from './user-import-service';
import { pendingConfirmation, statusLabels, type Batch, type ErrorPage } from './user-import-types';
import { importDetailGuidance, importDetailIssueExplanation, importDetailPrimaryMetrics, importDetailSecondaryMetrics } from './user-import-detail-view';
import { formatImportDate } from './user-import-date';
import { UserImportHistoryPagination } from './UserImportHistoryPagination';
import { UserImportIssuesTable } from './UserImportIssuesTable';
import './user-import-history.css';
import './user-import-detail.css';

type Props = { batchId: string; userId: string; onBack: () => void; onContinue: (batch: Batch) => void; onExpired: () => void };

export function UserImportDetail({ batchId, userId, onBack, onContinue, onExpired }: Props) {
 const [batch, setBatch] = useState<Batch | null>(null);
 const [batchLoading, setBatchLoading] = useState(true);
 const [batchError, setBatchError] = useState('');
 const [errors, setErrors] = useState<ErrorPage | null>(null);
 const [page, setPage] = useState(1);
 const [issuesLoading, setIssuesLoading] = useState(true);
 const [issuesError, setIssuesError] = useState('');
 const [retry, setRetry] = useState(0);

 // Keep the Batch summary visible while changing pages of detailed errors.
 useEffect(() => {
  let active = true;
  setBatch(null);
  setBatchLoading(true);
  setBatchError('');
  void importService.detail(batchId).then(current => {
   if (active) setBatch(current);
  }).catch(error => {
   if (!active) return;
   if (error instanceof ApiError && error.status === 401) onExpired();
   else setBatchError(importErrorMessage(error));
  }).finally(() => { if (active) setBatchLoading(false); });
  return () => { active = false; };
 }, [batchId, retry, onExpired]);

 useEffect(() => {
  let active = true;
  setErrors(null);
  setIssuesError('');
  setIssuesLoading(true);
  void importService.errors(batchId, page).then(result => {
   if (active) setErrors(result);
  }).catch(error => {
   if (!active) return;
   if (error instanceof ApiError && error.status === 401) onExpired();
   else setIssuesError(importErrorMessage(error));
  }).finally(() => { if (active) setIssuesLoading(false); });
  return () => { active = false; };
 }, [batchId, page, retry, onExpired]);

 // Preserve existing live refresh for running jobs, without blocking the page.
 useEffect(() => {
  if (!batch || !['validating', 'importing'].includes(batch.status)) return;
  let active = true;
  const timer = window.setInterval(() => {
   if (document.visibilityState !== 'visible') return;
   void importService.detail(batchId).then(next => {
    if (active) setBatch(next);
   }).catch(error => {
    if (!active) return;
    if (error instanceof ApiError && error.status === 401) onExpired();
    else setBatchError(importErrorMessage(error));
   });
  }, 5000);
  return () => { active = false; window.clearInterval(timer); };
 }, [batchId, batch?.status, onExpired]);

 const guidance = batch ? importDetailGuidance(batch.status) : null;
 const mayContinue = Boolean(batch && pendingConfirmation(batch.status) && batch.uploaded_by_user_id === userId);

 return <main className="content import-detail-page" aria-labelledby="import-detail-title">
  <header className="import-detail-heading">
   <div className="import-detail-heading-copy">
    <span className="eyebrow">ADMIN / USER IMPORT AUDIT</span>
    <h1 id="import-detail-title">รายละเอียดการเพิ่มผู้ใช้</h1>
    <p className="muted">ตรวจสอบไฟล์ ผลการสร้างบัญชี และรายการที่ต้องแก้ไขของแต่ละ Batch</p>
   </div>
   <div className="import-detail-heading-actions">
    <span className="import-detail-symbol" aria-hidden="true"><UsersRound size={29}/></span>
    <button type="button" className="button secondary import-detail-back" onClick={onBack}>
     <ArrowLeft size={16} aria-hidden="true"/>กลับไปประวัติการเพิ่มผู้ใช้
    </button>
   </div>
  </header>

  {batchLoading && !batch
   ? <div className="import-detail-state" role="status"><LoaderCircle className="spinning" size={26}/><p>กำลังโหลดรายละเอียดการเพิ่มผู้ใช้…</p></div>
   : batchError && !batch
    ? <div className="import-detail-state import-detail-state-error" role="alert">
       <AlertCircle size={26}/><p>{batchError}</p>
       <button className="button secondary" type="button" onClick={() => setRetry(value => value + 1)}>ลองอีกครั้ง</button>
      </div>
    : batch && guidance && <>
      <section className="import-detail-panel import-detail-overview" aria-label="สถานะการนำเข้า">
       <div className="import-detail-panel-heading">
        <span className="import-detail-section-label">01 / ไฟล์และสถานะ</span>
        <button type="button" className="button secondary import-detail-refresh" disabled={batchLoading} onClick={() => setRetry(value => value + 1)}>
         <RefreshCw size={15} aria-hidden="true"/>รีเฟรช
        </button>
       </div>
       <div className="import-detail-overview-line">
        <div className="import-detail-file">
         <span className="import-detail-file-icon" aria-hidden="true"><FileSpreadsheet size={22}/></span>
         <div className="import-detail-file-copy">
          <span className="import-detail-file-eyebrow">ชื่อไฟล์ที่นำเข้า · Batch {batch.batch_id}</span>
          <h2 title={batch.file_name}>{batch.file_name}</h2>
         </div>
        </div>
        <div className="import-detail-status-block">
         <span className="import-detail-status-caption">สถานะล่าสุด</span>
         <span className="batch-status import-detail-status-badge" data-status={batch.status}>{statusLabels[batch.status]}</span>
        </div>
       </div>
       <div className={'import-detail-guidance import-detail-tone-' + guidance.tone}>
        <span className="import-detail-guidance-icon" aria-hidden="true">
         {guidance.tone === 'success' ? <CheckCircle2 size={20}/> : guidance.tone === 'danger' ? <AlertCircle size={20}/> : <Info size={20}/>}
        </span>
        <div><strong>{guidance.headline}</strong><p>{guidance.description}</p></div>
        {mayContinue && <button className="button primary import-detail-continue" type="button" onClick={() => onContinue(batch)}>
         ดำเนินการต่อ <ArrowRight size={16} aria-hidden="true"/>
        </button>}
       </div>
       {batch.status === 'awaiting_confirmation' && !mayContinue && <p className="import-detail-owner-note">
        <Info size={15} aria-hidden="true"/>เฉพาะผู้ที่อัปโหลดไฟล์นี้เท่านั้นที่สามารถยืนยันการนำเข้าได้
       </p>}
       {['validating','importing'].includes(batch.status) && <div className="import-detail-active-progress" role="progressbar" aria-label="ระบบกำลังประมวลผลงานนำเข้า" aria-valuetext="กำลังทำงาน ไม่มีเปอร์เซ็นต์ความคืบหน้าที่ตรวจสอบได้"><div className="import-detail-progress-motion"/></div>}
       {batch.error_summary && <div className="import-detail-reported-error" role="alert">
        <AlertCircle size={18} aria-hidden="true"/>
        <div className="import-detail-reported-copy">
         <strong>มีข้อผิดพลาดที่ต้องตรวจสอบ</strong>
         <p>{importDetailIssueExplanation(batch.error_summary, errors?.errors[0]?.error_message_th)}</p>
         {!/[ก-๙]/.test(batch.error_summary) && <details className="import-detail-tech-summary">
          <summary>ดูรหัสสรุปจากระบบ</summary>
          <code>{batch.error_summary}</code>
         </details>}
        </div>
       </div>}
       {batch.cancel_reason && <div className="import-detail-cancel-note"><Info size={17} aria-hidden="true"/><span>เหตุผลที่ยกเลิก: {batch.cancel_reason}</span></div>}
       {batchError && <p className="import-detail-refresh-warning" role="alert">ไม่สามารถอัปเดตสถานะล่าสุดได้: {batchError}</p>}
      </section>

      <section className="import-detail-panel" aria-label="สรุปผลการเพิ่มผู้ใช้">
       <div className="import-detail-section-title">
        <span className="import-detail-section-label">02 / ผลการเพิ่มผู้ใช้</span>
        <h2>ผลลัพธ์ที่ควรรู้</h2>
        <p>เริ่มจากจำนวนที่สร้างแล้วและรายการที่พบปัญหา ส่วนตัวเลขจากขั้นตอนอื่นสามารถเปิดดูเพิ่มเติมได้</p>
       </div>
       <dl className="import-detail-primary-metrics">
        {importDetailPrimaryMetrics(batch).map(metric => <div className={'import-detail-primary-metric import-detail-metric-' + metric.key} key={metric.key}>
         <dt>{metric.label}</dt>
         <dd>{metric.value.toLocaleString('th-TH')}</dd>
         <span>{metric.help}</span>
        </div>)}
       </dl>
       <details className="import-detail-more-metrics">
        <summary>ดูตัวเลขเพิ่มเติมจากแต่ละขั้นตอน <ChevronDown size={17} aria-hidden="true"/></summary>
        <dl>{importDetailSecondaryMetrics(batch).map(metric => <div key={metric.key}>
         <dt>{metric.label}</dt><dd>{metric.value.toLocaleString('th-TH')}</dd>
        </div>)}</dl>
        <p>ตัวเลขเหล่านี้เป็นผลจากคนละขั้นตอนของการตรวจสอบและนำเข้า จึงไม่ควรนำทุกช่องมาบวกรวมกัน</p>
       </details>
      </section>

      <section className="import-detail-panel import-detail-information" aria-label="ข้อมูลอ้างอิงการนำเข้า">
       <div className="import-detail-section-title">
        <span className="import-detail-section-label">03 / ข้อมูลอ้างอิง</span>
        <h2>ใครนำเข้า และเมื่อไหร่</h2>
       </div>
       <dl className="import-detail-metadata">
        <div><Hash size={18} aria-hidden="true"/><dt>หมายเลข Batch</dt><dd>{batch.batch_id}</dd></div>
        <div><UserRound size={18} aria-hidden="true"/><dt>รหัสพนักงานผู้นำเข้า</dt><dd>{batch.uploaded_by_employee_id ?? '—'}</dd></div>
        <div><CalendarClock size={18} aria-hidden="true"/><dt>วันเวลาที่อัปโหลด</dt><dd>{formatImportDate(batch.started_at)}</dd></div>
        <div><Clock3 size={18} aria-hidden="true"/><dt>เสร็จสิ้นเมื่อ</dt><dd>{batch.finished_at ? formatImportDate(batch.finished_at) : 'ยังไม่มีเวลาสิ้นสุด'}</dd></div>
       </dl>
      </section>

      <section className="import-detail-panel import-detail-issues" aria-label="รายการปัญหาการนำเข้า">
       <div className="import-detail-panel-heading">
        <div className="import-detail-section-title">
         <span className="import-detail-section-label">04 / รายการที่ต้องตรวจสอบ</span>
         <h2>ปัญหาที่ระบบบันทึกไว้</h2>
         <p>อ่านสาเหตุภาษาไทยก่อน แล้วดูแถวใน Excel, ชื่อคอลัมน์ และรหัสเทคนิคเพื่อช่วยตรวจสอบ</p>
        </div>
        {!issuesLoading && !issuesError && errors && !errors.details_expired &&
         <span className="import-detail-issue-count">{errors.pagination.total_rows ?? errors.errors.length} รายการ</span>}
       </div>
       {issuesLoading
        ? <div className="import-detail-issues-state" role="status"><LoaderCircle size={19} className="spinning"/>กำลังโหลดรายการปัญหา…</div>
        : issuesError
         ? <div className="import-detail-issues-state import-detail-issues-failure" role="alert">
          <AlertCircle size={20}/><span>{issuesError}</span>
          <button type="button" className="button secondary" onClick={() => setRetry(value => value + 1)}>ลองอีกครั้ง</button>
         </div>
         : errors?.details_expired
          ? <div className="import-detail-issues-state import-detail-issues-empty">
           <Info size={26}/><strong>รายละเอียดปัญหาครบกำหนดจัดเก็บแล้ว</strong>
           <p>ยังตรวจสอบผลสรุปและข้อมูล Batch ด้านบนได้ตามปกติ</p>
          </div>
          : errors?.errors.length
           ? <>
            <UserImportIssuesTable rows={errors.errors}/>
            {errors.pagination.total_pages > 1 && <UserImportHistoryPagination pagination={errors.pagination} currentRows={errors.errors.length}
             unitName="รายการปัญหา" navigationLabel="เลือกหน้ารายการปัญหาการนำเข้า" onPage={setPage}/>}
           </>
           : <div className="import-detail-issues-state import-detail-issues-empty">
            <CheckCircle2 size={26}/><strong>ไม่พบรายละเอียดปัญหาที่บันทึกไว้</strong>
            <p>ผลการนำเข้าจริงให้ยึดจากตัวเลขและสถานะด้านบน ไม่ใช่สรุปจากตารางนี้เพียงอย่างเดียว</p>
           </div>}
      </section>
     </>}
 </main>;
}
