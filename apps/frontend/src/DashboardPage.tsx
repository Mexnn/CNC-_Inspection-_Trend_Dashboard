import { lazy, Suspense, useEffect, useState } from 'react';
import { ApiError } from './account-service';
import { dashboardService, DashboardError } from './dashboard-service';
import type { DashboardResult, Point, Section, SectionId } from './dashboard-types';
import { DashboardFilters, thaiDate } from './DashboardFilters';
const MeasurementChart = lazy(() => import('./MeasurementChart').then(module => ({default: module.MeasurementChart})));
const ChoiceChart = lazy(() => import('./ChoiceChart').then(module => ({default: module.ChoiceChart})));

export function DashboardPage({onSessionExpired}:{onSessionExpired:()=>void}) {
 const [sections,setSections]=useState<Section[]>([]),[section,setSection]=useState<SectionId|''>('');
 const [dates,setDates]=useState<string[]>([]),[date,setDate]=useState(''),[models,setModels]=useState<string[]>([]),[model,setModel]=useState('');
 const [points,setPoints]=useState<Point[]>([]),[point,setPoint]=useState(''),[result,setResult]=useState<DashboardResult|null>(null);
 const [loading,setLoading]=useState(true),[error,setError]=useState<Error|null>(null),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();let active=true;
  async function load(){setLoading(true);setError(null);try {
   const nextSections=await dashboardService.sections(controller.signal);if(!active)return;setSections(nextSections);
   if(!section)return;
   const [nextDates,nextPoints]=await Promise.all([dashboardService.dates(section,controller.signal),dashboardService.points(section,controller.signal)]);if(!active)return;setDates(nextDates);setPoints(nextPoints);
   if(!date && nextDates.length){setDate([...nextDates].sort().at(-1) ?? '');return;}
   if(!date)return;
   const nextModels=await dashboardService.models(section,date,controller.signal);if(!active)return;setModels(nextModels);
   if(!model || !point)return;
   const next=await dashboardService.result(section,date,model,point,controller.signal);if(active)setResult(next);
  } catch(e){if(!active)return;if(e instanceof ApiError && e.status===401){onSessionExpired();return;}setError(e instanceof DashboardError ? e : new Error('ไม่สามารถติดต่อบริการได้ในขณะนี้ กรุณาลองอีกครั้ง'));}finally{if(active)setLoading(false);}}
  void load();return()=>{active=false;controller.abort();};
 },[section,date,model,point,retry,onSessionExpired]);
 const selectSection=(value:SectionId|'')=>{setSection(value);setDate('');setModel('');setPoint('');setDates([]);setModels([]);setPoints([]);setResult(null);};
 return <main className="content dashboard"><p className="eyebrow">ANALYTICS / TREND</p><h1>แดชบอร์ดแนวโน้มการตรวจ</h1><p className="muted">ข้อมูลจำลองจาก Snapshot · ไม่ใช่ข้อมูลสด</p>
 <DashboardFilters sections={sections} section={section} dates={dates} date={date} models={models} model={model} points={points} point={point} onSection={selectSection} onDate={value=>{setDate(value);setModel('');setPoint('');setModels([]);setResult(null);}} onModel={value=>{setModel(value);setPoint('');setResult(null);}} onPoint={value=>{setPoint(value);setResult(null);}}/>
 {loading ? <div className="empty" role="status">กำลังโหลดข้อมูล…</div> : error ? <div className="empty" role="alert"><p>ไม่สามารถโหลดข้อมูล Dashboard ได้</p><p>{error.message}</p>{error instanceof DashboardError && <p>รหัส: {error.code}{error.requestId ? ` · Request ID: ${error.requestId}` : ''}</p>}<button className="button primary" type="button" onClick={()=>setRetry(x=>x+1)}>ลองอีกครั้ง</button></div> : !section || !date || !model || !point ? <div className="empty">{section && !dates.length ? 'ไม่พบวันที่มีข้อมูลสำหรับ Section นี้' : date && !models.length ? 'ไม่พบ Model สำหรับวันที่เลือก' : 'กรุณาเลือก Section / วันที่ / Model / จุดตรวจก่อนแสดงกราฟ'}</div> : !result || result.count===0 ? <div className="empty">ไม่พบรถที่มีข้อมูลครบตามเงื่อนไข</div> : <section className="dashboard-result"><h2>{points.find(p=>p.point_id===point)?.label}</h2><p className="muted">{section.toUpperCase()} · {thaiDate(date)} · {model} · {result.count} คัน</p><Suspense fallback={<p role="status">กำลังโหลดกราฟ…</p>}>{result.kind==='measurement'?<MeasurementChart items={result.items}/>:<ChoiceChart result={result}/>}</Suspense></section>}
 </main>;
}
