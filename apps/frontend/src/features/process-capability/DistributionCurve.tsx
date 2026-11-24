import { useId } from 'react';
import { analyzeDistribution, verifiedCenterNominal, VISUAL_SD_FLOOR_RATIO } from './distribution-math';
import type { MeasurementSample, DistributionPlot } from './distribution-math';
import { visualTone, VISUAL_REFERENCE_COLORS, GREEN_POSITION_MIN, GREEN_POSITION_MAX } from './distribution-visual-color';

const format=(value:number)=>value.toFixed(4);
const W=470,H=274,L=28,R=442,B=216,TOP=72,MID=(L+R)/2;

function ReferenceCurve({analysis,label}:{analysis:DistributionPlot;label:string}){
 const id=useId().replace(/:/g,'');
 const {domain:[lo,hi],visualCurve,min,max,target,mean,visualSd,n,belowMin,aboveMax}=analysis;
 const tone=visualTone(mean,min,max);
 // Shared honest linear scale; labels can move independently to prevent collisions.
 const px=(value:number)=>MID+(value-target)/(hi-target)*(R-L)/2;
 const minX=px(min),maxX=px(max),meanX=px(mean);
 const meanVisible=mean>=min&&mean<=max;
 const peak=1/(visualSd*Math.sqrt(2*Math.PI));
 const py=(density:number)=>B-density/peak*136;
 const line=visualCurve.map(({x,y},i)=>`${i?'L':'M'}${px(x).toFixed(2)} ${py(y).toFixed(2)}`).join(' ');
 const area=line?`${line} L ${maxX} ${B} L ${minX} ${B} Z`:'';
 const meanLabelX=Math.max(minX+22,Math.min(maxX-22,meanX));
 const markers=[
  {key:'MIN',value:min,x:minX,color:'#926b0c',bg:'#fff8e6'},
  {key:'TARGET',value:target,x:px(target),color:'#15803d',bg:'#effaf3'},
  {key:'MAX',value:max,x:maxX,color:'#b91c1c',bg:'#fff1f2'},
 ] as const;
 return <>
  <svg className="curve" data-chart-mode="linear-spec-midpoint"
   data-x-start={lo} data-x-end={hi} data-clip-min={min} data-clip-max={max}
   data-visual-sd={visualSd} data-sample-sd={analysis.sd}
   data-actual-count={n} data-below-min={belowMin} data-above-max={aboveMax}
   viewBox={`0 0 ${W} ${H}`} role="img"
   aria-label={`ภาพแนวโน้มการกระจาย ${label}; MIN ${format(min)}, Target Midpoint ${format(target)}, MAX ${format(max)}; Mean ${format(mean)}; N ${n}`}>
   <defs><clipPath id={id}><rect x={minX} y={TOP} width={maxX-minX} height={B-TOP}/></clipPath></defs>
   <line x1={minX} x2={maxX} y1={B} y2={B} stroke="#94a3b8" strokeWidth="1"/>
   <g className="pc-ref-lines">
    {markers.map(m=><g key={m.key}>
     <line className="pc-spec-line" data-ref={m.key} data-value={m.value}
      x1={m.x} x2={m.x} data-guide-mode="linear" y1={TOP} y2={B}
      stroke={m.color} strokeOpacity=".45" strokeWidth="1" strokeDasharray="4 5"/>
     <rect x={m.x-(m.key==='TARGET'?34:28)} y={5} width={m.key==='TARGET'?68:56} height={25} rx={7}
      fill={m.bg}/>
     <text x={m.x} y={22} textAnchor="middle" fill={m.color}
      fontSize="11.5" fontWeight="700">{m.key}</text>
     <text x={m.x} y={B+27} textAnchor="middle" className="pc-ref-number">{format(m.value)}</text>
    </g>)}
   </g>
   <g clipPath={`url(#${id})`}>
    {line&&<><path d={area} fill={tone.stroke} fillOpacity=".12"/>
     <path className="pc-fitted-curve" d={line} data-visual-direction={tone.direction}
      stroke={tone.stroke} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
    </>}
   </g>
   <g className="pc-mean-reference">
    <line className="pc-mean-line" data-mean-value={mean} data-mean-x={meanX}
     x1={meanX} x2={meanX} y1={TOP} y2={B}
     stroke="#8b5cf6" strokeWidth="1.6" strokeDasharray="5 4" clipPath={`url(#${id})`}/>
    <rect x={meanLabelX-62} y={39} width={124} height={24} rx={7} fill="#f3efff"/>
    <text x={meanLabelX} y={55} textAnchor="middle" fill="#6d28d9" fontSize="11" fontWeight="700">
     {!meanVisible?(mean<min?'← ':'→ '):''}Mean {format(mean)}
    </text>
   </g>
   <text x={MID} y={H-7} textAnchor="middle" fontSize="11" fill="#64748b">ค่าการวัด · สเกลจริง MIN / TARGET / MAX</text>
  </svg>
  {!meanVisible&&<p className="pc-mean-outside" role="status">Mean {format(mean)} อยู่นอกช่วง {mean<min?'MIN':'MAX'}</p>}
 </>;
}

export function DistributionCurve({label,samples,cohort,section}:{label:string;samples:MeasurementSample[];cohort:string[];section?:'center'|'arm'|'boom'}){
 const analysis=analyzeDistribution(samples,cohort,section);
 const firstSample=samples[0];
 const firstInterpretationVerified=section==='center'&&firstSample&&firstSample.min!==null&&firstSample.max!==null&&
  verifiedCenterNominal(firstSample,Number(firstSample.min),Number(firstSample.max))!==null;
 const calculable=analysis.status==='ready'||analysis.status==='zero_sd';
 const tone=calculable?visualTone(analysis.mean,analysis.min,analysis.max):null;
 const directionText=tone?.status==='toward_min'?'แนวโน้มเอนไปทาง MIN':
  tone?.status==='toward_max'?'แนวโน้มเอนไปทาง MAX':'แนวโน้มอยู่ใกล้ TARGET';
 return <article className="chart-card" data-axis={label}>
  <div className="chart-header"><div><h3>กราฟการกระจาย — {label}</h3>
   <p>ใช้ข้อมูลที่ยืนยันได้ {analysis.n} จาก {cohort.length} คันล่าสุด</p></div></div>
  {calculable?<ReferenceCurve label={label} analysis={analysis}/>:
   <div className="invalid" role="status"><strong>ไม่แสดงกราฟ</strong>{analysis.reason}</div>}
  {analysis.status==='zero_sd'&&<p className="pc-zero-spread" role="status">ข้อมูลไม่มีการกระจาย · Sample SD = 0</p>}
  {tone&&<div className="pc-tone-indicator" data-visual-direction={tone.direction} data-visual-status={tone.status}>
   <span className="pc-tone-dot" style={{background:tone.stroke}} aria-hidden="true"/>
   <strong>{directionText}</strong>
  </div>}
  <div className="stats">
   <div className="stat"><span>Mean</span><strong>{calculable?format(analysis.mean):'-'}</strong></div>
   <div className="stat"><span>Sample SD</span><strong>{calculable?format(analysis.sd):'-'}</strong></div>
   <div className="stat"><span>N</span><strong>{analysis.n}</strong></div>
  </div>
  <p className="pc-impact">แนวโน้มอาจทำให้เกิด: -</p>
  {calculable&&<details className="pc-render-details">
   <summary>รายละเอียดภาพแนวโน้มการกระจาย</summary>
   <p>Mean และ Sample SD คำนวณจาก Actual จริง สีบอกทิศทางของกลุ่ม ไม่ใช้จำนวนรถหลุดสเปก</p>
   <p>Visual SD = max(Sample SD, ช่วงสเปก × {VISUAL_SD_FLOOR_RATIO})
    {analysis.visualSd>analysis.sd&&analysis.sd>0?' · ขยายความกว้างเฉพาะภาพ จึงไม่ใช่ Normal PDF ตาม Sample SD จริงทุกประการ':''}
    ขอบภาพจำกัดเฉพาะ MIN–MAX ไม่ได้พิสูจน์ว่าข้อมูลจริงไม่สามารถหลุดสเปก</p>
   <p>ช่วงสีเขียว {GREEN_POSITION_MIN*100}–{GREEN_POSITION_MAX*100}% และความกว้างขั้นต่ำ {VISUAL_SD_FLOOR_RATIO*100}% เป็นค่าการแสดงผลที่เสนอ (PROPOSED) ไม่ใช่มาตรฐานโรงงาน</p>
   <p>MIN <span style={{color:VISUAL_REFERENCE_COLORS.towardMin}}>เหลือง</span> · TARGET <span style={{color:'#15803d'}}>เขียว</span> · MAX <span style={{color:VISUAL_REFERENCE_COLORS.towardMax}}>แดง</span>
    · Mean − Target = {tone&&tone.delta>=0?'+':''}{tone?format(tone.delta):'-'} · Direction Ratio = {tone?format(tone.offsetRatio):'-'}</p>
   <div className="pc-spec-counts" data-count-below={analysis.belowMin} data-count-within={analysis.withinSpec} data-count-above={analysis.aboveMax}>
    <span>ต่ำกว่า MIN <strong>{analysis.belowMin}</strong> คัน</span>
    <span>ในช่วงสเปก <strong>{analysis.withinSpec}</strong> คัน</span>
    <span>สูงกว่า MAX <strong>{analysis.aboveMax}</strong> คัน</span>
   </div>
   <small className="pc-std-source">STD ดิบจาก Check Sheet: {samples[0]?.std}</small>
   {firstInterpretationVerified&&firstSample?.stdInterpretation&&<small className="pc-std-derived">STD ตีความตาม Sec273: {firstSample.stdInterpretation.derived} · Nominal {firstSample.stdInterpretation.nominal} · หลักฐาน: {firstSample.stdInterpretation.evidence}</small>}
  </details>}
 </article>;
}
