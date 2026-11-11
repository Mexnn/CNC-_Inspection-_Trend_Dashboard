import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';

type Props = { label: string; value: string; min?: string; onChange: (value: string) => void };
const months = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน',
 'กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
const days = ['จ','อ','พ','พฤ','ศ','ส','อา'];
const isoDay = (year: number, month: number, day: number) =>
 `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
const todayBangkok = () => {
 const formatter = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'});
 const parts = formatter.formatToParts(new Date());
 const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
 return `${part('year')}-${part('month')}-${part('day')}`;
};
export const displayThaiDate = (value: string) => {
 if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'เลือกวันที่';
 const [year, month, day] = value.split('-').map(Number);
 return `${day} ${months[month - 1]} ${year + 543}`;
};
export const calendarDays = (year: number, month: number) => {
 const leading = (new Date(Date.UTC(year,month - 1,1)).getUTCDay() + 6) % 7;
 const count = new Date(Date.UTC(year,month,0)).getUTCDate();
 return [...Array.from({length:leading},() => ''),
  ...Array.from({length:count},(_, index) => isoDay(year,month,index+1))];
};
export function SystemErrorDatePicker({ label, value, min, onChange }: Props) {
 const [open,setOpen] = useState(false);
 const [visible,setVisible] = useState(value.slice(0,7) || todayBangkok().slice(0,7));
 const root = useRef<HTMLDivElement>(null);
 const trigger = useRef<HTMLButtonElement>(null);
 const id = useId();
 const [year,month] = visible.split('-').map(Number);
 const currentToday = todayBangkok();
 const selected = value || '';
 useEffect(() => {
  if (!open) return;
  const handlePointer = (event: PointerEvent) => {
   if (!root.current?.contains(event.target as Node)) setOpen(false);
  };
  const handleKey = (event: KeyboardEvent) => {
   if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
  };
  document.addEventListener('pointerdown', handlePointer);
  document.addEventListener('keydown', handleKey);
  return () => {
   document.removeEventListener('pointerdown', handlePointer);
   document.removeEventListener('keydown', handleKey);
  };
 }, [open]);
 const changeMonth = (direction: number) => {
  const d = new Date(Date.UTC(year,month-1+direction,1));
  setVisible(isoDay(d.getUTCFullYear(),d.getUTCMonth()+1,1).slice(0,7));
 };
 const select = (date: string) => {
  onChange(date);
  setOpen(false);
  trigger.current?.focus();
 };
 return <div className="system-filter-field">
  <span className="system-filter-label">{label}</span>
  <div ref={root} className={'system-filter-date' + (open ? ' is-open' : '')}>
   <button ref={trigger} type="button" className="system-filter-trigger system-filter-date-trigger"
    aria-label={label} aria-haspopup="dialog" aria-controls={id} aria-expanded={open}
    onClick={() => { if (!open) setVisible(value.slice(0,7) || todayBangkok().slice(0,7)); setOpen(!open); }}>
    <CalendarDays size={17} aria-hidden="true" />
    <span className={value ? '' : 'is-placeholder'}>{displayThaiDate(value)}</span>
    <ChevronDownGlyph open={open}/>
   </button>
   {open && <div id={id} className="system-filter-calendar" role="dialog" aria-label={'เลือก' + label}>
    <div className="system-filter-calendar-toolbar">
     <button type="button" aria-label="เดือนก่อนหน้า" onClick={() => changeMonth(-1)}><ChevronLeft size={17}/></button>
     <strong>{months[month-1]} {year+543}</strong>
     <button type="button" aria-label="เดือนถัดไป" onClick={() => changeMonth(1)}><ChevronRight size={17}/></button>
    </div>
    <div className="system-filter-calendar-grid" role="group" aria-label="วันในเดือน">
     {days.map(day => <span key={day} className="system-calendar-weekday">{day}</span>)}
     {calendarDays(year,month).map((day,index) => day ?
      <button type="button" key={day} className={[
       'system-calendar-day', day === selected && 'is-selected',day === currentToday && 'is-today',
      ].filter(Boolean).join(' ')}
       aria-label={displayThaiDate(day)}
       aria-pressed={day === selected}
       disabled={Boolean(min && day < min)} onClick={() => select(day)}>{Number(day.slice(-2))}</button> :
      <span key={'gap-'+index} aria-hidden="true"/>)}
    </div>
    <div className="system-filter-calendar-actions">
     <button type="button" onClick={() => select('')}><X size={14}/> ล้างค่า</button>
     <button type="button" disabled={Boolean(min && currentToday < min)} onClick={() => select(currentToday)}>วันนี้</button>
    </div>
   </div>}
  </div>
 </div>;
}
function ChevronDownGlyph({open}:{open:boolean}) {
 return <span aria-hidden="true" className={'system-date-caret'+(open?' is-up':'')}>⌄</span>;
}
