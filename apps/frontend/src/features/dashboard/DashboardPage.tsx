import { pageLabels } from '../../lib/page-labels';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useDashboardQuery } from './use-dashboard-query';
import { readPreference, writePreference, record, textValue, validDate } from '../../lib/ui-preferences';
import { dashboardService, DashboardError } from './dashboard-service';
import type { DashboardResult, PeriodMode, RangeResult, SectionId } from './dashboard-types';
import { calendarRange } from './CalendarPicker';
import { DashboardFilters, thaiDate } from './DashboardFilters';
import { useDashboardFreshness } from './use-dashboard-freshness';
import { FreshnessNotice } from './FreshnessNotice';
import { ChartNoAxesCombined, ListFilter, LoaderCircle } from 'lucide-react';
import './dashboard-modern.css';

const MeasurementChart=lazy(()=>import('./charts/MeasurementChart').then(module=>({default:module.MeasurementChart})));
const ChoiceChart=lazy(()=>import('./charts/ChoiceChart').then(module=>({default:module.ChoiceChart})));

type Selection={section:SectionId|'';period:PeriodMode;from:string;to:string;model:string;point:string};
const blank:Selection={section:'',period:'day',from:'',to:'',model:'',point:''};
function validateSelection(value:unknown):Selection|null {
 if(!record(value))return null;
 const section=value.section==='center'||value.section==='arm'||value.section==='boom'?value.section:'';
 if(value.period!=='day'&&value.period!=='week'&&value.period!=='month'&&value.period!=='custom')return null;
 const period=value.period;
 const from=validDate(value.from)?value.from:'',to=validDate(value.to)?value.to:'';
 const expected=from ? calendarRange(period,from,from,to) : ['',''];
 const dates=section&&from&&to&&from<=to&&(Date.parse(to)-Date.parse(from))/86400000<366&&expected[0]===from&&expected[1]===to;
 const model=dates?textValue(value.model):'';
 return {section,period:dates?period:'day',from:dates?from:'',to:dates?to:'',model,point:model?textValue(value.point):''};
}
export function DashboardPage({onSessionExpired,userId,showDemoFooter=true}:{onSessionExpired:()=>void;userId?:string;showDemoFooter?:boolean}){
 const [initial]=useState(()=>readPreference(userId,'detailed',validateSelection,blank));
 const [section,setSection]=useState<SectionId|''>(initial.section);
 const [period,setPeriod]=useState<PeriodMode>(initial.period);
 const [from,setFrom]=useState(initial.from),[to,setTo]=useState(initial.to);
 const [model,setModel]=useState(initial.model),[point,setPoint]=useState(initial.point);
 const [retry,setRetry]=useState(0);
 const freshness=useDashboardFreshness(onSessionExpired);
 const {initialized,generation}=freshness;
 const filterKey=JSON.stringify([section,period,from,to,model,point]);
 useEffect(()=>{writePreference(userId,'detailed',{section,period,from,to,model,point});},[userId,section,period,from,to,model,point]);

 const sectionRead=useDashboardQuery(initialized?'sections':null,0,retry,dashboardService.sections,onSessionExpired);
 const sections=sectionRead.data??[];
 const availableSection=section&&sections.some(item=>item.id===section&&item.available)?section:null;
 const station=availableSection as SectionId;
 const monthRead=useDashboardQuery(availableSection,generation,retry,signal=>dashboardService.availableMonths(station,signal),onSessionExpired);
 const pointRead=useDashboardQuery(availableSection,0,retry,signal=>dashboardService.points(station,signal),onSessionExpired);
 const rangeKey=availableSection&&from&&to?JSON.stringify([availableSection,from,to]):null;
 const modelRead=useDashboardQuery(rangeKey,generation,retry,signal=>period==='day'
  ?dashboardService.models(station,from,signal):dashboardService.modelsRange(station,from,to,signal),onSessionExpired);
 const availabilityRead=useDashboardQuery(rangeKey,generation,retry,signal=>dashboardService.periodAvailability(station,from,to,signal),onSessionExpired);
 const months=monthRead.data??[],points=pointRead.data??[],models=modelRead.data??[];
 const availability=availabilityRead.data;
 const selectedPoint=points.find(item=>item.point_id===point);
 const modelGone=Boolean(model&&modelRead.data&&!modelRead.loading&&!modelRead.error&&!models.includes(model));
 const pointGone=Boolean(point&&pointRead.data&&!pointRead.loading&&!pointRead.error&&!selectedPoint);
 const optionNotice=modelGone?'ไม่พบ Model ที่เลือกในช่วงวันตรวจนี้':pointGone?'ไม่พบจุดตรวจที่เลือกใน Section นี้':'';
 const hasSelection=Boolean(section&&from&&to&&model&&point);
 const resultKey=hasSelection&&availableSection&&models.includes(model)&&selectedPoint?filterKey:null;
 const resultRead=useDashboardQuery<DashboardResult|RangeResult>(resultKey,generation,retry,signal=>period==='day'
  ?dashboardService.result(station,from,model,point,signal)
  :dashboardService.rangeResult(station,from,to,model,point,signal),onSessionExpired,
  !modelRead.loading&&!modelRead.error&&!pointRead.loading&&!pointRead.error);
 const result=optionNotice?null:resultRead.data;
 const error=resultRead.error??modelRead.error??pointRead.error??sectionRead.error??availabilityRead.error??monthRead.error;
 const loading=!initialized||sectionRead.loading||pointRead.loading||modelRead.loading||resultRead.loading;
 const selectSection=(value:SectionId|'')=>{
  setSection(value);setFrom('');setTo('');setPeriod('day');setModel('');setPoint('');
 };
 const selectRange=(mode:PeriodMode,start:string,end:string)=>{
  const nextPeriod=start===end?'day':mode;
  if(nextPeriod===period&&start===from&&end===to)return;
  setPeriod(nextPeriod);setFrom(start);setTo(end);setModel('');setPoint('');
 };
 const periodCaption=from?(from===to?thaiDate(from):thaiDate(from)+' – '+thaiDate(to)):'';
 const noData=hasSelection&&!loading&&!error&&(!result||result.count===0);
 const selectedDays=from&&to?Math.round((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000)+1:0;
 const dateNotice=availability && from && to && !availabilityRead.error && !availabilityRead.loading
  ? availability.days_with_data===0 ? 'ไม่พบข้อมูลบันทึกของ '+section.toUpperCase()+' ในวันที่หรือช่วงเวลาที่เลือก'
   : availability.candidate_count===0 ? 'พบข้อมูลบันทึก แต่ไม่มีรายการที่ระบุ Model และ Serial พร้อมวิเคราะห์'
   : availability.days_with_data<selectedDays ? 'ช่วงเวลานี้มีข้อมูลบันทึก '+availability.days_with_data+' จาก '+selectedDays+' วัน (บางวันไม่มีข้อมูล)'
   : 'พบข้อมูลบันทึก '+availability.days_with_data+' วันในช่วงที่เลือก · ต้องเลือก Model และจุดตรวจเพื่อประเมินความครบ'
  : '';
 return <main className="content dashboard">
  <div className="dashboard-title-row"><div><h1>{pageLabels.dashboard}</h1>
   <p>เลือกข้อมูลเพื่อดูผลตรวจรายคันและแนวโน้มของแต่ละจุดตรวจ</p></div></div>
  <section className="dashboard-workspace" aria-label="พื้นที่วิเคราะห์ผลตรวจ">
   <div className="workspace-intro"><div><span className="section-kicker">01 <span>/</span> กำหนดเงื่อนไข</span>
    <h2>เลือกข้อมูลที่ต้องการวิเคราะห์</h2>
    <p>รายวัน: ตัวอย่างสูงสุด 30 คันล่าสุด · หลายวัน: รายการล่าสุดของแต่ละ Serial ในช่วงวันตรวจ</p></div>
    <span className="workspace-indicator">FILTER PARAMETERS</span></div>
   <DashboardFilters sections={sections} section={section} months={months} from={from} to={to} period={period} generation={generation}
    onSessionExpired={onSessionExpired}
    models={models} model={model} points={points} point={point} onSection={selectSection} onRange={selectRange}
    onModel={value=>{setModel(value);setPoint('');}}
    onPoint={setPoint}/>
   {dateNotice&&<p className="dashboard-date-notice" role="status">{dateNotice}</p>}
   {selectedPoint&&<p className="dashboard-selected-point">จุดตรวจที่เลือก: <strong>{selectedPoint.label}</strong></p>}
  </section>
  <section className="dashboard-analysis" aria-label="ผลการวิเคราะห์">
   <div className="workspace-intro analysis-intro"><div><span className="section-kicker">02 <span>/</span> ผลการตรวจ</span>
    <h2>{selectedPoint?.label??'แนวโน้มการตรวจ CNC'}</h2>
    <p>{hasSelection?<>{section.toUpperCase()} <span aria-hidden="true">•</span> {model} <span aria-hidden="true">•</span> {periodCaption}</>:
     'เลือกเงื่อนไขให้ครบก่อนแสดงผลการตรวจ'}</p></div>
    <div className="analysis-meta"><span className="analysis-meta-label">{period==='day'?'LATEST VALID VEHICLES':'ELIGIBLE UNIQUE SERIALS'}</span>
     <strong>{result?.count??'—'} <small>{period==='day'&&result?.total_count!==undefined?'จาก '+result.total_count+' คัน':'คัน'}</small></strong></div></div>
   <FreshnessNotice {...freshness} refreshing={loading&&Boolean(result)} stale={Boolean(result&&error)}/>
   {error&&result&&<button className="button" type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button>}
   {error&&!result?<div className="empty" role="alert"><p>ไม่สามารถโหลดข้อมูลผลการตรวจได้</p>
     <p>{error.message}</p>{error instanceof DashboardError&&<p>รหัส {error.code}{error.requestId?' · Request ID '+error.requestId:''}</p>}
     <button className="button primary" type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button></div>
   :!hasSelection?<div className="empty dashboard-empty" role="status"><span className="empty-icon"><ListFilter size={30} aria-hidden="true"/></span>
     <h2>กรุณาเลือกเงื่อนไขก่อนแสดงผล</h2><p>เลือก Section → วันที่หรือช่วงเวลา → Model → จุดตรวจ ให้ครบ</p></div>
   :loading&&!result?<div className="empty loading-state" role="status"><LoaderCircle className="spinning" size={28} aria-hidden="true"/>
     <p>กำลังโหลดและตรวจความครบของข้อมูล…</p></div>
   :optionNotice?<p className="empty" role="status">{optionNotice}</p>
   :noData?<div className="empty dashboard-empty"><ChartNoAxesCombined size={32} aria-hidden="true"/>
     <h2>ไม่พบผลตรวจตามเงื่อนไข</h2><p>ลองเลือกช่วงเวลา รุ่น หรือจุดตรวจอื่นจากตัวกรองด้านบน</p></div>
   :result?<div className="dashboard-result">
     <Suspense fallback={<p role="status">กำลังโหลดกราฟ…</p>}>
      {result.kind==='measurement'?<MeasurementChart key={[section,period,from,to,model,point].join(':')} section={section||undefined} items={result.items}/>:
       <ChoiceChart key={[section,period,from,to,model,point].join(':')} result={result}/>}
     </Suspense>
    </div>:null}
  </section>
  <footer className="dashboard-footnote">CNC INSPECTION TREND <span>·</span>
   UNIQUE SERIALS <span>·</span> DATA FROM SELECTED PERIOD
   {showDemoFooter&&<> <span>·</span> DEMO MODE</>}</footer>
 </main>;
}
