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
type Selection={section:''|SectionId;model:string;part:string;point:string;axis:string};
const blank:Selection={section:'',model:'',part:'',point:'',axis:''};
function validate(value:unknown):Selection|null {
 if(!record(value))return null;
 const section=value.section==='center'||value.section==='arm'||value.section==='boom'?value.section:'';
 const model=section?textValue(value.model):'',point=model?textValue(value.point):'';
 return {section,model,part:model?textValue(value.part):'',point,axis:point?textValue(value.axis):''};
}
export function DistributionPage({onSessionExpired,userId}:{onSessionExpired:()=>void;userId?:string}){
 const [initial]=useState(()=>readPreference(userId,'distribution',validate,blank));
 const [section,setSection]=useState<''|SectionId>(initial.section);
 const [retry,setRetry]=useState(0);
 const [model,setModel]=useState(initial.model),[part,setPart]=useState(initial.part);
 const [point,setPoint]=useState(initial.point),[axis,setAxis]=useState(initial.axis);
 const freshness=useDashboardFreshness(onSessionExpired);
 const {initialized,generation}=freshness;
 const sectionKey=initialized&&section?section:null;
 const modelRead=useDashboardQuery(sectionKey,generation,retry,signal=>dashboardService.distributionModels(section as SectionId,signal),onSessionExpired);
 const groupRead=useDashboardQuery(sectionKey,0,retry,signal=>dashboardService.distributionGroups(section as SectionId,signal),onSessionExpired);
 const models=modelRead.data??[],groups=groupRead.data??[];
 const modelGone=Boolean(model&&modelRead.data&&!modelRead.loading&&!modelRead.error&&!models.includes(model));
 const pointGone=Boolean(point&&groupRead.data&&!groupRead.loading&&!groupRead.error&&!groups.some(group=>group.id===point));
 const modelKey=sectionKey&&models.includes(model)?JSON.stringify([section,model]):null;
 const partsRead=useDashboardQuery(modelKey,generation,retry,
  signal=>dashboardService.distributionParts(section as SectionId,model,signal),onSessionExpired,!modelRead.loading&&!modelRead.error);
 const parts=partsRead.data??[];
 const activePart=part
  ? parts.find(option=>option.toUpperCase()===part.toUpperCase())??part
  : parts.length===1?parts[0]:'';
 const partAvailable=parts.includes(activePart);
 const partGone=Boolean(part&&partsRead.data&&!partsRead.loading&&!partsRead.error&&!partAvailable);
 const snapshotRead=useDashboardQuery(modelKey&&partAvailable?JSON.stringify([section,model,activePart]):null,
  generation,retry,signal=>dashboardService.distribution(section as SectionId,model,signal,activePart),onSessionExpired,
  !modelRead.loading&&!modelRead.error&&!partsRead.loading&&!partsRead.error);
 const snapshot=snapshotRead.data;
 const loading=groupRead.loading||modelRead.loading||partsRead.loading||snapshotRead.loading;
 const error=snapshotRead.error?'อ่านข้อมูลล่าสุดไม่สำเร็จ กรุณาลองอีกครั้ง':'';
 const optionsError=groupRead.error||modelRead.error||partsRead.error?'โหลดรายการตัวกรองล่าสุดไม่สำเร็จ':'';
 useEffect(()=>{writePreference(userId,'distribution',{section,model,part,point,axis});},[userId,section,model,part,point,axis]);
 const onModel=(value:string)=>{setModel(value);setPart('');setPoint('');setAxis('');};
 const onSection=(value:''|SectionId)=>{setSection(value);onModel('');};
 const selected=modelGone||pointGone?undefined:snapshot?.groups.find(group=>group.id===point);
 const activeComponent=axis?selected?.components.find(component=>component.id===axis):selected?.components[0];
 const axisGone=Boolean(axis&&selected&&!activeComponent);
 const chosen=Boolean(section&&model&&partAvailable&&point);

 return <main className="content dashboard pc-ref">
  <div className="container">
   <header className="top">
    <div>
     <h1>{pageLabels.distribution}</h1>
     <p>วิเคราะห์รถสูงสุด 30 คันล่าสุดตามเวลาลงทะเบียน โดยอิง MIN/MAX จาก Check Sheet ล่าสุดของ Part No. ที่เลือก</p>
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
      <label htmlFor="pc-part">Part No.</label>
      <FilterSelect id="pc-part" value={activePart} disabled={!model||parts.length===0}
       onChange={event=>setPart(event.target.value)}>
       <option value="">เลือก Part No.</option>
       {partGone&&<option value={part} disabled>{part} · ไม่พบข้อมูล</option>}
       {parts.map(value=><option key={value} value={value}>{value}</option>)}
      </FilterSelect>
     </div>
     <div className="filter-field">
      <label htmlFor="pc-point">จุดตรวจ Measurement</label>
      <FilterSelect id="pc-point" aria-label="จุดตรวจ Measurement" value={point}
       disabled={!partAvailable||groups.length===0}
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
   {partGone&&<p role="status">ไม่พบ Part No. ที่เลือกในข้อมูลล่าสุด</p>}
   {pointGone&&<p role="status">ไม่พบจุดตรวจที่เลือกในข้อมูลล่าสุด</p>}
   {axisGone&&<p role="status">ไม่พบแกนที่เลือกในข้อมูลล่าสุด</p>}
   <section className="panel points" aria-label="กราฟการกระจายค่า Measurement">
    <div className="point-hd">
     <div>
      <h2>{selected?.label??'จุดตรวจ Measurement'}</h2>
     </div>
    </div>
    {error&&selected&&<button type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button>}
    {error&&!selected?<div className="pc-empty" role="alert">{error}
     <div><button type="button" onClick={()=>setRetry(value=>value+1)}>ลองอีกครั้ง</button></div>
    </div>:section&&!loading&&models.length===0?<div className="pc-empty" role="status">ไม่พบ Model สำหรับ Section นี้</div>:
    modelKey&&!loading&&!optionsError&&parts.length===0?<div className="pc-empty" role="status">ไม่พบ Part No. ใน Check Sheet ของ Model นี้</div>:
    !chosen?<div className="pc-empty" role="status">เลือก Section → Model → Part No. → จุดตรวจ Measurement เพื่อดูกราฟ</div>:
     loading&&!selected?<div className="pc-empty" role="status">กำลังอ่านข้อมูลการตรวจสอบ...</div>:
     snapshot?.count===0?<div className="pc-empty" role="status">ไม่พบรถที่ผ่านเงื่อนไขสำหรับ Part No. นี้ · 0/30 คัน</div>:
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
         samples={activeComponent.samples} cohort={snapshot.vehicles} reference={activeComponent.reference}/>
       </div>}
      </div>
     </div>:<div className="pc-empty" role="status">ยังไม่มีผลการคำนวณ</div>}
   </section>
  </div>
 </main>;
}
