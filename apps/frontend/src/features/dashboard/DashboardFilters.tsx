import { CalendarPicker } from './CalendarPicker';
import { thaiInspectionDate } from '../../lib/calendar-date';
import { FilterSelect } from '../../components/FilterSelect';
import type { Point, Section, SectionId, PeriodMode } from './dashboard-types';

type Props = {
 sections:Section[];section:SectionId|'';
 months:string[];from:string;to:string;period:PeriodMode;
 onSessionExpired:()=>void;generation?:number;
 models:string[];model:string;points:Point[];point:string;
 onSection:(value:SectionId|'')=>void;
 onRange:(mode:PeriodMode,from:string,to:string)=>void;
 onModel:(value:string)=>void;onPoint:(value:string)=>void;
};
export const thaiDate=thaiInspectionDate;
export const thaiLocalTimestamp=(value:string)=>{
 const [date,time='']=value.split('T');
 return (thaiDate(date)+' '+time).trim();
};
export function DashboardFilters(p:Props){
 return <fieldset className="dashboard-filters">
  <legend>ตัวกรองข้อมูลการตรวจ</legend>
  <label className="filter-field"><span>Section</span>
   <FilterSelect aria-label="Section" value={p.section} onChange={e=>p.onSection(e.target.value as SectionId|'')}>
    <option value="">เลือก Section</option>
    {p.sections.map(s=><option key={s.id} value={s.id} disabled={!s.available}>{s.label}{!s.available?' · ยังไม่พร้อม':''}</option>)}
   </FilterSelect>
  </label>
  <div className="dashboard-calendar-label filter-field"><span>วันตรวจ / ช่วงเวลา</span>
   <CalendarPicker section={p.section} months={p.months} from={p.from} to={p.to} period={p.period} onRange={p.onRange} onSessionExpired={p.onSessionExpired} generation={p.generation}/>
  </div>
  <label className="filter-field"><span>Model</span>
   <FilterSelect aria-label="Model" value={p.model} disabled={!p.section || !p.from || !p.models.length} onChange={e=>p.onModel(e.target.value)}>
    <option value="">เลือก Model</option>
    {p.models.map(m=><option key={m} value={m}>{m}</option>)}
   </FilterSelect>
  </label>
  <label className="filter-field"><span>จุดตรวจ</span>
   <FilterSelect aria-label="จุดตรวจ" value={p.point} disabled={!p.section || !p.model || !p.points.length} onChange={e=>p.onPoint(e.target.value)}>
    <option value="">เลือกจุดตรวจ</option>
    {p.points.map(point=><option key={point.point_id} value={point.point_id}>{point.label}</option>)}
   </FilterSelect>
  </label>
 </fieldset>;
}
