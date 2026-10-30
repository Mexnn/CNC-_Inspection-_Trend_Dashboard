import { lazy, Suspense, useEffect, useState } from 'react';
import { ApiError } from './account-service';
import { dashboardService, DashboardError } from './dashboard-service';
import type { DashboardResult, Point, Section, SectionId } from './dashboard-types';
import { DashboardFilters, thaiDate } from './DashboardFilters';
import { ArrowUpRight, ChartNoAxesCombined, CircleDot, Database, ListFilter, LoaderCircle } from 'lucide-react';
import './dashboard-modern.css';

const MeasurementChart = lazy(() => import('./MeasurementChart').then(module => ({default: module.MeasurementChart})));
const ChoiceChart = lazy(() => import('./ChoiceChart').then(module => ({default: module.ChoiceChart})));

export function DashboardPage({onSessionExpired}:{onSessionExpired:()=>void}) {
 const [sections,setSections]=useState<Section[]>([]),[section,setSection]=useState<SectionId|''>('');
 const [dates,setDates]=useState<string[]>([]),[date,setDate]=useState(''),[models,setModels]=useState<string[]>([]),[model,setModel]=useState('');
 const [points,setPoints]=useState<Point[]>([]),[point,setPoint]=useState(''),[result,setResult]=useState<DashboardResult|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState<Error|null>(null),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  async function load(){
   setLoading(true);setError(null);
   try {
    const nextSections=await dashboardService.sections(controller.signal);if(!active)return;setSections(nextSections);
    if(!section){const first=nextSections.find(s=>s.available);if(first)setSection(first.id);return;}
    const [nextDates,nextPoints]=await Promise.all([dashboardService.dates(section,controller.signal),dashboardService.points(section,controller.signal)]);
    if(!active)return;setDates(nextDates);setPoints(nextPoints);
    if(!date){if(nextDates.length)setDate([...nextDates].sort().at(-1) ?? '');return;}
    const nextModels=await dashboardService.models(section,date,controller.signal);if(!active)return;setModels(nextModels);
    if(!model){if(nextModels.length)setModel(nextModels[0]);return;}
    if(!point){const recommended=nextPoints.find(p=>p.kind==='measurement') ?? nextPoints[0];if(recommended)setPoint(recommended.point_id);return;}
    const next=await dashboardService.result(section,date,model,point,controller.signal);
    if(active)setResult(next);
   } catch(e) {
    if(!active)return;
    if(e instanceof ApiError && e.status===401){onSessionExpired();return;}
    setError(e instanceof DashboardError ? e : new Error('ไม่สามารถติดต่อบริการได้ในขณะนี้ กรุณาลองอีกครั้ง'));
   } finally {if(active)setLoading(false);}
  }
  void load();return()=>{active=false;controller.abort();};
 },[section,date,model,point,retry,onSessionExpired]);
 const selectSection=(value:SectionId|'')=>{setSection(value);setDate('');setModel('');setPoint('');setDates([]);setModels([]);setPoints([]);setResult(null);};
 const selectedPoint=points.find(p=>p.point_id===point);
 const hasSelection=Boolean(section&&date&&model&&point);
 return <main className="content dashboard">
  <header className="dashboard-hero">
   <div className="dashboard-hero-top"><span className="hero-overline"><CircleDot size={13} aria-hidden="true"/> CNC QUALITY INTELLIGENCE <span className="hero-divider">/</span> INSPECTION ANALYTICS</span><span className="hero-edition">OPERATIONS WORKSPACE <ArrowUpRight size={13} aria-hidden="true"/></span></div>
   <div className="dashboard-hero-body"><div><h1>ทุกจุดตรวจ <em>มองเห็นแนวโน้ม</em><br/>ในภาพเดียว</h1><p>เจาะลึกผลการตรวจ CNC แยกตาม Section, รุ่น และจุดตรวจ ด้วยข้อมูลรายคันที่ตรวจสอบย้อนกลับได้</p></div><div className="hero-side"><span className="hero-side-line"/><span>DATA VIEW</span><strong>01 / 02</strong><small>CENTER & ARM<br/>INSPECTION</small></div></div>
   <div className="hero-bottom"><span><Database size={15} aria-hidden="true"/> SYNTHETIC SNAPSHOT</span><span>ข้อมูลจำลองสำหรับทดสอบระบบ <b>· ไม่ใช่ข้อมูลสด</b></span></div>
  </header>
  <section className="dashboard-workspace" aria-label="พื้นที่วิเคราะห์ผลตรวจ">
   <div className="workspace-intro"><div><span className="section-kicker">01 <span>/</span> กำหนดเงื่อนไข</span><h2>เลือกข้อมูลที่ต้องการวิเคราะห์</h2><p>ระบบคัดรถที่มีข้อมูลครบทุกจุด แล้วแสดงไม่เกิน 30 คันล่าสุดต่อรุ่นและวัน</p></div><span className="workspace-indicator">FILTER PARAMETERS</span></div>
   <DashboardFilters sections={sections} section={section} dates={dates} date={date} models={models} model={model} points={points} point={point} onSection={selectSection} onDate={value=>{setDate(value);setModel('');setPoint('');setModels([]);setResult(null);}} onModel={value=>{setModel(value);setPoint('');setResult(null);}} onPoint={value=>{setPoint(value);setResult(null);}}/>
  </section>
  <section className="dashboard-analysis" aria-label="ผลการวิเคราะห์">
   <div className="workspace-intro analysis-intro"><div><span className="section-kicker">02 <span>/</span> ผลการตรวจ</span><h2>{selectedPoint?.label ?? 'แนวโน้มการตรวจ CNC'}</h2><p>{hasSelection ? <>{section.toUpperCase()} <span aria-hidden="true">•</span> {model} <span aria-hidden="true">•</span> {thaiDate(date)}</> : 'กำลังเตรียมข้อมูลตามเงื่อนไขที่เลือก'}</p></div><div className="analysis-meta"><span className="analysis-meta-label">LATEST VALID VEHICLES</span><strong>{result?.count ?? '—'} <small>/ 30 คัน</small></strong></div></div>
   {loading ? <div className="empty loading-state" role="status"><LoaderCircle className="spinning" size={28} aria-hidden="true"/><p>กำลังโหลดและตรวจความครบของข้อมูล…</p></div>
    : error ? <div className="empty" role="alert"><p>ไม่สามารถโหลดข้อมูล Dashboard ได้</p><p>{error.message}</p>{error instanceof DashboardError && <p>รหัส: {error.code}{error.requestId ? ` · Request ID: ${error.requestId}` : ''}</p>}<button className="button primary" type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button></div>
    : !hasSelection ? <div className="empty dashboard-empty"><span className="empty-icon"><ListFilter size={30} aria-hidden="true"/></span><h2>ยังไม่พบข้อมูลสำหรับการวิเคราะห์</h2><p>เลือก Section, วันที่, Model และจุดตรวจเพื่อดูผล</p></div>
    : !result || result.count===0 ? <div className="empty dashboard-empty"><ChartNoAxesCombined size={32} aria-hidden="true"/><h2>ไม่พบรถที่มีข้อมูลครบตามเงื่อนไข</h2><p>ลองเลือกวันที่ รุ่น หรือจุดตรวจอื่นจากตัวกรองด้านบน</p></div>
    : <div className="dashboard-result"><Suspense fallback={<p role="status">กำลังโหลดกราฟ…</p>}>{result.kind==='measurement'?<MeasurementChart key={`${section}:${date}:${model}:${point}`} items={result.items}/>:<ChoiceChart key={`${section}:${date}:${model}:${point}`} result={result}/>}</Suspense></div>}
  </section>
  <footer className="dashboard-footnote">CNC INSPECTION TREND <span>·</span> RECORDS ARE FILTERED BY REGISTRATION DAY & MODEL <span>·</span> SYNTHETIC DATA</footer>
 </main>;
}
