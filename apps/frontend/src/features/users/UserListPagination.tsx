import { useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { numberedPages } from '../../lib/numbered-pages';
type Props={page:number;totalPages:number;first:number;last:number;total:number;onPage:(page:number)=>void};
export function UserListPagination({page,totalPages,first,last,total,onPage}:Props){
 const [jump,setJump]=useState('');
 const id=useId();
 const valid=/^\d+$/.test(jump)&&Number(jump)>=1&&Number(jump)<=totalPages;
 return <nav className="user-list-pagination" aria-label="เลือกหน้ารายชื่อผู้ใช้">
  <span className="user-page-summary" aria-live="polite">แสดง {first}–{last} จาก {total} บัญชีที่ตรงเงื่อนไข</span>
  <div className="user-page-actions">
   <button type="button" aria-label="หน้าก่อนหน้า" disabled={page<=1} onClick={()=>onPage(page-1)}><ChevronLeft size={17} aria-hidden="true"/></button>
   {numberedPages(page,totalPages).map((value,index)=>value==='ellipsis'
    ? <span key={'gap'+index} className="user-page-ellipsis" aria-hidden="true">…</span>
    : <button type="button" key={value} aria-label={'หน้า '+value}
      aria-current={value===page?'page':undefined}
      className={value===page?'is-current':''} onClick={()=>{if(value!==page)onPage(value);}}>{value}</button>)}
   <button type="button" aria-label="หน้าถัดไป" disabled={page>=totalPages} onClick={()=>onPage(page+1)}><ChevronRight size={17} aria-hidden="true"/></button>
  </div>
  <span className="user-page-total">หน้า {page} จาก {totalPages}</span>
  {totalPages>7 && <form className="user-page-jump" onSubmit={event=>{
   event.preventDefault();if(!valid||Number(jump)===page)return;onPage(Number(jump));setJump('');
  }}>
   <label htmlFor={id}>ไปหน้าที่</label>
   <input id={id} type="number" min={1} max={totalPages} step={1} inputMode="numeric"
    value={jump} placeholder="#" onChange={event=>setJump(event.target.value)}/>
   <button type="submit" disabled={!valid}>ไป</button>
  </form>}
 </nav>;
}
