import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import { dashboardService } from '../dashboard/dashboard-service';
import type { DistributionGroupOption, DistributionSnapshot } from './distribution-types';
import { DistributionCurve } from './DistributionCurve';
import '../dashboard/dashboard-modern.css';
import './distribution.css';

/**
 * Previous complete inspection day is yesterday in Asia/Bangkok (UTC+07).
 * Date selection is intentionally disabled for this Process Capability menu.
 */
export function previousBangkokDay(now:Date=new Date()):string{
 return new Date(now.getTime()-17*60*60*1000).toISOString().slice(0,10);
}

/**
 * Visual layout comes from Process_Capability_UI_Reference.html.
 * Its synthetic DEMO scenario/edge switches are intentionally absent.
 * Sec234 keeps the newer owner-approved one-axis button interaction.
 */
export function DistributionPage({onSessionExpired}:{onSessionExpired:()=>void}){
 const [section,setSection]=useState<''|'center'|'arm'>('');
 const [day,setDay]=useState(()=>previousBangkokDay()),[models,setModels]=useState<string[]>([]);
 const [model,setModel]=useState(''),[point,setPoint]=useState(''),[axis,setAxis]=useState('');
 const [groups,setGroups]=useState<DistributionGroupOption[]>([]);
 const [snapshot,setSnapshot]=useState<DistributionSnapshot|null>(null);
 const [loading,setLoading]=useState(false),[error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  const update=()=>{
   const next=previousBangkokDay();
   if(next!==day){setDay(next);setModels([]);setModel('');setPoint('');setAxis('');setSnapshot(null);}
  };
  const timer=window.setInterval(update,60_000);
  return()=>window.clearInterval(timer);
 },[day]);
 useEffect(()=>{
  if(!section)return;
  const c=new AbortController();let active=true;
  setLoading(true);setError('');
  void dashboardService.distributionGroups(section,c.signal)
   .then(groups=>{if(active)setGroups(groups);})
   .catch(e=>{if(active&&!c.signal.aborted){if(e instanceof ApiError&&e.status===401)onSessionExpired();else setError('โหลดตัวเลือก Section ไม่สำเร็จ');}})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;c.abort();};
 },[section,retry,onSessionExpired]);
 useEffect(()=>{
  if(!section||!day)return;
  const c=new AbortController();let active=true;
  setLoading(true);setError('');
  void dashboardService.models(section,day,c.signal).then(data=>{if(active)setModels(data);})
   .catch(e=>{if(active&&!c.signal.aborted){if(e instanceof ApiError&&e.status===401)onSessionExpired();else setError('โหลดรายการ Model ไม่สำเร็จ');}})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;c.abort();};
 },[section,day,retry,onSessionExpired]);
 useEffect(()=>{
  if(!section||!day||!model)return;
  const c=new AbortController();let active=true;
  setLoading(true);setError('');
  void dashboardService.distribution(section,day,model,c.signal).then(data=>{if(active)setSnapshot(data);})
   .catch(e=>{if(active&&!c.signal.aborted){if(e instanceof ApiError&&e.status===401)onSessionExpired();else setError('อ่านข้อมูลวิเคราะห์ไม่สำเร็จ');}})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;c.abort();};
 },[section,day,model,retry,onSessionExpired]);
 const onSection=(value:''|'center'|'arm')=>{setSection(value);setModels([]);setModel('');setPoint('');setAxis('');setGroups([]);setSnapshot(null);setError('');};
 const onModel=(value:string)=>{setModel(value);setPoint('');setAxis('');setSnapshot(null);setError('');};
 const selected=snapshot?.groups.find(group=>group.id===point);
 const activeComponent=selected?.components.find(component=>component.id===axis)??selected?.components[0];
 const chosen=Boolean(section&&day&&model&&point);
 const cohort=snapshot?.vehicles.map(vehicle=>vehicle.reportId)??[];
 const count=snapshot?.count;

 return <main className="content dashboard pc-ref">
  <div className="container">
   <header className="top">
    <div>
     <div className="eyebrow">CNC Inspection / Process Direction</div>
     <h1>Process Capability Analysis</h1>
     <p>แนวโน้มค่าการวัดจากรถสูงสุด 30 คันล่าสุด · วันก่อนหน้า (เวลาไทย)</p>
    </div>
    <span className="demo">● READ-ONLY SOURCE</span>
   </header>
   <section className="panel filters" aria-labelledby="pc-filters-title">
    <h2 id="pc-filters-title" className="section-title">⌕ &nbsp; เลือกข้อมูลที่ต้องการวิเคราะห์</h2>
    <div className="filter-grid">
     <div className="field">
      <label htmlFor="pc-section">Section</label>
      <select id="pc-section" aria-label="Section" value={section}
       onChange={event=>onSection(event.target.value as ''|'center'|'arm')}>
       <option value="">เลือก Section</option>
       <option value="center">CENTER</option>
       <option value="arm">ARM</option>
      </select>
     </div>
     <div className="field">
      <label htmlFor="pc-date">วันก่อนหน้า (อัตโนมัติ)</label>
      <output id="pc-date" className="pc-date-readonly" data-source-day={day}>{day}</output>
     </div>
     <div className="field">
      <label htmlFor="pc-model">Model</label>
      <select id="pc-model" aria-label="Model" value={model}
       disabled={!day||loading||models.length===0} onChange={event=>onModel(event.target.value)}>
       <option value="">เลือก Model</option>
       {models.map(value=><option key={value} value={value}>{value}</option>)}
      </select>
     </div>
     <div className="field">
      <label htmlFor="pc-point">จุดตรวจ Measurement</label>
      <select id="pc-point" aria-label="จุดตรวจ Measurement" value={point}
       disabled={!model||loading||groups.length===0}
       onChange={event=>{setPoint(event.target.value);setAxis('');}}>
       <option value="">เลือกจุดตรวจ</option>
       {groups.map(group=><option key={group.id} value={group.id}>{group.label}</option>)}
      </select>
     </div>
    </div>
    <div className="info-strip">
     <div>
      <div className="info-main">{count===undefined?`เลือก Section / Model สำหรับวันที่ ${day}`:`${count} คันล่าสุดของวันที่ ${day}`}</div>
      <div className="info-sub">ทุกแกนของจุดตรวจนี้ใช้รถและเอกสารชุดเดียวกัน คำนวณ Actual ของแต่ละแกนแยกกัน</div>
     </div>
     <span className="count pc-count" aria-label="จำนวนรถที่ใช้วิเคราะห์">{count===undefined?'—':count} / 30</span>
    </div>
    <div className="scenario">
     <span className="name">ข้อมูลสำหรับวิเคราะห์</span>
     <span className="badge-small">โค้งเลื่อนตาม Mean เทียบ Target Midpoint · ตรวจ Actual เทียบ MIN/MAX จริง</span>
    </div>
   </section>
   <section className="panel points" aria-label="กราฟการกระจายค่า Measurement">
    <div className="point-hd">
     <div>
      <h2>{selected?.label??'จุดตรวจ Measurement'}</h2>
      <p>1 จุดตรวจ • แต่ละแกนหรือด้านใช้ Actual, MIN, STD Nominal และ MAX จากรถชุดเดียวกัน</p>
     </div>
     <span className="pill">{selected?`1 จุดตรวจ / ${selected.components.length} แกน`:'เลือกจุดตรวจ'}</span>
    </div>
    {error?<div className="pc-empty" role="alert">{error}
     <div><button type="button" onClick={()=>setRetry(value=>value+1)}>ลองอีกครั้ง</button></div>
    </div>:section&&!loading&&models.length===0?<div className="pc-empty" role="status">ไม่พบข้อมูลของวันที่ {day} สำหรับ Section นี้ · ไม่ดึงข้อมูลวันอื่นมาทดแทน</div>:
    !chosen?<div className="pc-empty" role="status">เลือก Section → Model → จุดตรวจ Measurement เพื่อดูกราฟของวันก่อนหน้า</div>:
     loading?<div className="pc-empty" role="status">กำลังอ่านข้อมูลการตรวจสอบ...</div>:
     snapshot?.count===0?<div className="pc-empty" role="status">ไม่พบรถที่ผ่านเงื่อนไขในวันที่เลือก</div>:
     snapshot&&selected?<div>
      {snapshot.count<30&&<p className="pc-alert" role="status">
       ใช้ข้อมูลรถจริง {snapshot.count} คัน จากสูงสุด 30 คัน · {snapshot.count>=2?
        'คำนวณ Mean และ Sample SD ตามจำนวนรถที่มีจริง':
        'มีรถน้อยกว่า 2 คัน จึงยังคำนวณ Sample SD ไม่ได้'} · ไม่มีการเติมรถจากวันหรือ Model อื่น
      </p>}
      <div className="scenario pc-axis-choice">
       <span className="name">เลือกแกนที่ต้องการดู</span>
       <div className="tabs" role="group" aria-label="เลือกแกน Measurement">
        {selected.components.map(component=><button type="button" key={component.id}
         aria-pressed={activeComponent?.id===component.id}
         onClick={()=>setAxis(component.id)}>{component.label}</button>)}
       </div>
       <span className="badge-small">แต่ละแกนคำนวณแยกกัน · แสดงทีละหนึ่งกราฟ</span>
      </div>
      <div className="chart-grid">
       {activeComponent&&<div className="pc-one-chart">
        <DistributionCurve key={activeComponent.id} label={activeComponent.label}
         samples={activeComponent.samples} cohort={cohort}/>
       </div>}
      </div>
      <details className="cohort">
       <summary>ดูรายชื่อรถ {snapshot.count} คันที่ใช้ร่วมกันทุกกราฟ</summary>
       <p>รถและ Report ID มาจาก PostgreSQL แบบ Read-only ภายใต้ Section, วันก่อนหน้าและ Model ที่เลือก
        เปลี่ยนแกนแล้วไม่เปลี่ยนชุดรถ และไม่ดึงรถคันอื่นมาแทน</p>
       <div className="identities">
        {snapshot.vehicles.map((vehicle,index)=><div className="id-chip" key={vehicle.reportId}
         title={`Report ID: ${vehicle.reportId} · ${vehicle.registeredAt}`}>
         #{String(index+1).padStart(2,'0')}<br/>{vehicle.serial}
        </div>)}
       </div>
      </details>
     </div>:<div className="pc-empty" role="status">ยังไม่มีผลการคำนวณ</div>}
   </section>
   <details className="panel help" aria-label="สูตรคำนวณและข้อจำกัด">
    <summary>สูตรคำนวณและข้อจำกัด</summary>
    <p>หนึ่งแกนใช้ Actual ของรถชุดเดียวกันสูงสุด 30 คัน คำนวณแยกจากแกนอื่น</p>
    <div className="f">Mean = (ผลรวม Actual ทั้ง N ค่า) / N</div>
    <div className="f">Sample SD = √[ Σ(Actual − Mean)² / (N − 1) ]</div>
    <p>Target Midpoint = MIN + (MAX − MIN) / 2 · STD Nominal คงค่าจาก Check Sheet</p>
    <p>Normal PDF ทางสถิติ: <code>f(x) = exp(−0.5 × ((x−Mean)/SampleSD)²) / (SampleSD × √(2π))</code></p>
    <p>ภาพแนวโน้มอาจขยายความกว้างเฉพาะการแสดงผล ดูรายละเอียดใต้กราฟ
     สีใช้ตำแหน่ง Mean เทียบ MIN/MAX ไม่มีการวิเคราะห์สาเหตุหรือทำนายผลกระทบ</p>
    <p className="notice">PostgreSQL Read-only · ภาพแนวโน้มไม่ใช่หลักฐานว่ากระบวนการ Stable หรือ Capable</p>
   </details>
   <div className="footer-note">Source-backed Process Capability · Data from authorized daily inspection cohort · No DEMO measurement data</div>
  </div>
 </main>;
}
