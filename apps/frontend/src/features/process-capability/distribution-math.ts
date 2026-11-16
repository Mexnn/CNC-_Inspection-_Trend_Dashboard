export type MeasurementSample={
  reportId:string;actual:string|null;min:string|null;std:string|null;max:string|null;
};
export type DistributionPlot={status:'ready';mean:number;sd:number;n:number;min:number;std:number;max:number;target:number;belowMin:number;withinSpec:number;aboveMax:number;domain:[number,number];curve:{x:number;y:number}[]};
export type DistributionSkip={status:'insufficient_data'|'invalid_spec'|'zero_sd'|'unavailable';reason:string;n:number;belowMin?:number;withinSpec?:number;aboveMax?:number};
export type DistributionAnalysis=DistributionPlot|DistributionSkip;

function numberFromSource(raw:string|null):number|null{
 if(raw===null)return null;
 const decimal=raw.trim();
 if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(decimal))return null;
 const numeric=Number(decimal);
 return Number.isFinite(numeric)?numeric:null;
}

// Owner-confirmed Check Sheet notation: nominal (lower_offset,upper_offset).
// Trust the nominal only when both offsets reproduce the independent Source MIN/MAX.
// This is a displayed STD reference, NOT the sample statistical standard deviation.
export function standardNominal(raw:string|null,min:number,max:number):number|null{
 const plain=numberFromSource(raw);
 if(plain!==null)return plain;
 if(raw===null)return null;
 const decimal=String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
 const match=raw.trim().match(new RegExp(`^(?:Ø\\s*)?(${decimal})\\s*(?:mm\\.?\\s*)?\\(\\s*(${decimal})\\s*,\\s*(${decimal})\\s*\\)$`,'iu'));
 if(!match)return null;
 const nominal=Number(match[1]),offsetA=Number(match[2]),offsetB=Number(match[3]);
 if(![nominal,offsetA,offsetB,min,max].every(Number.isFinite))return null;
 // Some ARM Check Sheets list the upper offset before the lower offset.
 const lower=Math.min(offsetA,offsetB),upper=Math.max(offsetA,offsetB);
 const expectedMin=nominal+lower,expectedMax=nominal+upper;
 const tolerance=1e-8;
 if(Math.abs(expectedMin-min)>tolerance||Math.abs(expectedMax-max)>tolerance)return null;
 return nominal;
}
/**
 * Fixed LINEAR measurement viewport, centered on the SPECIFICATION midpoint.
 * MIN and MAX occupy symmetric guides with 38px horizontal margins inside
 * the 28..442px plotting extent (470px SVG). The domain uses ONLY MIN/MAX,
 * never observations, mean, SD or nominal STD, and does not reflow by day.
 * The extra display margin is NOT a factory tolerance or SPC limit.
 */
export function fixedSpecificationDomain(min:number,_std:number,max:number):[number,number]|null{
 if(![min,_std,max].every(Number.isFinite)||!(min<max))return null;
 const target=min+(max-min)/2;
 const half=(max-min)/2*(207/169);
 const start=target-half,end=target+half;
 return Number.isFinite(start)&&Number.isFinite(end)&&end>start?[start,end]:null;
}

export function analyzeDistribution(samples:readonly MeasurementSample[],cohort:readonly string[]):DistributionAnalysis{
 const n=cohort.length;
 if(n<2||n>30)return {status:'insufficient_data',n,reason:n<2?'ต้องมีข้อมูลอย่างน้อย 2 คันจึงคำนวณ Sample SD และ Normal Fit ได้':'จำนวนรถเกินขอบเขต 30 คันล่าสุด'};
 if(samples.length!==n)return {status:'unavailable',n,reason:'จำนวนข้อมูลจุดตรวจไม่ตรงกับจำนวนรถที่เลือก'};
 const ids=new Set(cohort),byId=new Map<string,MeasurementSample>();
 if(ids.size!==n)return {status:'unavailable',n,reason:'ข้อมูลประจำรถซ้ำกัน — ไม่สามารถใช้วิเคราะห์'};
 for(const sample of samples){
  if(!ids.has(sample.reportId)||byId.has(sample.reportId))return {status:'unavailable',n,reason:'ชุดข้อมูลของแกนไม่ตรงกับรถที่เลือก'};
  byId.set(sample.reportId,sample);
 }
 const observations:number[]=[];let specs:[number,number,number]|null=null;
 for(const id of cohort){
  const sample=byId.get(id);
  if(!sample)return {status:'unavailable',n,reason:'ข้อมูลจุดตรวจไม่ตรงกับชุดรถ'};
  const value=numberFromSource(sample.actual);
  const min=numberFromSource(sample.min),max=numberFromSource(sample.max);
  const std=min!==null&&max!==null?standardNominal(sample.std,min,max):null;
  if(value===null)return {status:'unavailable',n,reason:'ค่า Actual ขาดหายหรือไม่ใช่ตัวเลขที่คำนวณได้'};
  if(std===null&&sample.std!==null&&sample.std.trim()!=='')return {status:'invalid_spec',n,reason:'รูปแบบ STD ไม่รองรับ หรือค่าคลาดเคลื่อนไม่ตรงกับ MIN/MAX จาก Check Sheet'};
  if(min===null||std===null||max===null||min>max)return {status:'invalid_spec',n,reason:'MIN / STD / MAX ไม่เป็นตัวเลขหรือขอบเขตผิดปกติ'};
  if(!specs)specs=[min,std,max];
  else if(specs.some((v,i)=>v!==[min,std,max][i]))return {status:'invalid_spec',n,reason:'Specification ของรถชุดที่เลือกไม่ตรงกัน'};
  observations.push(value);
 }
 const mean=observations.reduce((a,b)=>a+b,0)/n;
 const sumSquares=observations.reduce((sum,value)=>sum+(value-mean)**2,0);
 const sd=Math.sqrt(sumSquares/(n-1));
 if(!Number.isFinite(mean)||!Number.isFinite(sd))return {status:'unavailable',n,reason:'ผลคำนวณเกินช่วงตัวเลขที่รองรับ'};
 const [min,std,max]=specs!;
 if(!(min<max))return {status:'invalid_spec',n,reason:'ขอบเขต MIN/MAX ต้องมีช่วงกว้างมากกว่าศูนย์'};
 const target=min+(max-min)/2;
 const belowMin=observations.filter(value=>value<min).length;
 const aboveMax=observations.filter(value=>value>max).length;
 const withinSpec=n-belowMin-aboveMax;
 if(sd===0)return {status:'zero_sd',n,reason:'ค่า SD = 0 — ไม่สร้างกราฟโค้ง',belowMin,withinSpec,aboveMax};
 if(sd<0)return {status:'unavailable',n,reason:'ค่า SD ไม่ถูกต้อง'};
 // Same Source MIN/MAX must always yield the same LINEAR numeric x-axis.
 const domain=fixedSpecificationDomain(min,std,max);
 if(domain===null)return {status:'unavailable',n,reason:'ขอบเขตสเปกไม่รองรับการแสดงกราฟ'};
 const [start,end]=domain;
 const denominator=sd*Math.sqrt(2*Math.PI);
 if(!(denominator>0)||!Number.isFinite(denominator))return {status:'unavailable',n,reason:'SD ต่ำเกินกว่าจะวาดกราฟ'};
 const curve=Array.from({length:161},(_,i)=>{
  const x=start+(end-start)*(i/160),z=(x-mean)/sd;
  const y=Math.exp(-0.5*z*z)/denominator;
  return {x,y};
 });
 if(curve.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return {status:'unavailable',n,reason:'ไม่สามารถคำนวณ Normal Fit เป็นค่าจำกัดได้'};
 return {status:'ready',mean,sd,n,min,std,max,target,belowMin,withinSpec,aboveMax,domain:[start,end],curve};
}
