import { Clock3 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import './session-expired.css';

export function SessionExpiredModal({onContinue}:{onContinue:()=>void}) {
 const button=useRef<HTMLButtonElement>(null);
 useEffect(()=>{button.current?.focus();},[]);
 return <div className="session-expired-overlay">
  <section className="session-expired-dialog" role="alertdialog" aria-modal="true" aria-labelledby="session-expired-title" aria-describedby="session-expired-description" onKeyDown={event=>{if(event.key==='Tab'){event.preventDefault();button.current?.focus();} if(event.key==='Escape')event.preventDefault();}}>
   <div className="session-expired-heading"><span className="session-expired-icon"><Clock3 size={28} aria-hidden="true" /></span><h1 id="session-expired-title">เซสชันหมดอายุ</h1></div>
   <p id="session-expired-description">ระยะเวลาการเข้าสู่ระบบของคุณสิ้นสุดแล้ว เพื่อความปลอดภัย กรุณาเข้าสู่ระบบอีกครั้ง</p>
   <button ref={button} type="button" className="button primary session-expired-action" onClick={onContinue}>เข้าสู่ระบบอีกครั้ง</button>
  </section>
 </div>;
}
