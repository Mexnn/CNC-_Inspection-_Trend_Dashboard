import { useEffect, useState } from 'react';
import { Activity, AlertCircle, Clock3, Database, RefreshCw } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { dashboardService, DashboardError } from '../dashboard/dashboard-service';
import type { LiveSnapshot, LiveVehicle } from './live-types';
import './live-defect.css';

type Section = 'center' | 'arm';
const SECTIONS: Section[] = ['center','arm'];
const POLL_MS = 15_000;
const localStamp = (stamp: string | null) => stamp ? stamp.replace('T', ' ').split('.')[0] : '—';

export function DefectTimeline({ vehicles }: { vehicles: LiveVehicle[] }) {
  const count = vehicles.length;
  return <div className="live-chart">
    <svg viewBox="0 0 760 126" role="img" aria-label={`Timeline ${count} คัน: ${vehicles.filter(v=>v.status==='ng').length} NG, ${vehicles.filter(v=>v.status==='ok').length} OK`}>
      <line x1="24" y1="32" x2="736" y2="32" stroke="#e4e9ef" strokeWidth="1.4" strokeDasharray="5 7"/>
      <line x1="24" y1="90" x2="736" y2="90" stroke="#a4dbbc" strokeWidth="2"/>
      <text x="2" y="35" fill="#d53f44" fontSize="12" fontWeight="700">NG</text>
      <text x="2" y="106" fill="#169d5e" fontSize="12" fontWeight="700">OK</text>
      {vehicles.map((v,i)=>{
        const x=34+i*(692/Math.max(29,count-1,1));
        const ng=v.status==='ng', unknown=v.status==='unknown';
        const y=ng?32:unknown?62:90;
        const color=ng?'#e53f42':unknown?'#d69d29':'#12a660';
        return <g key={v.rep_top_id}>
          {y!==90&&<line x1={x} x2={x} y1={y} y2="90" stroke={color} strokeWidth="2.4"/>}
          <circle cx={x} cy={y} r={ng?6.5:unknown?5.5:4.4} fill={color} stroke="white" strokeWidth="1">
            <title>{`${v.serial} · ${v.model} · ${ng?'NG':unknown?'ตรวจสอบขอบเขตค่า':'OK'}${v.defects.length?' · '+v.defects.map(d=>d.label).join(', '):''}`}</title>
          </circle>
        </g>;
      })}
      <text x="24" y="123" fill="#63788c" fontSize="12">1</text>
      <text x="732" y="123" textAnchor="end" fill="#63788c" fontSize="12">{Math.max(1,count)}</text>
    </svg>
    <div className="live-chart-legend">
      <span><i className="live-dot is-ok"/>OK</span>
      <span><i className="live-dot is-ng"/>NG</span>
      <span><i className="live-dot is-unknown"/>ตรวจสอบขอบเขตค่า</span>
      <small>คันเก่า → ใหม่</small>
    </div>
  </div>;
}

function LineCard({ section, snapshot, loading, error }: {
  section:Section; snapshot:LiveSnapshot|null; loading:boolean; error:string|null;
}) {
  return <section className="live-panel live-center-panel" aria-label={`ไลน์ ${section.toUpperCase()}`}>
    <div className="live-line-heading">
      <div><span className="live-line-kicker">SECTION / {section==='center'?'01':'02'}</span>
        <h2>{section.toUpperCase()}</h2><p>Defect Timeline · ทุก Model</p></div>
      <span className="live-line-chip">{error?'LAST SUCCESSFUL DATA':'POSTGRESQL'}</span>
    </div>
    {error&&<p className="live-warning" role="alert"><AlertCircle size={16} aria-hidden="true"/>{error}</p>}
    {loading&&!snapshot
      ? <div className="live-loading" role="status"><RefreshCw className="spinning" size={22}/> กำลังอ่านผลตรวจ…</div>
      : !snapshot||snapshot.count===0
      ? <div className="live-loading">ยังไม่พบคันที่มีผลตรวจครบทุกจุด</div>
      : <><DefectTimeline vehicles={snapshot.vehicles}/>
        <div className="live-line-footer">
          <div className="live-count is-ok">OK <strong>{snapshot.ok_count}</strong></div>
          <div className="live-count is-ng">NG <strong>{snapshot.ng_count}</strong></div>
          {snapshot.unknown_count>0&&<div className="live-count is-unknown">ตรวจสอบ <strong>{snapshot.unknown_count}</strong></div>}
          <span className="live-latest">ล่าสุด: {localStamp(snapshot.latest_registered_at_local)}</span>
        </div>
      </>}
  </section>;
}

function LatestDefects({ snapshots }: { snapshots: Record<Section,LiveSnapshot|null> }) {
  const recent=SECTIONS.flatMap(section=>(snapshots[section]?.vehicles??[])
    .filter(v=>v.status==='ng').map(vehicle=>({vehicle,section})))
    .sort((a,b)=>b.vehicle.registered_at_local.localeCompare(a.vehicle.registered_at_local))
    .slice(0,5);
  return <section className="live-panel" aria-labelledby="live-recent-title">
    <div className="live-panel-heading"><h2 id="live-recent-title"><AlertCircle size={20} aria-hidden="true"/> NG ล่าสุด</h2><p>รวม CENTER และ ARM · แสดงสูงสุด 5 คัน</p></div>
    {recent.length?<div className="live-defect-list">{recent.map(({vehicle,section})=><div key={`${section}:${vehicle.rep_top_id}`} className="live-defect-row">
      <span className="live-tag is-ng">{section.toUpperCase()}</span>
      <div className="live-defect-summary"><strong>{vehicle.serial}</strong><small>{vehicle.model} · {localStamp(vehicle.registered_at_local)}</small></div>
      <span className="live-defect-label" title={vehicle.defects.map(d=>d.label).join(', ')}>{vehicle.defects.map(d=>d.label).join(', ')}</span>
    </div>)}</div>:<div className="live-no-data">ยังไม่พบ NG ในชุดข้อมูลล่าสุด</div>}
  </section>;
}

function TopDefects({ snapshots }: { snapshots: Record<Section,LiveSnapshot|null> }) {
  const points=SECTIONS.flatMap(section=>(snapshots[section]?.top_defects??[]).map(p=>({...p,section})))
    .sort((a,b)=>b.count-a.count||a.point_id.localeCompare(b.point_id)).slice(0,4);
  const max=Math.max(1,...points.map(p=>p.count));
  return <section className="live-panel" aria-labelledby="live-top-title">
    <div className="live-panel-heading"><h2 id="live-top-title">จุดตรวจที่พบ NG บ่อย</h2><p>แยกจุดตรวจตามไลน์ · นับคันที่ NG</p></div>
    {points.length?<div className="live-ranking">{points.map((p,i)=><div key={`${p.section}:${p.point_id}`} className="live-rank-row">
      <span className="live-rank-number">{i+1}</span>
      <div className="live-rank-body"><div className="live-rank-label" title={p.label}>{p.section.toUpperCase()} · {p.label}</div>
        <div className="live-rank-track"><div style={{width:`${p.count/max*100}%`}}/></div></div>
      <strong>{p.count}</strong>
    </div>)}</div>:<div className="live-no-data">ยังไม่พบจุดตรวจ NG</div>}
  </section>;
}

export function LiveDefectPage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [snapshots,setSnapshots]=useState<Record<Section,LiveSnapshot|null>>({center:null,arm:null});
  const [errors,setErrors]=useState<Record<Section,string|null>>({center:null,arm:null});
  const [loading,setLoading]=useState(true);
  const [lastFetched,setLastFetched]=useState<number|null>(null);
  const [refreshTick,setRefreshTick]=useState(0);

  useEffect(()=>{
    const controller=new AbortController();
    let active=true;
    let inFlight=false;
    async function refresh(){
      if(inFlight||!active||document.visibilityState==='hidden')return;
      inFlight=true;
      try {
        const results=await Promise.allSettled(SECTIONS.map(section=>dashboardService.live(section,controller.signal)));
        if(!active)return;
        for(let i=0;i<SECTIONS.length;i++){
          const section=SECTIONS[i], result=results[i];
          if(result.status==='fulfilled'){
            setSnapshots(previous=>({...previous,[section]:result.value}));
            setErrors(previous=>({...previous,[section]:null}));
            setLastFetched(Date.now());
          }else{
            const caught:unknown=result.reason;
            if(caught instanceof ApiError&&caught.status===401){onSessionExpired();return;}
            setErrors(previous=>({...previous,[section]:caught instanceof DashboardError
              ? `โหลดไม่สำเร็จ (${caught.code}${caught.requestId?' · '+caught.requestId:''})`
              : 'เชื่อมต่อข้อมูลไม่สำเร็จ'}));
          }
        }
      }finally{
        inFlight=false;
        if(active)setLoading(false);
      }
    }
    void refresh();
    const timer=window.setInterval(()=>{void refresh();},POLL_MS);
    const onVisible=()=>{if(document.visibilityState==='visible')void refresh();};
    document.addEventListener('visibilitychange',onVisible);
    return()=>{active=false;controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);};
  },[onSessionExpired,refreshTick]);

  return <main className="content live-page">
    <div className="live-page-head">
      <div><span className="live-eyebrow"><Activity size={15} aria-hidden="true"/> CNC MONITORING</span>
        <h1>Live Defect Monitoring</h1>
        <p>ผลตรวจ CENTER + ARM · รวมทุก Model · ล่าสุดไม่เกิน 30 คันต่อไลน์</p></div>
      <div className="live-refresh-status">
        <span><span className={errors.center||errors.arm?'live-status-dot is-error':'live-status-dot'}/>อัปเดตทุก 15 วินาที</span>
        <small>โหลดล่าสุด: {lastFetched?new Date(lastFetched).toLocaleTimeString('th-TH',{hour12:false}):'—'}</small>
        <button className="live-refresh-button" type="button" onClick={()=>setRefreshTick(x=>x+1)}>
          <RefreshCw size={15} aria-hidden="true"/> รีเฟรช
        </button>
      </div>
    </div>
    <div className="live-lines-stacked">
      {SECTIONS.map(section=><LineCard key={section} section={section} snapshot={snapshots[section]} loading={loading} error={errors[section]}/>)}
      <section className="live-panel live-placeholder" aria-label="สถานะ BOOM">
        <span className="live-line-kicker">SECTION / 03</span><h2>BOOM</h2>
        <Database size={23} aria-hidden="true"/><strong>Waiting for Data</strong><p>ยังไม่มี Source Inspection ที่ยืนยันแล้ว</p>
      </section>
    </div>
    <div className="live-detail-grid">
      <LatestDefects snapshots={snapshots}/>
      <TopDefects snapshots={snapshots}/>
    </div>
    <footer className="live-data-note"><Clock3 size={14} aria-hidden="true"/>
      ดึง Snapshot จาก PostgreSQL ทุก 15 วินาที ไม่ใช่ข้อมูลสดจาก i-Reporter โดยตรง · Latest per Serial → ตรวจครบทุกจุด → ล่าสุด 30 คันต่อไลน์
    </footer>
  </main>;
}
