import { lazy, Suspense, useEffect, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import { readPreference, writePreference, record, textValue, validDate } from '../../lib/ui-preferences';
import { dashboardService, DashboardError } from './dashboard-service';
import type { DashboardResult, RangeResult, PeriodAvailability, PeriodMode, Point, Section, SectionId } from './dashboard-types';
import { calendarRange } from './CalendarPicker';
import { DashboardFilters, thaiDate } from './DashboardFilters';
import { isBoomUnavailable, useBoomAvailability } from './use-boom-availability';
import { BoomSourceNotice } from './BoomSourceNotice';
import { CenterSourceNotice } from './CenterSourceNotice';
import { ChartNoAxesCombined, ListFilter, LoaderCircle } from 'lucide-react';
import './dashboard-modern.css';

const MeasurementChart=lazy(()=>import('./MeasurementChart').then(module=>({default:module.MeasurementChart})));
const ChoiceChart=lazy(()=>import('./ChoiceChart').then(module=>({default:module.ChoiceChart})));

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
 const [sections,setSections]=useState<Section[]>([]);
 const [sectionChoice,setSection]=useState<SectionId|''>(initial.section);
 const [months,setMonths]=useState<string[]>([]);
 const [availability,setAvailability]=useState<PeriodAvailability|null>(null);
 const [period,setPeriod]=useState<PeriodMode>(initial.period);
 const [from,setFrom]=useState(initial.from),[to,setTo]=useState(initial.to);
 const [models,setModels]=useState<string[]>([]),[model,setModel]=useState(initial.model);
 const [points,setPoints]=useState<Point[]>([]),[point,setPoint]=useState(initial.point);
 const [dailyResult,setDailyResult]=useState<DashboardResult|null>(null);
 const [rangeResult,setRangeResult]=useState<RangeResult|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState<Error|null>(null),[retry,setRetry]=useState(0);
 const {available:boomAvailable,invalidate:invalidateBoom}=useBoomAvailability(retry);
 const section=sectionChoice==='boom'&&!boomAvailable?'':sectionChoice;
 const sectionAvailable=section==='boom'||sections.some(item=>item.id===section&&item.available);
 useEffect(()=>{writePreference(userId,'detailed',{section:sectionChoice,period,from,to,model,point});},[userId,sectionChoice,period,from,to,model,point]);
 useEffect(()=>{
  const controller=new AbortController();
  setError(null);
  void dashboardService.sections(controller.signal).then(rows=>{
   if(!controller.signal.aborted)setSections(rows);
  }).catch(e=>{
   if(controller.signal.aborted)return;
   if(e instanceof ApiError&&e.status===401)onSessionExpired();
   else setError(e instanceof DashboardError?e:new Error('ไม่สามารถโหลดรายการ Section ได้'));
   setLoading(false);
  });
  return()=>controller.abort();
 },[retry,onSessionExpired]);
 useEffect(()=>{
  if(!section||!sectionAvailable)return;
  const selected=section;
  const controller=new AbortController();let active=true;
  async function load(){
   setLoading(true);setError(null);
   try{
    if(!active)return;
    const [nextMonths,nextPoints]=await Promise.all([
     dashboardService.availableMonths(selected,controller.signal),
     dashboardService.points(selected,controller.signal),
    ]);
    if(!active)return;setMonths(nextMonths);setPoints(nextPoints);
    if(!from||!to)return;
    const [nextModels,nextAvailability]=await Promise.all([
     period==='day' ? dashboardService.models(selected,from,controller.signal)
      : dashboardService.modelsRange(selected,from,to,controller.signal),
     dashboardService.periodAvailability(selected,from,to,controller.signal),
    ]);
    if(!active)return;setModels(nextModels);setAvailability(nextAvailability);
    if(model&&!nextModels.includes(model)){setModel('');setPoint('');return;}
    if(point&&!nextPoints.some(item=>item.point_id===point)){setPoint('');return;}
    if(!model||!point)return;
    if(period==='day'){
     const next=await dashboardService.result(selected,from,model,point,controller.signal);
     if(active)setDailyResult(next);
    }else{
     const next=await dashboardService.rangeResult(selected,from,to,model,point,controller.signal);
     if(active)setRangeResult(next);
    }
   }catch(e){
    if(!active)return;
    if(e instanceof ApiError&&e.status===401){onSessionExpired();return;}
    if(section==='boom'){
     setDailyResult(null);setRangeResult(null);
     if(isBoomUnavailable(e))invalidateBoom();
    }
    setError(e instanceof DashboardError?e:new Error('ไม่สามารถติดต่อบริการได้ในขณะนี้ กรุณาลองอีกครั้ง'));
   }finally{if(active)setLoading(false);}
  }
  void load();return()=>{active=false;controller.abort();};
 },[section,sectionAvailable,period,from,to,model,point,retry,onSessionExpired,invalidateBoom]);
 const resetResult=()=>{setDailyResult(null);setRangeResult(null);};
 const selectSection=(value:SectionId|'')=>{
  if(value==='boom'&&!boomAvailable)return;
  setSection(value);setFrom('');setTo('');setPeriod('day');setModel('');setPoint('');
  setMonths([]);setAvailability(null);setModels([]);setPoints([]);resetResult();
 };
 const selectRange=(mode:PeriodMode,start:string,end:string)=>{
  const nextPeriod=start===end?'day':mode;
  if(nextPeriod===period && start===from && end===to)return;
  setPeriod(nextPeriod);setFrom(start);setTo(end);
  setModel('');setPoint('');setModels([]);setAvailability(null);resetResult();
 };
 const selectedPoint=points.find(p=>p.point_id===point);
 const hasSelection=Boolean(section&&from&&to&&model&&point);
 const result=section?(period==='day'?dailyResult:rangeResult):null;
 const periodCaption=from?(from===to?thaiDate(from):thaiDate(from)+' – '+thaiDate(to)):'';
 const noData=hasSelection&&!loading&&!error&&(!result||result.count===0);
 const selectedDays=from&&to?Math.round((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000)+1:0;
 const dateNotice=availability && from && to && !error && !loading
  ? availability.days_with_data===0 ? 'ไม่พบข้อมูลบันทึกของ '+section.toUpperCase()+' ในวันที่หรือช่วงเวลาที่เลือก'
   : availability.candidate_count===0 ? 'พบข้อมูลบันทึก แต่ไม่มีรายการที่ระบุ Model และ Serial พร้อมวิเคราะห์'
   : availability.days_with_data<selectedDays ? 'ช่วงเวลานี้มีข้อมูลบันทึก '+availability.days_with_data+' จาก '+selectedDays+' วัน (บางวันไม่มีข้อมูล)'
   : 'พบข้อมูลบันทึก '+availability.days_with_data+' วันในช่วงที่เลือก · ต้องเลือก Model และจุดตรวจเพื่อประเมินความครบ'
  : '';
 return <main className="content dashboard">
  <div className="dashboard-title-row"><div><h1>แดชบอร์ดแนวโน้มการตรวจ CNC</h1>
   <p>เลือกข้อมูลเพื่อดูผลตรวจรายคันและแนวโน้มของแต่ละจุดตรวจ</p></div></div>
  <section className="dashboard-workspace" aria-label="พื้นที่วิเคราะห์ผลตรวจ">
   <div className="workspace-intro"><div><span className="section-kicker">01 <span>/</span> กำหนดเงื่อนไข</span>
    <h2>เลือกข้อมูลที่ต้องการวิเคราะห์</h2>
    <p>รายวัน: 30 คันล่าสุด · หลายวัน: ทุก Serial ที่ผ่านเงื่อนไขในช่วงเวลาที่เลือก</p></div>
    <span className="workspace-indicator">FILTER PARAMETERS</span></div>
   <DashboardFilters sections={sections.map(item=>item.id==='boom'?{...item,available:boomAvailable}:item)} section={section} months={months} from={from} to={to} period={period}
    onSessionExpired={onSessionExpired}
    models={models} model={model} points={points} point={point} onSection={selectSection} onRange={selectRange}
    onModel={value=>{setModel(value);setPoint('');resetResult();}}
    onPoint={value=>{setPoint(value);resetResult();}}/>
   {dateNotice&&<p className="dashboard-date-notice" role="status">{dateNotice}</p>}
   {selectedPoint&&<p className="dashboard-selected-point">จุดตรวจที่เลือก: <strong>{selectedPoint.label}</strong></p>}
  </section>
  <section className="dashboard-analysis" aria-label="ผลการวิเคราะห์">
   <div className="workspace-intro analysis-intro"><div><span className="section-kicker">02 <span>/</span> ผลการตรวจ</span>
    <h2>{selectedPoint?.label??'แนวโน้มการตรวจ CNC'}</h2>
    <p>{hasSelection?<>{section.toUpperCase()} <span aria-hidden="true">•</span> {model} <span aria-hidden="true">•</span> {periodCaption}</>:
     'เลือกเงื่อนไขให้ครบก่อนแสดงผลการตรวจ'}</p></div>
    <div className="analysis-meta"><span className="analysis-meta-label">{period==='day'?'LATEST VALID VEHICLES':'ELIGIBLE UNIQUE SERIALS'}</span>
     <strong>{result?.count??'—'} <small>{period==='day'?'/ 30 คัน':'คัน'}</small></strong></div></div>
   {!error&&!loading&&<BoomSourceNotice source={result?.boom_source}/>}
   {!error&&!loading&&section==='center'&&<CenterSourceNotice source={result?.center_source}/>}
   {error?<div className="empty" role="alert"><p>ไม่สามารถโหลดข้อมูล Dashboard ได้</p>
     <p>{error.message}</p>{error instanceof DashboardError&&<p>รหัส: {error.code}{error.requestId?' · Request ID: '+error.requestId:''}</p>}
     <button className="button primary" type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button></div>
   :!hasSelection?<div className="empty dashboard-empty" role="status"><span className="empty-icon"><ListFilter size={30} aria-hidden="true"/></span>
     <h2>กรุณาเลือกเงื่อนไขก่อนแสดงผล</h2><p>เลือก Section → วันที่หรือช่วงเวลา → Model → จุดตรวจ ให้ครบ</p></div>
   :loading?<div className="empty loading-state" role="status"><LoaderCircle className="spinning" size={28} aria-hidden="true"/>
     <p>กำลังโหลดและตรวจความครบของข้อมูล…</p></div>
   :noData?<div className="empty dashboard-empty"><ChartNoAxesCombined size={32} aria-hidden="true"/>
     <h2>ไม่พบรถที่มีข้อมูลครบตามเงื่อนไข</h2><p>ลองเลือกช่วงเวลา รุ่น หรือจุดตรวจอื่นจากตัวกรองด้านบน</p></div>
   :result?<div className="dashboard-result">
     <Suspense fallback={<p role="status">กำลังโหลดกราฟ…</p>}>
      {result.kind==='measurement'?<MeasurementChart key={[section,period,from,to,model,point].join(':')} section={section||undefined} items={result.items}/>:
       <ChoiceChart key={[section,period,from,to,model,point].join(':')} result={result}/>}
     </Suspense>
    </div>:null}
  </section>
  <footer className="dashboard-footnote">CNC INSPECTION TREND <span>·</span>
   UNIQUE COMPLETE SERIALS <span>·</span> DATA FROM SELECTED PERIOD
   {showDemoFooter&&<> <span>·</span> DEMO MODE</>}</footer>
 </main>;
}
