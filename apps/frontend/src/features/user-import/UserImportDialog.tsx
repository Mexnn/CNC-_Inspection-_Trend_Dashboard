import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import { importErrorMessage, importService, ImportError } from './user-import-service';
import { pendingConfirmation, type Batch, type Preview, type ErrorPage } from './user-import-types';
import { BatchSummary, ImportSteps, PaginationControls } from './UserImportCommon';
import { FileSpreadsheet, Download, Upload, LoaderCircle, CloudUpload, Info, X, CheckCircle2 } from 'lucide-react';
import './user-import-modern.css';

type Props={userId:string;initialBatch?:Batch;onClose:(reported:boolean)=>void;onHistory:()=>void;onExpired:()=>void;onCommitted?:()=>void};
export function UserImportDialog({userId,initialBatch,onClose,onHistory,onExpired,onCommitted}:Props){
 const dialog=useRef<HTMLDialogElement>(null), activityTime=useRef(0), mounted=useRef(true), activityInFlight=useRef<Promise<void>|null>(null);
 const reported=useRef<string|undefined>(undefined);
 const [file,setFile]=useState<File|null>(null),[batch,setBatch]=useState<Batch|null>(initialBatch??null),[preview,setPreview]=useState<Preview|null>(null),[validationErrors,setValidationErrors]=useState<ErrorPage|null>(null),[page,setPage]=useState(1),[filter,setFilter]=useState('all');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[uncertain,setUncertain]=useState(false),[uploadUncertain,setUploadUncertain]=useState(false);
 const [dragging,setDragging]=useState(false);
 function chooseFile(next:File|null){setFile(next);setError('');}
 useEffect(()=>{mounted.current=true;if(!dialog.current?.open)dialog.current?.showModal();return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  if(!batch || !onCommitted || reported.current===batch.batch_id || batch.inserted_count<=0 ||
    (batch.status!=='success' && batch.status!=='partial'))return;
  reported.current=batch.batch_id;
  onCommitted();
 },[batch,onCommitted]);
 const showError=(e:unknown)=>{if(e instanceof ApiError && e.status===401){onExpired();return;}setError(importErrorMessage(e));};
 useEffect(()=>{if(!batch || !['validating','importing'].includes(batch.status))return;let active=true;const tick=async()=>{if(document.visibilityState!=='visible')return;try{const next=await importService.detail(batch.batch_id);if(active)setBatch(next);}catch(e){if(active)showError(e);}};const timer=window.setInterval(()=>void tick(),5000);return()=>{active=false;window.clearInterval(timer);};},[batch?.batch_id,batch?.status]);
 useEffect(()=>{if(!batch || batch.status!=='awaiting_confirmation')return;let active=true;setPreview(null);importService.preview(batch.batch_id,page).then(value=>{if(active){setPreview(value);setBatch(value.batch);}}).catch(e=>{if(active)showError(e);});return()=>{active=false;};},[batch?.batch_id,batch?.status,page]);
 useEffect(()=>{if(!batch || batch.status!=='validation_failed')return;let active=true;setPreview(null);setValidationErrors(null);importService.errors(batch.batch_id,page).then(value=>{if(active)setValidationErrors(value);}).catch(e=>{if(active)showError(e);});return()=>{active=false;};},[batch?.batch_id,batch?.status,page]);
 async function activity(){if(!batch || busy || !pendingConfirmation(batch.status) || batch.uploaded_by_user_id!==userId || Date.now()-activityTime.current<30000)return;activityTime.current=Date.now();const task=importService.activity(batch.batch_id).catch(e=>showError(e));activityInFlight.current=task;await task;activityInFlight.current=null;}
 async function close(){if(busy)return;setError('');if(uncertain){setError('สถานะยังไม่แน่ชัด กรุณาตรวจสอบสถานะก่อนปิด');return;}if(batch&&pendingConfirmation(batch.status)&&batch.confirmed_at===null&&batch.uploaded_by_user_id===userId){setBusy(true);try{await activityInFlight.current;await importService.cancel(batch.batch_id);}catch(e){try{setBatch(await importService.detail(batch.batch_id));}catch{/* Keep the dialog open if the status cannot be confirmed. */}showError(e);setBusy(false);return;}setBusy(false);}onClose(Boolean(batch && reported.current===batch.batch_id));}
 async function upload(){if(!file||uploadUncertain)return;if(!file.name.toLowerCase().endsWith('.xlsx')||file.size>5*1024*1024){setError('เลือกไฟล์ .xlsx ขนาดไม่เกิน 5 MiB');return;}setBusy(true);setError('');try{setBatch(await importService.upload(file));}catch(e){setUploadUncertain(!(e instanceof ImportError) || e.status>=500);showError(e);}finally{setBusy(false);}}
 const canConfirm=(value:Batch)=>value.status==='awaiting_confirmation' && value.confirmed_at===null;
 async function confirm(){if(!batch || busy || uncertain || !canConfirm(batch))return;setBusy(true);setError('');setUncertain(true);try{await activityInFlight.current;const next=await importService.confirm(batch.batch_id);setBatch(next);setPreview(null);setUncertain(false);}catch(e){try{const conflict=e instanceof ImportError && e.status===409 && e.batch?.batch_id===batch.batch_id ? e.batch : null;const latest=conflict??await importService.detail(batch.batch_id);setBatch(latest);const rejected=e instanceof ImportError && ((e.status===503 && e.code==='IMPORT_WORKER_UNAVAILABLE') || e.status===409);setUncertain(!rejected && canConfirm(latest));showError(e);}catch{setError('ไม่ทราบสถานะการยืนยัน กรุณาตรวจสอบสถานะก่อนดำเนินการต่อ');}}finally{if(mounted.current)setBusy(false);}}
 async function checkStatus(){if(!batch)return;setBusy(true);try{const latest=await importService.detail(batch.batch_id);setBatch(latest);setUncertain(false);setError(canConfirm(latest)?'สถานะยังรอการยืนยัน คุณสามารถยืนยันอีกครั้งหรือปิดเพื่อยกเลิก':'');}catch(e){showError(e);}finally{setBusy(false);}}
 async function download(){setBusy(true);setError('');try{const blob=await importService.template();const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='user-import-template.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){showError(e);}finally{setBusy(false);}}
 const visible=preview?.rows.filter(row=>filter==='all'||row.status===filter)??[];
 return <dialog ref={dialog} className="user-dialog import-dialog" aria-labelledby="import-title" onCancel={e=>{e.preventDefault();void close();}}><div className="import-dialog-heading"><span className="empty-icon"><FileSpreadsheet size={26} aria-hidden="true"/></span><div><h2 id="import-title">เพิ่มผู้ใช้หลายคน</h2><p className="muted">ใช้ Excel Template สำหรับรายชื่อผู้ใช้ บัญชีใหม่เป็น Viewer</p></div></div><ImportSteps status={batch?.status}/>
 {!batch && <section className="import-onboarding">
   <div className="import-template-card">
     <div className="import-template-header">
       <span className="import-template-icon"><FileSpreadsheet size={24} aria-hidden="true"/></span>
       <div><strong>Excel Template สำหรับเพิ่มผู้ใช้</strong><p>กรอกรหัสพนักงาน ชื่อ และนามสกุล ตั้งแต่แถวที่ 6 โดยชื่อเต็มรวมกันไม่เกิน 150 ตัวอักษร บัญชีใหม่จะได้รับสิทธิ์ Viewer</p><p>เทมเพลตภาษาอังกฤษเดิมยังใช้งานได้ (เริ่มแถวที่ 2)</p></div>
     </div>
     <button type="button" className="button secondary" disabled={busy} onClick={download}><Download size={17} aria-hidden="true"/>ดาวน์โหลด Template</button>
   </div>
   <div className="import-guidelines" aria-label="วิธีเตรียมไฟล์ Excel">
     <div className="import-guideline"><strong>01 · เตรียมไฟล์</strong><span>ใช้ไฟล์แม่แบบ .xlsx และกรอกข้อมูล 1 คนต่อแถว</span></div>
     <div className="import-guideline"><strong>02 · ตรวจสอบ</strong><span>ระบบตรวจข้อมูลซ้ำและรูปแบบก่อนบันทึกจริง</span></div>
     <div className="import-guideline"><strong>03 · ยืนยันนำเข้า</strong><span>ดูพรีวิวก่อนยืนยัน บัญชีที่ผ่านเท่านั้นจึงจะถูกสร้าง</span></div>
   </div>
   <div className="import-template-note"><Info size={17} aria-hidden="true"/><span>กรอกรายชื่ออย่างน้อย 1 คนก่อนอัปโหลด เทมเพลตภาษาไทยเริ่มแถวที่ 6 ส่วนเทมเพลตภาษาอังกฤษเดิมเริ่มแถวที่ 2</span></div>
   <label className={"import-upload-zone"+(dragging ? " is-dragging" : "")} htmlFor="import-file"
     onDragOver={event=>{event.preventDefault();if(!busy&&!uploadUncertain)setDragging(true);}}
     onDragLeave={event=>{event.preventDefault();setDragging(false);}}
     onDrop={event=>{event.preventDefault();setDragging(false);if(!busy&&!uploadUncertain)chooseFile(event.dataTransfer.files?.[0]??null);}}>
     <CloudUpload size={33} aria-hidden="true"/>
     <strong>ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์ Excel</strong>
     <span>เฉพาะ .xlsx • ขนาดไม่เกิน 5 MiB • สูงสุด 5,000 รายชื่อ</span>
     <input id="import-file" className="import-file-input" type="file" accept=".xlsx" disabled={busy||uploadUncertain} onChange={event=>chooseFile(event.target.files?.[0]??null)}/>
   </label>
   {file && <div className="import-selected-file" role="status"><FileSpreadsheet size={22} aria-hidden="true"/><div className="import-selected-details"><strong title={file.name}>{file.name}</strong><small>{(file.size/1024).toLocaleString('th-TH',{maximumFractionDigits:1})} KiB · พร้อมตรวจสอบ</small></div><button type="button" className="button secondary" disabled={busy} onClick={()=>chooseFile(null)} aria-label="ลบไฟล์ที่เลือก"><X size={16} aria-hidden="true"/>เปลี่ยนไฟล์</button></div>}
   <div className="import-onboarding-actions"><span className="muted"><CheckCircle2 size={16} aria-hidden="true"/> ยังไม่มีการสร้างบัญชีจนกว่าจะกดยืนยัน</span><button className="button primary" type="button" disabled={!file||busy||uploadUncertain} onClick={upload}>{busy?<LoaderCircle className="spinning" size={17} aria-hidden="true"/>:<Upload size={17} aria-hidden="true"/>}{busy?'กำลังอัปโหลด…':'อัปโหลดและตรวจสอบ'}</button></div>
   {uploadUncertain&&<div className="import-template-note"><Info size={17} aria-hidden="true"/><span>การเชื่อมต่อขัดข้องและยังไม่ทราบว่าระบบได้รับไฟล์หรือไม่ กรุณา <button type="button" className="text-button" onClick={onHistory}>ตรวจสอบประวัติ</button> ก่อนอัปโหลดซ้ำ</span></div>}
 </section>} {batch && <><BatchSummary batch={batch}/>{batch.status==='validating'&&<p role="status">กำลังตรวจสอบไฟล์…</p>}{batch.status==='importing'&&<p role="status">งานกำลังนำเข้า ปิดหน้าต่างนี้ได้และติดตามจากประวัติ</p>}
 {preview && <><p>แถวซ้ำ {preview.duplicate_rows} · แถวว่างที่ข้าม {preview.skipped_blank_rows}</p>{batch.invalid_rows>0 && <p className="error">มีแถวไม่ผ่านหรือซ้ำ แถวเหล่านี้จะไม่ถูกนำเข้า</p>}<label htmlFor="preview-filter">แสดงแถวในหน้านี้</label><select id="preview-filter" value={filter} onChange={e=>{setFilter(e.target.value);void activity();}}><option value="all">ทั้งหมด</option><option value="valid">ใช้ได้</option><option value="invalid">ไม่ผ่าน</option><option value="duplicate">ซ้ำ</option></select><div className="table-wrap import-table" tabIndex={0} aria-label="ตารางตัวอย่าง เลื่อนแนวนอน"><table><thead><tr><th>แถว Excel</th><th>รหัสพนักงาน</th><th>ชื่อ-นามสกุล</th><th>สถานะ</th><th>เหตุผล</th></tr></thead><tbody>{visible.map(row=><tr key={row.excel_row_number}><td>{row.excel_row_number}</td><td>{row.employee_id??'—'}</td><td>{row.full_name??'—'}</td><td>{row.status==='valid'?'ใช้ได้':row.status==='duplicate'?'ซ้ำ':'ไม่ผ่าน'}</td><td>{row.errors.map(e=>e.message_th).join(', ')||'—'}</td></tr>)}</tbody></table></div>{visible.length===0&&<p>ไม่พบแถวในหน้านี้</p>}<PaginationControls pagination={preview.pagination} onPage={value=>{setPage(value);void activity();}}/></>}
 {batch.status==='validation_failed' && validationErrors && <><h3>รายละเอียดข้อผิดพลาด</h3>{validationErrors.details_expired?<p>รายละเอียดข้อผิดพลาดหมดอายุแล้ว</p>:validationErrors.errors.length?<><div className="table-wrap import-table" tabIndex={0} aria-label="ตารางข้อผิดพลาด เลื่อนแนวนอน"><table><thead><tr><th>แถว Excel</th><th>รหัสพนักงาน</th><th>คอลัมน์</th><th>เหตุผล</th></tr></thead><tbody>{validationErrors.errors.map((row,index)=><tr key={`${row.excel_row_number}-${row.error_code}-${index}`}><td>{row.excel_row_number}</td><td>{row.employee_id_raw??'—'}</td><td>{row.column_name}</td><td>{row.error_message_th}</td></tr>)}</tbody></table></div><PaginationControls pagination={validationErrors.pagination} onPage={setPage}/></>:<p>ไม่มีรายละเอียดข้อผิดพลาด</p>}</>}
 {batch.status==='awaiting_confirmation' && batch.uploaded_by_user_id===userId && <button className="button primary" type="button" disabled={busy||uncertain||!canConfirm(batch)||batch.valid_rows===0} onClick={confirm}>ยืนยันนำเข้ารายการที่ใช้ได้</button>}
 {uncertain&&<><button className="button secondary" type="button" disabled={busy} onClick={checkStatus}>ตรวจสอบสถานะ</button><button className="button secondary" type="button" disabled={busy} onClick={onHistory}>ดูประวัติ</button></>}
 {['success','partial','validation_failed','failed','cancelled'].includes(batch.status)&&<button className="button secondary" type="button" onClick={onHistory}>ดูประวัติ</button>}
 </>}
 {error&&<p className="error" role="alert">{error}</p>}<div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={()=>void close()}>{batch?.status==='importing'?'ปิดและติดตามในประวัติ':'ปิด'}</button></div></dialog>;
}
