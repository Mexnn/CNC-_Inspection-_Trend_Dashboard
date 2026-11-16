import { useId } from 'react';
import { analyzeDistribution } from './distribution-math';
import type { MeasurementSample, DistributionAnalysis } from './distribution-math';
import { visualTone, VISUAL_REFERENCE_COLORS } from './distribution-visual-color';

const format=(value:number)=>value.toFixed(4);
const W=470,H=256,L=28,R=442,B=178,TOP=62;
const MID=(L+R)/2;
const MIN_GUIDE=L+38,MAX_GUIDE=R-38;

type Ready=Extract<DistributionAnalysis,{status:'ready'}>;
function ReferenceCurve({analysis,label}:{analysis:Ready;label:string}){
 const id=useId().replace(/:/g,'');
 const {domain:[lo,hi],curve,min,max,target,mean,sd,n,belowMin,aboveMax}=analysis;
 const tone=visualTone(mean,min,max,belowMin,aboveMax);
 const half=hi-target;
 // One honest linear scale for MIN, midpoint, MAX, Mean and Normal Fit.
 const px=(value:number)=>MID+(value-target)/half*(R-L)/2;
 const peak=1/(sd*Math.sqrt(2*Math.PI));
 const py=(density:number)=>B-(density/peak)*111;
 const line=curve.map(({x,y},i)=>`${i?'L':'M'}${px(x).toFixed(2)} ${py(y).toFixed(2)}`).join(' ');
 const area=`${line} L ${R} ${B} L ${L} ${B} Z`;
 const meanX=px(mean);
 const meanVisible=meanX>=L&&meanX<=R;
 const curveExtendsLeft=mean-3*sd<lo,curveExtendsRight=mean+3*sd>hi;
 // Labels are free to avoid overlap, without changing numeric x positions.
 const meanLabelX=Math.max(L+59,Math.min(R-59,meanX));
 const meanNearGuide=[MIN_GUIDE,MID,MAX_GUIDE].some(x=>Math.abs(meanLabelX-x)<96);
 const meanLabelY=meanNearGuide?31:5;
 const markers=[
  {key:'MIN',value:min,x:px(min),color:'#dc2626',bg:'#fee2e2'},
  {key:'TARGET',value:target,x:px(target),color:'#2563eb',bg:'#dbeafe'},
  {key:'MAX',value:max,x:px(max),color:'#dc2626',bg:'#fee2e2'},
 ] as const;
 return <>
  <svg className="curve" data-chart-mode="linear-spec-midpoint"
   data-x-start={lo} data-x-end={hi}
   data-curve-extends-left={curveExtendsLeft} data-curve-extends-right={curveExtendsRight}
   data-actual-count={n} data-below-min={belowMin} data-above-max={aboveMax}
   viewBox={`0 0 ${W} ${H}`} role="img"
   aria-label={`กราฟ ${label} สเกลจริง MIN ${format(min)}, Target Midpoint ${format(target)}, MAX ${format(max)}; Mean จาก Actual ${format(mean)}; ต่ำกว่า MIN ${belowMin} คัน; สูงกว่า MAX ${aboveMax} คัน; N ${n}`}>
   <defs><clipPath id={id}><rect x={L} y={TOP} width={R-L} height={B-TOP}/></clipPath></defs>
   <line x1={L} x2={R} y1={B} y2={B} stroke="#8195a8" strokeWidth="1.15"/>
   <g clipPath={`url(#${id})`}>
    <path d={area} fill={tone.stroke} fillOpacity=".15"/>
    <path className="pc-fitted-curve" d={line} data-visual-direction={tone.direction}
     stroke={tone.stroke} strokeWidth="3.1" strokeLinecap="round" fill="none"/>
   </g>
   <g className="pc-ref-lines">
    {markers.map(m=><g key={m.key}>
     <line className="pc-spec-line" data-ref={m.key} data-value={m.value}
      x1={m.x} x2={m.x} data-guide-mode="linear" y1={TOP} y2={B}
      stroke={m.color} strokeWidth="1.8" strokeDasharray="5 5"/>
     <rect x={m.x-(m.key==='TARGET'?34:28)} y={5} width={m.key==='TARGET'?68:56} height={25} rx={7}
      fill={m.bg} stroke={m.color} strokeOpacity=".12"/>
     <text x={m.x} y={22} textAnchor="middle" fill={m.color}
      fontSize="11.5" fontWeight="800">{m.key}</text>
     <text x={m.x} y={B+45} textAnchor="middle" className="pc-ref-number">
      {format(m.value)}
     </text>
    </g>)}
   </g>

   <g className="pc-mean-reference">
    <line className="pc-mean-line" data-mean-value={mean} data-mean-x={meanX}
     x1={meanX} x2={meanX} y1={TOP} y2={B}
     stroke="#8b5cf6" strokeWidth="2.3" strokeDasharray="5 5"
     clipPath={`url(#${id})`}/>
    <rect x={meanLabelX-58} y={meanLabelY} width={116} height={24}
     rx={7} fill="#ede9fe" stroke="#a78bfa" strokeOpacity=".4"/>
    <text x={meanLabelX} y={meanLabelY+16} textAnchor="middle"
     fill="#6d28d9" fontSize="10.8" fontWeight="800">Mean {format(mean)}</text>
   </g>
   <text x={MID} y={H-4} textAnchor="middle" fontSize="10.5"
    fill="#64748b">ค่าการวัด (mm) · MIN / Target / MAX อยู่บนสเกลจริง</text>
  </svg>
  {(curveExtendsLeft||curveExtendsRight||!meanVisible)&&
   <div className="pc-fixed-scale-warning" role="status">
    ส่วนสำคัญของ Normal Fit หรือ Mean ยื่นออกนอกภาพ
    {curveExtendsLeft&&curveExtendsRight?'ทั้งสองด้าน':curveExtendsLeft?'ทางซ้าย':curveExtendsRight?'ทางขวา':''}
    · คงเส้น MIN / Target / MAX ไว้ตำแหน่งเดิมตาม Specification ไม่เลื่อนแกนเพื่อซ่อนปัญหา
   </div>}
 </>;
}

export function DistributionCurve({label,samples,cohort}:{
 label:string;samples:MeasurementSample[];cohort:string[];
}){
 const analysis=analyzeDistribution(samples,cohort);
 const valid=analysis.status==='ready';
 const haveCounts=analysis.status==='ready'||analysis.status==='zero_sd';
 const n=cohort.length;
 const tone=valid?visualTone(analysis.mean,analysis.min,analysis.max,analysis.belowMin,analysis.aboveMax):null;
 const directionText=tone?.direction==='left'?'Mean เอนไปทาง MIN':
  tone?.direction==='right'?'Mean เอนไปทาง MAX':'Mean อยู่ตรง Target Midpoint';
 const statusText=tone?.status==='out_of_spec'?'พบ Actual หลุด MIN/MAX':
  tone?.status==='near_limit'?'เฝ้าระวัง: Mean เอนเข้าใกล้ขอบสเปก':'Mean อยู่ในช่วงกลางของสเปก';
 return <article className="chart-card" data-axis={label}>
  <div className="chart-header">
   <div><h3>กราฟการกระจาย — {label}</h3>
    <p>คำนวณเฉพาะ {label} จากรถชุดเดียวกัน · ข้อมูล Actual {n} คัน</p></div>
   <span className="dash">{tone?statusText:'ยังประเมินไม่ได้'}</span>
  </div>
  {valid?<ReferenceCurve label={label} analysis={analysis}/>:
   <div className="invalid" role="status">
    <strong>ไม่แสดงกราฟ</strong>
    {analysis.reason}
    <br/><small>ไม่สร้างข้อมูลแทน / ไม่ดึงรถคันถัดไปมาเติม</small>
   </div>}
  {tone&&<div className="pc-tone-indicator" data-visual-direction={tone.direction} data-visual-status={tone.status}>
   <span className="pc-tone-dot" style={{background:tone.stroke}} aria-hidden="true"/>
   <span><strong>{directionText}</strong> · Mean − Target = <b>{tone.delta>=0?'+':''}{format(tone.delta)} mm</b>
    {' '}· <b>{statusText}</b></span>
  </div>}
  {haveCounts&&<div className="pc-spec-counts" data-count-below={analysis.belowMin} data-count-within={analysis.withinSpec} data-count-above={analysis.aboveMax}>
   <span>ต่ำกว่า MIN <strong>{analysis.belowMin}</strong> คัน</span>
   <span>ในเกณฑ์ <strong>{analysis.withinSpec}</strong> คัน</span>
   <span>สูงกว่า MAX <strong>{analysis.aboveMax}</strong> คัน</span>
  </div>}
  <div className="legend pc-tone-legend">
   <span><i className="swatch" style={{background:VISUAL_REFERENCE_COLORS.center}}/>กลาง: เขียว</span>
   <span><i className="swatch" style={{background:VISUAL_REFERENCE_COLORS.nearLimit}}/>เอนใกล้ MIN/MAX: เหลือง</span>
   <span><i className="swatch" style={{background:VISUAL_REFERENCE_COLORS.outOfSpec}}/>มี Actual หลุดสเปก: แดง</span>
   <span><i className="swatch" style={{background:'#2563eb'}}/>Target กลางภาพ</span>
   <span><i className="swatch" style={{background:'#dc2626'}}/>MIN / MAX</span>
   <span><i className="swatch" style={{background:'#8b5cf6'}}/>Mean</span>
  </div>
  <p className="pc-visual-disclaimer">
   <strong>Numeric Specification:</strong> MIN, Target Midpoint = (MIN + MAX) / 2 และ MAX
   อยู่บนสเกลเชิงเส้นเดียวกัน ค่าตัวเลขจาก Source ไม่ถูกแก้ไข
   รูปร่างโค้งคำนวณจาก Mean และ Sample SD ของ Actual {n} คัน ไม่ใช่ลำดับเวลารถ
  </p>
  <p className="pc-tone-disclaimer">กฎสีสาธิต: เขียวเมื่อ Mean อยู่ในครึ่งกลางของช่วง MIN/MAX และทุก Actual ผ่าน;
   เหลืองเมื่อ Mean ออกนอกช่วงกลางดังกล่าวแต่ Actual ทุกคันผ่าน;
   แดงเมื่อมี Actual หลุด MIN/MAX อย่างน้อยหนึ่งคัน (นับจากค่า Actual จริง)
   · เกณฑ์เขียว/เหลือง 50% เป็นค่าแสดงผลเบื้องต้น ไม่ใช่เกณฑ์โรงงานหรือการวินิจฉัยสาเหตุ</p>
  <div className="stats">
   <div className="stat"><span>Mean</span><strong>{valid?format(analysis.mean):'-'}</strong></div>
   <div className="stat"><span>Sample SD</span><strong>{valid?format(analysis.sd):'-'}</strong></div>
   <div className="stat"><span>N</span><strong>{n}</strong></div>
  </div>
  {valid&&samples[0]?.std&&<small className="pc-std-source">
   STD Nominal จาก Check Sheet: {samples[0].std} · ตรวจสอบค่าคลาดเคลื่อนกับ MIN/MAX จากฐานข้อมูลแล้ว
  </small>}
 </article>;
}
