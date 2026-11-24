import { useEffect, useRef, useState } from 'react';
import { readPreference, writePreference, record, textValue } from '../../lib/ui-preferences';
import { ApiError } from '../../lib/account-service';
import { dashboardService } from '../dashboard/dashboard-service';
import type { SectionId } from '../dashboard/dashboard-types';
import { isBoomUnavailable, useBoomAvailability } from '../dashboard/use-boom-availability';
import { BoomSourceNotice } from '../dashboard/BoomSourceNotice';
import { CenterSourceNotice } from '../dashboard/CenterSourceNotice';
import type { DistributionGroupOption, DistributionSnapshot } from './distribution-types';
import { DistributionCurve } from './DistributionCurve';
import { startDistributionPolling } from './distribution-poll';
import '../dashboard/dashboard-modern.css';
import './distribution.css';

/**
 * Visual layout comes from Process_Capability_UI_Reference.html.
 * Its synthetic DEMO scenario/edge switches are intentionally absent.
 * Sec234 keeps the newer owner-approved one-axis button interaction.
 */
type Selection={section:''|SectionId;model:string;point:string;axis:string};
const blank:Selection={section:'',model:'',point:'',axis:''};
function validate(value:unknown):Selection|null {
 if(!record(value))return null;
 const section=value.section==='center'||value.section==='arm'||value.section==='boom'?value.section:'';
 const model=section?textValue(value.model):'',point=model?textValue(value.point):'';
 return {section,model,point,axis:point?textValue(value.axis):''};
}
export function DistributionPage({onSessionExpired,userId}:{onSessionExpired:()=>void;userId?:string}){
 const [initial]=useState(()=>readPreference(userId,'distribution',validate,blank));
 const [sectionChoice,setSection]=useState<''|SectionId>(initial.section);
 const [retry,setRetry]=useState(0);
 const {available:boomAvailable,invalidate:invalidateBoom}=useBoomAvailability(retry);
 const section=sectionChoice==='boom'&&!boomAvailable?'':sectionChoice;
 const [models,setModels]=useState<string[]>([]);
 const [model,setModel]=useState(initial.model),[point,setPoint]=useState(initial.point),[axis,setAxis]=useState(initial.axis);
 const [modelsReady,setModelsReady]=useState(''),[groupsReady,setGroupsReady]=useState('');
 const selectedRef=useRef({point,axis}); selectedRef.current={point,axis};
 const [groups,setGroups]=useState<DistributionGroupOption[]>([]);
 const [snapshot,setSnapshot]=useState<DistributionSnapshot|null>(null);
 const [loading,setLoading]=useState(false),[error,setError]=useState('');
 useEffect(()=>{writePreference(userId,'distribution',{section:sectionChoice,model,point,axis});},[userId,sectionChoice,model,point,axis]);
 useEffect(()=>{
  if(!section)return;
  const c=new AbortController();let active=true;
  setLoading(true);setError('');setGroupsReady('');
  void dashboardService.distributionGroups(section,c.signal)
   .then(groups=>{if(active){setGroups(groups);const {point:currentPoint,axis:currentAxis}=selectedRef.current;const group=groups.find(item=>item.id===currentPoint);if(currentPoint&&!group){setPoint('');setAxis('');}else if(currentAxis&&group&&!group.components.some(item=>item.id===currentAxis))setAxis('');setGroupsReady(section);}})
   .catch(e=>{
    if(!active||c.signal.aborted)return;
    if(e instanceof ApiError&&e.status===401)onSessionExpired();
    else setError('โหลดตัวเลือก Section ไม่สำเร็จ');
    if(section==='boom'&&isBoomUnavailable(e))invalidateBoom();
   })
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;c.abort();};
 },[section,retry,onSessionExpired,invalidateBoom]);
 useEffect(()=>{
  if(!section)return;
  const c=new AbortController();let active=true;
  setLoading(true);setError('');
  setModelsReady('');
  void dashboardService.distributionModels(section,c.signal).then(data=>{if(active){setModels(data);if(model&&!data.includes(model)){setModel('');setPoint('');setAxis('');}setModelsReady(section);}})
   .catch(e=>{
    if(!active||c.signal.aborted)return;
    if(e instanceof ApiError&&e.status===401)onSessionExpired();
    else setError('โหลดรายการ Model ไม่สำเร็จ');
    if(section==='boom'&&isBoomUnavailable(e))invalidateBoom();
   })
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;c.abort();};
 },[section,retry,onSessionExpired,invalidateBoom]);
 useEffect(()=>{
  if(!section||!model||modelsReady!==section||groupsReady!==section||!models.includes(model))return;
  const poll=startDistributionPolling({
   read:signal=>dashboardService.distribution(section,model,signal),
   publish:data=>{setSnapshot(data);setError('');},
   fail:e=>{
    setSnapshot(null);
    if(e instanceof ApiError&&e.status===401)onSessionExpired();
    else setError('อ่านข้อมูลล่าสุดไม่สำเร็จ กรุณาลองอีกครั้ง');
    if(section==='boom'&&isBoomUnavailable(e))invalidateBoom();
   },
   hidden:()=>document.hidden,
  });
  document.addEventListener('visibilitychange',poll.visibilityChanged);
  return()=>{poll.stop();document.removeEventListener('visibilitychange',poll.visibilityChanged);};
 },[section,model,retry,onSessionExpired,modelsReady,models,groupsReady,invalidateBoom]);
 const onSection=(value:''|SectionId)=>{
  if(value==='boom'&&!boomAvailable)return;
  setSection(value);setModelsReady('');setGroupsReady('');setModels([]);setModel('');setPoint('');setAxis('');setGroups([]);setSnapshot(null);setError('');
 };
 const onModel=(value:string)=>{setModel(value);setPoint('');setAxis('');setSnapshot(null);setError('');};
 const selected=snapshot?.groups.find(group=>group.id===point);
 const activeComponent=selected?.components.find(component=>component.id===axis)??selected?.components[0];
 const chosen=Boolean(section&&model&&point);
 const cohort=snapshot?.vehicles.map(vehicle=>vehicle.reportId)??[];

 return <main className="content dashboard pc-ref">
  <div className="container">
   <header className="top">
    <div>
     <div className="eyebrow">CNC Inspection / Process Direction</div>
     <h1>Process Capability Analysis</h1>
     <p>แนวโน้มจากรถ 30 คันล่าสุดแบบต่อเนื่อง · ตรวจสอบทุก 15 วินาที</p>
    </div>
    <span className="demo">● READ-ONLY SOURCE</span>
   </header>
   <section className="panel filters" aria-labelledby="pc-filters-title">
    <h2 id="pc-filters-title" className="section-title">⌕ &nbsp; เลือกข้อมูลที่ต้องการวิเคราะห์</h2>
    <div className="filter-grid">
     <div className="field">
      <label htmlFor="pc-section">Section</label>
      <select id="pc-section" aria-label="Section" value={section}
       onChange={event=>onSection(event.target.value as ''|SectionId)}>
       <option value="">เลือก Section</option>
       <option value="center">CENTER</option>
       <option value="arm">ARM</option>
       <option value="boom" disabled={!boomAvailable}>{boomAvailable?'BOOM':'BOOM · ยังไม่พร้อม'}</option>
      </select>
     </div>
     <div className="field">
      <label htmlFor="pc-model">Model</label>
      <select id="pc-model" aria-label="Model" value={model}
       disabled={!section||loading||models.length===0} onChange={event=>onModel(event.target.value)}>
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
    <BoomSourceNotice source={section==='boom'?snapshot?.boom_source:undefined}/>
    {section==='center'&&<CenterSourceNotice source={snapshot?.center_source}/>}
    {error?<div className="pc-empty" role="alert">{error}
     <div><button type="button" onClick={()=>setRetry(value=>value+1)}>ลองอีกครั้ง</button></div>
    </div>:section&&!loading&&models.length===0?<div className="pc-empty" role="status">ไม่พบ Model สำหรับ Section นี้</div>:
    !chosen?<div className="pc-empty" role="status">เลือก Section → Model → จุดตรวจ Measurement เพื่อดูกราฟ</div>:
     loading?<div className="pc-empty" role="status">กำลังอ่านข้อมูลการตรวจสอบ...</div>:
     snapshot?.count===0?<div className="pc-empty" role="status">ไม่พบรถที่ผ่านเงื่อนไขสำหรับ Model นี้</div>:
     snapshot&&selected?<div>
      {snapshot.count<30&&<p className="pc-alert" role="status">
       ใช้ข้อมูลรถจริง {snapshot.count} คัน จากสูงสุด 30 คัน · {snapshot.count>=2?
        'คำนวณ Mean และ Sample SD ตามจำนวนรถที่มีจริง':
        'มีรถน้อยกว่า 2 คัน จึงยังคำนวณ Sample SD ไม่ได้'} · ไม่มีการเติมรถจาก Model อื่น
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
         samples={activeComponent.samples} cohort={cohort} section={snapshot.section}/>
       </div>}
      </div>
      <details className="cohort">
       <summary>ดูรายชื่อรถ {snapshot.count} คันที่ใช้ร่วมกันทุกกราฟ</summary>
       <p>รถและ Report ID มาจาก PostgreSQL แบบ Read-only ภายใต้ Section และ Model ที่เลือก เรียงจากเก่าไปใหม่
        เปลี่ยนแกนแล้วไม่เปลี่ยนชุดรถ และไม่ดึงรถคันอื่นมาแทน</p>
       <div className="identities">
        {snapshot.vehicles.map((vehicle,index)=><div className="id-chip" key={vehicle.reportId}
         title={`Report ID: ${vehicle.reportId} · ${vehicle.registeredAt}`}>
         #{String(index+1).padStart(2,'0')}<br/>{vehicle.serial}<br/>Report ID: {vehicle.reportId}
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
   <div className="footer-note">Source-backed Process Capability · Data from authorized rolling inspection cohort · No DEMO measurement data</div>
  </div>
 </main>;
}
