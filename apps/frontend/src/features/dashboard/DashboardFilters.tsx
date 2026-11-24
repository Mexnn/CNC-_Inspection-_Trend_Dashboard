import { CalendarPicker } from './CalendarPicker';
import type { Point, Section, SectionId, PeriodMode } from './dashboard-types';

type Props = {
 sections:Section[];section:SectionId|'';
 months:string[];from:string;to:string;period:PeriodMode;
 onSessionExpired:()=>void;
 models:string[];model:string;points:Point[];point:string;
 onSection:(value:SectionId|'')=>void;
 onRange:(mode:PeriodMode,from:string,to:string)=>void;
 onModel:(value:string)=>void;onPoint:(value:string)=>void;
};
export const thaiDate=(value:string)=>{
 const [y,m,d]=value.split('-').map(Number);
 return [d,m,y+543].join('/');
};
export const thaiLocalTimestamp=(value:string)=>{
 const [date,time='']=value.split('T');
 return (thaiDate(date)+' '+time).trim();
};
export function DashboardFilters(p:Props){
 return <fieldset className="dashboard-filters">
  <legend>ตัวกรองข้อมูลการตรวจ</legend>
  <label><span className="filter-step" aria-hidden="true">1</span>Section
   <select aria-label="Section" value={p.section} onChange={e=>p.onSection(e.target.value as SectionId|'')}>
    <option value="">เลือก Section</option>
    {p.sections.map(s=><option key={s.id} value={s.id} disabled={!s.available}>{s.label}{!s.available?' · ยังไม่พร้อม':''}</option>)}
   </select>
  </label>
  <div className="dashboard-calendar-label"><span><span className="filter-step" aria-hidden="true">2</span>วันที่ / ช่วงเวลา</span>
   <CalendarPicker section={p.section} months={p.months} from={p.from} to={p.to} period={p.period} onRange={p.onRange} onSessionExpired={p.onSessionExpired}/>
  </div>
  <label><span className="filter-step" aria-hidden="true">3</span>Model
   <select aria-label="Model" value={p.model} disabled={!p.section || !p.from || !p.models.length} onChange={e=>p.onModel(e.target.value)}>
    <option value="">เลือก Model</option>
    {p.models.map(m=><option key={m} value={m}>{m}</option>)}
   </select>
  </label>
  <label><span className="filter-step" aria-hidden="true">4</span>จุดตรวจ
   <select aria-label="จุดตรวจ" value={p.point} disabled={!p.section || !p.model || !p.points.length} onChange={e=>p.onPoint(e.target.value)}>
    <option value="">เลือกจุดตรวจ</option>
    {p.points.map(point=><option key={point.point_id} value={point.point_id}>{point.label}</option>)}
   </select>
  </label>
 </fieldset>;
}
