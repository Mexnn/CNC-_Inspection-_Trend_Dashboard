export type StdInterpretation={derived:string;nominal:string;discrepancy:boolean;evidence:string};
export type MeasurementSample={
  reportId:string;actual:string|null;min:string|null;std:string|null;max:string|null;
  outcome?:-1|0|1|null;
  unit?:'mm'|null;
  stdInterpretation?:StdInterpretation;
};
// Proposed presentation width only; never substitutes for the statistical SD.
export const VISUAL_SD_FLOOR_RATIO=0.12;
type DistributionValues={mean:number;sd:number;n:number;min:number;std:number;max:number;unit:'mm'|null;belowMin:number;withinSpec:number;aboveMax:number;visualSd:number;visualCurve:{x:number;y:number}[];domain:[number,number];curve:{x:number;y:number}[]};
export type DistributionPlot=DistributionValues & ({status:'ready'}|{status:'zero_sd'});
export type DistributionSkip={status:'insufficient_data'|'invalid_spec'|'unavailable';reason:string;n:number;belowMin?:number;withinSpec?:number;aboveMax?:number};
export type DistributionAnalysis=DistributionPlot|DistributionSkip;

function numberFromSource(raw:string|null):number|null{
 if(raw===null)return null;
 const decimal=raw.trim();
 if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(decimal))return null;
 const numeric=Number(decimal);
 return Number.isFinite(numeric)?numeric:null;
}

function decimalKey(raw:string|null){
 const match=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw?.trim()??'');
 if(!match)return raw;
 const whole=BigInt(match[2]);
 const fraction=(match[3]??'').replace(/0+$/,'');
 return (match[1]==='-'&&(whole!==0n||fraction)?'-':'')+whole+(fraction?'.'+fraction:'');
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

// Sec273 interpretation is supplied only for eligible CENTER rows. Validate
// the complete server assertion against the independent bounds before use.
// The raw Check Sheet value remains untouched and is always shown separately.
export function verifiedCenterNominal(sample:MeasurementSample,min:number,max:number):number|null{
 return verifiedStdInterpretation(sample.std,sample.stdInterpretation,min,max);
}
export function verifiedStdInterpretation(raw:string|null,interpretation:StdInterpretation|undefined,min:number,max:number):number|null{
 if(!interpretation||typeof interpretation.derived!=='string'||typeof interpretation.nominal!=='string'||
    typeof interpretation.evidence!=='string'||!interpretation.evidence.trim()||typeof interpretation.discrepancy!=='boolean')return null;
 const nominal=numberFromSource(interpretation.nominal);
 const derived=standardNominal(interpretation.derived,min,max);
 if(nominal===null||derived===null||nominal!==derived)return null;
 const rawNominal=raw===null?null:standardNominal(raw,min,max);
 const expectedDiscrepancy=rawNominal===null||rawNominal!==nominal;
 return interpretation.discrepancy===expectedDiscrepancy?nominal:null;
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
 const midpoint=min+(max-min)/2;
 const half=(max-min)/2*(207/169);
 const start=midpoint-half,end=midpoint+half;
 return Number.isFinite(start)&&Number.isFinite(end)&&end>start?[start,end]:null;
}

export function analyzeDistribution(samples:readonly MeasurementSample[],cohort:readonly string[],section?:'center'|'arm'|'boom'):DistributionAnalysis{
 let n=cohort.length;
 if(n<2||n>30)return {status:'insufficient_data',n,reason:n<2?'ต้องมีข้อมูลอย่างน้อย 2 คันจึงคำนวณ Sample SD และ Normal Fit ได้':'จำนวนรถเกินขอบเขต 30 คันล่าสุด'};
 if(samples.length!==n)return {status:'unavailable',n,reason:'จำนวนข้อมูลจุดตรวจไม่ตรงกับจำนวนรถที่เลือก'};
 const ids=new Set(cohort),byId=new Map<string,MeasurementSample>();
 if(ids.size!==n)return {status:'unavailable',n,reason:'ข้อมูลประจำรถซ้ำกัน — ไม่สามารถใช้วิเคราะห์'};
 for(const sample of samples){
  if(!ids.has(sample.reportId)||byId.has(sample.reportId))return {status:'unavailable',n,reason:'ชุดข้อมูลของแกนไม่ตรงกับรถที่เลือก'};
  byId.set(sample.reportId,sample);
 }
 let invalidSpec=false;
 const observations:number[]=[];
 let specs:[number,number,number]|null=null;
 let unit:'mm'|null=null;
 let specKey:string|null=null,belowMin=0,aboveMax=0;
 for(const id of cohort){
  const sample=byId.get(id);
  if(!sample)return {status:'unavailable',n,reason:'ข้อมูลจุดตรวจไม่ตรงกับชุดรถ'};
  const value=numberFromSource(sample.actual);
  const min=numberFromSource(sample.min),max=numberFromSource(sample.max);
  const interpreted=section==='center'&&min!==null&&max!==null?verifiedCenterNominal(sample,min,max):null;
  const std=min!==null&&max!==null?(interpreted??standardNominal(sample.std,min,max)):null;
  if(min===null||std===null||max===null||min>=max){invalidSpec=true;continue;}
  if(value===null||sample.outcome===null)continue;
  const key=JSON.stringify([decimalKey(sample.min),std,decimalKey(sample.max),sample.unit??null]);
  if(!specs){specs=[min,std,max];specKey=key;unit=sample.unit??null;}
  else if(key!==specKey)return {status:'invalid_spec',n,reason:'ไม่สามารถรวมข้อมูลได้ เนื่องจากค่า Specification (MIN / STD / MAX) หรือหน่วยของรถชุดล่าสุดต่างกัน'};
  if(sample.outcome===-1||(sample.outcome===undefined&&value<min))belowMin++;
  if(sample.outcome===1||(sample.outcome===undefined&&value>max))aboveMax++;
  observations.push(value);
 }
 n=observations.length;
 if(n===0 && invalidSpec)return {status:'invalid_spec',n,reason:'N/A · ไม่พบข้อมูลที่มี Specification ยืนยันได้'};
 if(n<2 || !specs)return {status:'insufficient_data',n,reason:'N/A · มีข้อมูลที่ยืนยันค่าและสเปกได้น้อยกว่า 2 คัน'};
 // Same arithmetic mean, centered before summation to retain precision when the
 // source values share a large nominal and a very small specification range.
 const origin=observations[0];
 const mean=origin+observations.reduce((sum,value)=>sum+(value-origin),0)/n;
 const sumSquares=observations.reduce((sum,value)=>sum+(value-mean)**2,0);
 const sd=Math.sqrt(sumSquares/(n-1));
 if(!Number.isFinite(mean)||!Number.isFinite(sd))return {status:'unavailable',n,reason:'ผลคำนวณเกินช่วงตัวเลขที่รองรับ'};
 const [min,std,max]=specs!;
 if(!(min<max))return {status:'invalid_spec',n,reason:'ขอบเขต MIN/MAX ต้องมีช่วงกว้างมากกว่าศูนย์'};
 const withinSpec=n-belowMin-aboveMax;
 if(sd<0)return {status:'unavailable',n,reason:'ค่า SD ไม่ถูกต้อง'};
 // Same Source MIN/MAX must always yield the same LINEAR numeric x-axis.
 const domain=fixedSpecificationDomain(min,std,max);
 if(domain===null)return {status:'unavailable',n,reason:'ขอบเขตสเปกไม่รองรับการแสดงกราฟ'};
 // Sample only inside source MIN/MAX. Include the true peak exactly when visible,
 // so even a very small SD cannot lose its peak between grid samples.
 const visualSd=Math.max(sd,(max-min)*VISUAL_SD_FLOOR_RATIO);
 const coordinates=Array.from({length:321},(_,i)=>i===320?max:min+(max-min)*(i/320));
 if(mean>=min&&mean<=max)coordinates.push(mean);
 const xs=[...new Set(coordinates)].sort((a,b)=>a-b);
 const pdf=(width:number)=>xs.map(x=>({x,y:Math.exp(-0.5*((x-mean)/width)**2)/(width*Math.sqrt(2*Math.PI))}));
 const curve=sd>0?pdf(sd):[];
 const visualCurve=sd>0?pdf(visualSd):[];
 if([...curve,...visualCurve].some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))
  return {status:'unavailable',n,reason:'ไม่สามารถคำนวณ Normal Fit เป็นค่าจำกัดได้'};
 return {status:sd===0?'zero_sd':'ready',mean,sd,n,min,std,max,unit,belowMin,withinSpec,aboveMax,
  domain,curve,visualSd,visualCurve};
}
