import { useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { numberedPages } from '../../lib/numbered-pages';

export const SYSTEM_ERROR_PAGE_SIZE = 15;
export { numberedPages } from '../../lib/numbered-pages';
type Props = {page:number;totalPages:number;totalItems:number;busy:boolean;onPage:(page:number)=>void};
export function SystemErrorPagination({page,totalPages,totalItems,busy,onPage}:Props) {
 const [jump,setJump] = useState('');
 const inputId = useId();
 const last = Math.min(totalItems,page*SYSTEM_ERROR_PAGE_SIZE);
 const first = totalItems ? (page-1)*SYSTEM_ERROR_PAGE_SIZE+1 : 0;
 return <nav className="system-errors-pages" aria-label="เลือกหน้าบันทึกข้อผิดพลาด">
  <span className="system-errors-page-count">แสดง {first}–{last} จาก {totalItems} รายการ</span>
  <div className="system-errors-page-buttons">
   <button type="button" aria-label="หน้าก่อนหน้า" disabled={busy || page <= 1}
    onClick={()=>onPage(page-1)}><ChevronLeft size={17}/></button>
   {numberedPages(page,totalPages).map((item,index)=>item==='ellipsis' ?
    <span key={'gap'+index} className="system-errors-page-ellipsis" aria-hidden="true">…</span> :
    <button key={item} type="button" aria-label={'หน้า '+item}
     aria-current={item===page?'page':undefined}
     className={item===page?'is-current':''} disabled={busy}
     onClick={()=>onPage(item)}>{item}</button>)}
   <button type="button" aria-label="หน้าถัดไป" disabled={busy || page >= totalPages}
    onClick={()=>onPage(page+1)}><ChevronRight size={17}/></button>
  </div>
  <span className="system-errors-page-total">หน้า {page} จาก {totalPages}</span>
  {totalPages>7 && <form className="system-errors-page-jump" onSubmit={event=>{
   event.preventDefault();
   const number=Number(jump);
   if(Number.isInteger(number) && number>=1 && number<=totalPages && number!==page){
    onPage(number);
    setJump('');
   }
  }}>
   <label htmlFor={inputId}>ไปหน้าที่</label>
   <input id={inputId} type="number" inputMode="numeric" min={1} max={totalPages} step={1}
    value={jump} onChange={event=>setJump(event.target.value)} placeholder="#" disabled={busy}/>
   <button type="submit" disabled={busy || !jump || !Number.isInteger(Number(jump)) || Number(jump)<1 || Number(jump)>totalPages}>ไป</button>
  </form>}
 </nav>;
}
