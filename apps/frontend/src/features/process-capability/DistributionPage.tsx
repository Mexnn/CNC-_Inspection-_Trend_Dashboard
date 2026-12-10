import { pageLabels } from '../../lib/page-labels';
import { useEffect, useState } from 'react';
import { readPreference, writePreference, record, textValue } from '../../lib/ui-preferences';
import { useDashboardQuery } from '../dashboard/use-dashboard-query';
import { FilterSelect } from '../../components/FilterSelect';
import { dashboardService } from '../dashboard/dashboard-service';
import type { SectionId } from '../dashboard/dashboard-types';
import { useDashboardFreshness } from '../dashboard/use-dashboard-freshness';
import { FreshnessNotice } from '../dashboard/FreshnessNotice';
import { DistributionCurve } from './DistributionCurve';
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
 const [section,setSection]=useState<''|SectionId>(initial.section);
 const [retry,setRetry]=useState(0);
 const [model,setModel]=useState(initial.model),[point,setPoint]=useState(initial.point),[axis,setAxis]=useState(initial.axis);
 const freshness=useDashboardFreshness(onSessionExpired);
 const {initialized,generation}=freshness;
 const sectionKey=initialized&&section?section:null;
 const modelRead=useDashboardQuery(sectionKey,generation,retry,signal=>dashboardService.distributionModels(section as SectionId,signal),onSessionExpired);
 const groupRead=useDashboardQuery(sectionKey,0,retry,signal=>dashboardService.distributionGroups(section as SectionId,signal),onSessionExpired);
 const models=modelRead.data??[],groups=groupRead.data??[];
 const modelGone=Boolean(model&&modelRead.data&&!modelRead.loading&&!modelRead.error&&!models.includes(model));
 const pointGone=Boolean(point&&groupRead.data&&!groupRead.loading&&!groupRead.error&&!groups.some(group=>group.id===point));
 const snapshotRead=useDashboardQuery(sectionKey&&models.includes(model)?JSON.stringify([section,model]):null,
  generation,retry,signal=>dashboardService.distribution(section as SectionId,model,signal),onSessionExpired,!modelRead.loading&&!modelRead.error);
 const snapshot=snapshotRead.data;
 const loading=groupRead.loading||modelRead.loading||snapshotRead.loading;
 const error=snapshotRead.error?'อ่านข้อมูลล่าสุดไม่สำเร็จ กรุณาลองอีกครั้ง':'';
 const optionsError=groupRead.error||modelRead.error?'โหลดรายการตัวกรองล่าสุดไม่สำเร็จ':'';
 useEffect(()=>{writePreference(userId,'distribution',{section,model,point,axis});},[userId,section,model,point,axis]);
 const onSection=(value:''|SectionId)=>{setSection(value);setModel('');setPoint('');setAxis('');};
 const onModel=(value:string)=>{setModel(value);setPoint('');setAxis('');};
 const selected=modelGone||pointGone?undefined:snapshot?.groups.find(group=>group.id===point);
 const activeComponent=axis?selected?.components.find(component=>component.id===axis):selected?.components[0];
 const axisGone=Boolean(axis&&selected&&!activeComponent);
 const chosen=Boolean(section&&model&&point);

 return <main className="content dashboard pc-ref">
  <div className="container">
   <header className="top">
    <div>
     <h1>{pageLabels.distribution}</h1>
     <p>การกระจายค่าตรวจวัดจากรถสูงสุด 30 คันล่าสุดตามเวลาลงทะเบียน</p>
    </div>
    <FreshnessNotice {...freshness} refreshing={Boolean(snapshot&&loading&&!optionsError)} stale={Boolean(snapshot&&(error||optionsError))}/>
   </header>
   <section className="panel filters" aria-labelledby="pc-filters-title">
    <h2 id="pc-filters-title" className="section-title">เลือกข้อมูลที่ต้องการวิเคราะห์</h2>
    <div className="filter-grid">
     <div className="filter-field">
      <label htmlFor="pc-section">Section</label>
      <FilterSelect id="pc-section" aria-label="Section" value={section}
       onChange={event=>onSection(event.target.value as ''|SectionId)}>
       <option value="">เลือก Section</option>
       <option value="center">CENTER</option>
       <option value="arm">ARM</option>
       <option value="boom">BOOM</option>
      </FilterSelect>
     </div>
     <div className="filter-field">
      <label htmlFor="pc-model">Model</label>
      <FilterSelect id="pc-model" aria-label="Model" value={model}
       disabled={!section||models.length===0} onChange={event=>onModel(event.target.value)}>
       <option value="">เลือก Model</option>
       {modelGone&&<option value={model} disabled>{model} · ไม่พบข้อมูล</option>}
       {models.map(value=><option key={value} value={value}>{value}</option>)}
      </FilterSelect>
     </div>
     <div className="filter-field">
      <label htmlFor="pc-point">จุดตรวจ Measurement</label>
      <FilterSelect id="pc-point" aria-label="จุดตรวจ Measurement" value={point}
       disabled={!model||groups.length===0}
       onChange={event=>{setPoint(event.target.value);setAxis('');}}>
       <option value="">เลือกจุดตรวจ</option>
       {pointGone&&<option value={point} disabled>ไม่พบจุดตรวจที่เลือก</option>}
       {groups.map(group=><option key={group.id} value={group.id}>{group.label}</option>)}
      </FilterSelect>
     </div>
    </div>
   </section>
   {optionsError&&<p role="status">{optionsError} <button type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button></p>}
   {modelGone&&<p role="status">ไม่พบ Model ที่เลือกในข้อมูลล่าสุด</p>}
   {pointGone&&<p role="status">ไม่พบจุดตรวจที่เลือกในข้อมูลล่าสุด</p>}
   {axisGone&&<p role="status">ไม่พบแกนที่เลือกในข้อมูลล่าสุด</p>}
   <section className="panel points" aria-label="กราฟการกระจายค่า Measurement">
    <div className="point-hd">
     <div>
      <h2>{selected?.label??'จุดตรวจ Measurement'}</h2>
      <p>ทุกแกนของจุดตรวจใช้รถชุดเดียวกัน</p>
     </div>
    </div>
    {error&&selected&&<button type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button>}
    {error&&!selected?<div className="pc-empty" role="alert">{error}
     <div><button type="button" onClick={()=>setRetry(value=>value+1)}>ลองอีกครั้ง</button></div>
    </div>:section&&!loading&&models.length===0?<div className="pc-empty" role="status">ไม่พบ Model สำหรับ Section นี้</div>:
    !chosen?<div className="pc-empty" role="status">เลือก Section → Model → จุดตรวจ Measurement เพื่อดูกราฟ</div>:
     loading&&!selected?<div className="pc-empty" role="status">กำลังอ่านข้อมูลการตรวจสอบ...</div>:
     snapshot?.count===0?<div className="pc-empty" role="status">ไม่พบรถที่ผ่านเงื่อนไขสำหรับ Model นี้ · 0/30 คัน</div>:
     snapshot&&selected?<div>
      <div className="scenario pc-axis-choice">
       <span className="name">เลือกแกนที่ต้องการดู</span>
       <div className="tabs" role="group" aria-label="เลือกแกน Measurement">
        {selected.components.map(component=><button type="button" key={component.id}
         aria-pressed={activeComponent?.id===component.id}
         onClick={()=>setAxis(component.id)}>{component.label}</button>)}
       </div>
      </div>
      <div className="chart-grid">
       {activeComponent&&<div className="pc-one-chart">
        <DistributionCurve key={activeComponent.id} label={activeComponent.label}
         samples={activeComponent.samples} cohort={snapshot.vehicles}/>
       </div>}
      </div>
      <details className="cohort">
       <summary>ดูรายชื่อรถ {snapshot.count} คันที่ใช้ร่วมกันทุกกราฟ</summary>
       <p>เรียงตามเวลาลงทะเบียนจากเก่าไปใหม่</p>
       <div className="identities">
        {snapshot.vehicles.map((vehicle,index)=><div className="id-chip" key={vehicle.reportId}
         title={`Report ID: ${vehicle.reportId} · ${vehicle.registeredAt}`}>
         #{String(index+1).padStart(2,'0')}<br/>{vehicle.serial}<br/>Report ID: {vehicle.reportId}
        </div>)}
       </div>
      </details>
     </div>:<div className="pc-empty" role="status">ยังไม่มีผลการคำนวณ</div>}
   </section>
  </div>
 </main>;
}
