import { renderToStaticMarkup } from 'react-dom/server';
import { describe,it,expect } from 'vitest';
import { analyzeDistribution,fixedSpecificationDomain,standardNominal,type MeasurementSample } from '../../src/features/process-capability/distribution-math';
import { DistributionCurve } from '../../src/features/process-capability/DistributionCurve';
import { DistributionPage } from '../../src/features/process-capability/DistributionPage';
import { visualTone,VISUAL_REFERENCE_COLORS } from '../../src/features/process-capability/distribution-visual-color';

const ids=Array.from({length:30},(_,i)=>String(100+i));
function rows(values:number[],min:number,nominal:string,max:number):MeasurementSample[]{
 return values.map((actual,i)=>({reportId:ids[i],actual:String(actual),min:String(min),std:nominal,max:String(max)}));
}
const seq=(n:number,fn:(i:number)=>number)=>Array.from({length:n},(_,i)=>fn(i));
const render=(values:number[],min:number,nominal:string,max:number)=>
 renderToStaticMarkup(<DistributionCurve label="X" samples={rows(values,min,nominal,max)} cohort={ids.slice(0,values.length)}/>);
const refs=(html:string)=>[...html.matchAll(/class="pc-spec-line" data-ref="(MIN|TARGET|MAX)" data-value="([^"]+)" x1="([^"]+)"/g)]
 .map(m=>({key:m[1],value:Number(m[2]),x:Number(Number(m[3]).toFixed(7))}));

describe('Process Capability — CENTER + ARM cohort direction visualization',()=>{
 it('renders rolling scope without a date filter',()=>{
  const html=renderToStaticMarkup(<DistributionPage onSessionExpired={()=>{}}/>);
  expect(html).toContain('แนวโน้มจากรถ 30 คันล่าสุดแบบต่อเนื่อง');
  expect(html).not.toContain('วันก่อนหน้า');
  expect(html).toContain('<option value="center">CENTER</option>');
  expect(html).toContain('<option value="arm">ARM</option>');
 });
 it('does not render the removed information strip',()=>{
  const html=renderToStaticMarkup(<DistributionPage onSessionExpired={()=>{}}/>);
  expect(html).not.toContain('info-strip');
  expect(html).not.toContain('เวลาลงทะเบียนจาก Source');
  expect(html).not.toContain('อัปเดต Snapshot');
  expect(html).not.toContain('จำนวนรถที่ใช้วิเคราะห์');
  expect(html).not.toContain('ทุกแกนของจุดตรวจนี้ใช้รถและเอกสารชุดเดียวกัน');
  expect(html).toContain('aria-label="Section"');
  expect(html).toContain('aria-label="Model"');
  expect(html).toContain('aria-label="จุดตรวจ Measurement"');
 });
 it('computes N30 Mean, unbiased sample SD and finite statistical PDF points inside the source bounds',()=>{
  const v=seq(30,i=>i+1),fit=analyzeDistribution(rows(v,0,'12',40),ids);
  expect(fit.status).toBe('ready');
  if(fit.status!=='ready')return;
  expect(fit.mean).toBe(15.5);
  expect(fit.sd).toBeCloseTo(Math.sqrt(77.5),11);
  expect(fit.target).toBe(20);
  expect(fit.n).toBe(30);
  expect(fit.belowMin).toBe(0);expect(fit.withinSpec).toBe(30);expect(fit.aboveMax).toBe(0);
  expect(fit.curve.length).toBeGreaterThanOrEqual(321);
  expect(fit.curve.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.y>=0)).toBe(true);
  expect(fit.curve[0].x).toBeCloseTo(fit.min,12);
  expect(fit.curve[fit.curve.length-1].x).toBeCloseTo(fit.max,12);
 });
 it('places MIN/TARGET/MAX at exact stable linear coordinates; STD=MIN is not overwritten',()=>{
  const a=seq(30,i=>270+.033+i*.0004);
  const b=seq(30,i=>270+.054+i*.0005);
  const first=render(a,270,'270 (0,+0.081)',270.081);
  const second=render(b,270,'270 (0,+0.081)',270.081);
  const r=refs(first);
  expect(r.map(x=>x.key)).toEqual(['MIN','TARGET','MAX']);
  expect(r.map(x=>x.value)).toEqual([270,270.0405,270.081]);
  expect(r.map(x=>x.x)).toEqual([66,235,404]);
  expect(refs(second)).toEqual(r);
  expect(first).toContain('data-chart-mode="linear-spec-midpoint"');
  expect(first).toContain('270 (0,+0.081)');
  expect(first).toContain('STD ดิบจาก Check Sheet');
  expect(first).not.toContain('class="pc-actual-tick"');
  const meanX=(html:string)=>Number(html.match(/data-mean-x="([^"]+)"/)?.[1]);
  expect(meanX(second)).toBeGreaterThan(meanX(first));
  const domain=fixedSpecificationDomain(270,270,270.081);
  expect(domain?.[0]).toBeLessThan(270);expect(domain?.[1]).toBeGreaterThan(270.081);
 });
 it('keeps real ARM asymmetric nominal separate from the midpoint, accepts original tolerances',()=>{
  const cases:[string,number,number,number][]=[
   ['85 (0.1,+0.2 )',85.1,85.2,85],['Ø 95 (-0,+0.035 )',95,95.035,95],
   ['Ø 60 (+0.1,+0.2 )',60.1,60.2,60],['238mm. (+0,-0.2 )',237.8,238,238],
   ['5mm. (+0.5,-0 )',5,5.5,5]];
  for(const [raw,min,max,nominal] of cases){
   expect(standardNominal(raw,min,max)).toBe(nominal);
   const values=seq(30,i=>min+(max-min)*(.26+.5*i/29));
   const fit=analyzeDistribution(rows(values,min,raw,max),ids);
   expect(fit.status).toBe('ready');
   if(fit.status!=='ready')continue;
   expect(fit.std).toBe(nominal);
   expect(fit.target).toBeCloseTo((min+max)/2,9);
   const r=refs(render(values,min,raw,max));
   expect(r.map(x=>x.x)).toEqual([66,235,404]);
  }
  expect(standardNominal('270 (0,+0.081)',270,270.08)).toBeNull();
 });
 it('uses only an evidence-backed, bounds-consistent CENTER Sec273 interpretation and keeps raw STD visible',()=>{
  const data=rows(seq(30,i=>66.6+i*.01),66.5,'67 (-5,+0)',67).map(row=>({...row,
   stdInterpretation:{derived:'67 (-0.5,+0)',nominal:'67',discrepancy:true,evidence:'Sec273 confirmed nominal and source MIN/MAX'},
  }));
  expect(analyzeDistribution(data,ids,'center').status).toBe('ready');
  const html=renderToStaticMarkup(<DistributionCurve label="6.2 Thickness" samples={data} cohort={ids} section="center"/>);
  expect(html).toContain('STD ดิบจาก Check Sheet: 67 (-5,+0)');
  expect(html).toContain('STD ตีความตาม Sec273: 67 (-0.5,+0)');
  expect(analyzeDistribution(data,ids,'arm').status).toBe('invalid_spec');
  expect(analyzeDistribution(data.map(row=>({...row,stdInterpretation:undefined})),ids,'center').status).toBe('invalid_spec');
  expect(analyzeDistribution(data.map((row,i)=>i===0?{...row,stdInterpretation:{...row.stdInterpretation!,derived:'67 (-1,+0)'}}:row),ids,'center').status).toBe('invalid_spec');
  expect(analyzeDistribution(data.map((row,i)=>i===0?{...row,stdInterpretation:{...row.stdInterpretation!,evidence:' '}}:row),ids,'center').status).toBe('invalid_spec');
 });
 it('counts strict Actual failures independently of the fitted Mean and standard deviation',()=>{
  const v=seq(30,i=>270+.021+i*.001);
  v[0]=269.999;v[29]=270.082;
  const fit=analyzeDistribution(rows(v,270,'270 (0,+0.081)',270.081),ids);
  expect(fit.status).toBe('ready');
  if(fit.status!=='ready')return;
  expect([fit.belowMin,fit.withinSpec,fit.aboveMax]).toEqual([1,28,1]);
  const html=render(v,270,'270 (0,+0.081)',270.081);
  expect(html).toContain('data-count-below="1"');
  expect(html).toContain('data-count-within="28"');
  expect(html).toContain('data-count-above="1"');
  expect(html).toContain('data-visual-status="center"');
  expect(html).toContain('แนวโน้มอยู่ใกล้ TARGET');
 });
 it('classifies direction from the unrounded Mean only, including inclusive green boundaries',()=>{
  for(const [mean,min,max,color] of [[270.0105,270,270.081,'#d49b11'],[49.1039,49,49.2,'#16a34a'],[49.185,49,49.2,'#dc2626'],[5,0,10,'#16a34a'],[2.5,0,10,'#16a34a'],[7.5,0,10,'#16a34a'],[2.49999999,0,10,'#d49b11'],[7.50000001,0,10,'#dc2626'],[-1,0,10,'#d49b11'],[11,0,10,'#dc2626']] as const){
   expect(visualTone(mean,min,max).stroke).toBe(color);
  }
  expect(visualTone(5+1e-14,0,10).delta).toBeGreaterThan(0);
  expect(()=>visualTone(5,0,0)).toThrow();
  expect(()=>visualTone(Number.NaN,0,10)).toThrow();
  expect(VISUAL_REFERENCE_COLORS.center).toBe('#16a34a');
 });
 it('keeps decimal green boundaries inclusive without rounding away nearby directions',()=>{
  for(const mean of [49.05,49.15]){
   expect(visualTone(mean,49,49.2).status).toBe('center');
   const values=seq(30,()=>mean);
   const fit=analyzeDistribution(rows(values,49,'49.1',49.2),ids);
   expect(fit.status).toBe('zero_sd');
   if(fit.status!=='zero_sd')return;
   expect(fit.mean).toBe(mean);expect(fit.sd).toBe(0);
   expect(visualTone(fit.mean,49,49.2).status).toBe('center');
  }
  expect(visualTone(49.05-1e-12,49,49.2).status).toBe('toward_min');
  expect(visualTone(49.15+1e-12,49,49.2).status).toBe('toward_max');
 });
 it('keeps the 49.1039 cohort green with exactly one above-MAX Actual',()=>{
  const values=[49.21,...seq(29,()=>(49.1039*30-49.21)/29)];
  const fit=analyzeDistribution(rows(values,49,'49.1',49.2),ids);
  expect(fit.status).toBe('ready');if(fit.status!=='ready')return;
  expect(fit.mean).toBeCloseTo(49.1039,10);expect(fit.aboveMax).toBe(1);
  expect(fit.belowMin).toBe(0);
  const html=render(values,49,'49.1',49.2);
  expect(html).toContain('data-visual-status="center"');
  expect(html).toContain('stroke="#16a34a"');
  expect(html).toContain('แนวโน้มอยู่ใกล้ TARGET');
 });
 it('keeps the selected X and Y statistical samples separate',()=>{
  const x=analyzeDistribution(rows(seq(30,i=>1+i*.01),0,'5',10),ids);
  const y=analyzeDistribution(rows(seq(30,i=>8+i*.01),0,'5',10),ids);
  expect(x.n).toBe(30);expect(y.n).toBe(30);
  if(x.status!=='ready'||y.status!=='ready')throw Error('Expected two valid separate axes');
  expect(x.mean).toBeCloseTo(1.145,12);expect(y.mean).toBeCloseTo(8.145,12);
  expect(visualTone(x.mean,0,10).status).toBe('toward_min');
  expect(visualTone(y.mean,0,10).status).toBe('toward_max');
 });
 it('renders center/left/right distribution movement from 30 matched vehicles without changing geometry',()=>{
  for(const [fraction,direction,status] of [[.5,'aligned','center'],[.1,'left','toward_min'],[.9,'right','toward_max']] as const){
   const v=seq(30,i=>270+.081*(fraction+(i-14.5)*.002));
   const html=render(v,270,'270 (0,+0.081)',270.081);
   expect(refs(html).map(x=>x.x)).toEqual([66,235,404]);
   expect(html).toContain('data-visual-direction="'+direction+'"');
   expect(html).toContain('data-visual-status="'+status+'"');
   expect(html).toContain('data-actual-count="30"');
   expect(html).toContain('data-count-within="30"');
   expect(html).toContain('class="pc-fitted-curve"');
   expect(html).not.toContain('pc-actual-rug');
  }
 });
 it('guards source identity, 2..30 cohort, invalid/mixed specs and zero sample SD',()=>{
  const v=seq(30,i=>10+i*.05),data=rows(v,0,'12',40);
  for(const n of [2,9,21,29,30])expect(analyzeDistribution(data.slice(0,n),ids.slice(0,n)).status).toBe('ready');
  expect(analyzeDistribution(data.slice(0,1),ids.slice(0,1)).status).toBe('insufficient_data');
  expect(analyzeDistribution(data,ids.slice(0,29)).status).toBe('unavailable');
  expect(analyzeDistribution(data,[...ids.slice(0,29),ids[0]]).status).toBe('unavailable');
  expect(analyzeDistribution([...data,{...data[0],reportId:'extra'}],[...ids,'extra']).status).toBe('insufficient_data');
  expect(analyzeDistribution(rows(seq(30,()=>5),0,'12',40),ids).status).toBe('zero_sd');
  expect(analyzeDistribution(data.map((r,i)=>i===4?{...r,actual:null}:r),ids).status).toBe('unavailable');
  expect(analyzeDistribution(data.map((r,i)=>i===4?{...r,max:'41'}:r),ids).status).toBe('invalid_spec');
  expect(analyzeDistribution(data.map((r,i)=>i===4?{...r,std:'DIA'}:r),ids).status).toBe('invalid_spec');
  expect(fixedSpecificationDomain(100,100,100)).toBeNull();
 });
 it('suppresses only an axis with mixed MIN, nominal or MAX and preserves its cohort',()=>{
  const data=rows(seq(30,i=>2+i*.01),0,'5',10);
  for(const change of [{min:'1'},{std:'6'},{max:'11'}]){
   const mixed=data.map((row,i)=>i===12?{...row,...change}:row);
   const result=analyzeDistribution(mixed,ids);
   expect(result.status).toBe('invalid_spec');
   const html=renderToStaticMarkup(<DistributionCurve label="X" samples={mixed} cohort={ids}/>);
   expect(html).toContain('Specification');expect(html).not.toContain('pc-fitted-curve');
   expect(mixed.map(row=>row.reportId)).toEqual(ids);
  }
  expect(analyzeDistribution(data,ids).status).toBe('ready');
  expect(analyzeDistribution(data.map((r,i)=>i===0?{...r,min:'NaN'}:r),ids).status).toBe('invalid_spec');
 });
 it('does not invent quality cause, SPC, vehicle data or alternative chart type',()=>{
  const html=render(seq(30,i=>3+i*.03),0,'12',40);
  expect(html).not.toContain('Tool Wear Suspected');
  expect(html).not.toContain('Process Stable / Good Capability');
  expect(html).toContain('Sample SD');
  expect(html).toContain('Target Midpoint');
  expect(html).not.toContain('pc-actual-tick');
 });
 it('keeps true sample SD and PDF separate from the broadened, clipped visual curve',()=>{
  const values=seq(30,i=>270.0105+(i-14.5)*.00001);
  const fit=analyzeDistribution(rows(values,270,'270 (0,+0.081)',270.081),ids);
  expect(fit.status).toBe('ready');if(fit.status!=='ready')return;
  expect(fit.mean).toBeCloseTo(270.0105,10);
  expect(fit.sd).toBeCloseTo(Math.sqrt(77.5)*.00001,12);
  expect(fit.visualSd).toBeCloseTo(.081*.12,12);
  expect(fit.visualCurve.every(p=>p.x>=fit.min&&p.x<=fit.max&&Number.isFinite(p.y))).toBe(true);
  expect(fit.visualCurve.some(p=>p.x===fit.mean)).toBe(true);
  expect(fit.curve.find(p=>p.x===fit.mean)?.y).toBeCloseTo(1/(fit.sd*Math.sqrt(2*Math.PI)),8);
  const html=render(values,270,'270 (0,+0.081)',270.081);
  expect(html).toContain('data-clip-min="270"');
  expect(html).toContain('data-clip-max="270.081"');
  expect(html).toContain('ภาพแนวโน้มการกระจาย');
  expect(html).toContain('แนวโน้มอาจทำให้เกิด: -');
  expect(html).not.toContain('pc-fixed-scale-warning');
 });
 it('uses observed SD above the visual floor and handles tiny specifications',()=>{
  for(const [min,max,values] of [[0,10,seq(30,i=>i/3)],[1,1.000000001,seq(30,i=>1+i*1e-12)]] as [number,number,number[]][]){
   const fit=analyzeDistribution(rows(values,min,String(min),max),ids);
   expect(fit.status).toBe('ready');if(fit.status!=='ready')continue;
   expect(fit.visualSd).toBe(Math.max(fit.sd,(max-min)*.12));
   expect(fit.visualCurve.every(p=>Number.isFinite(p.y))).toBe(true);
  }
 });
 it('shows zero spread as a Mean reference without inventing a bell curve',()=>{
  const html=render(seq(30,()=>5),0,'5',10);
  expect(html).toContain('ข้อมูลไม่มีการกระจาย');
  expect(html).toContain('class="pc-mean-line"');
  expect(html).not.toContain('class="pc-fitted-curve"');
  expect(html).toContain('data-visual-status="center"');
 });
 it('preserves out-of-range Mean without a false in-range peak',()=>{
  for(const values of [seq(30,i=>-5+i*.001),seq(30,i=>15+i*.001)]){
   const html=render(values,0,'5',10);
   expect(html).toContain('อยู่นอกช่วง');
   const fit=analyzeDistribution(rows(values,0,'5',10),ids);
   expect(fit.status).toBe('ready');if(fit.status!=='ready')continue;
   expect(fit.visualCurve.every(p=>p.x>=0&&p.x<=10)).toBe(true);
   expect(fit.visualCurve.some(p=>p.x===fit.mean)).toBe(false);
  }
 });
 it('rejects empty, non-finite Actual and reversed bounds without a green fallback',()=>{
  expect(analyzeDistribution([],[]).status).toBe('insufficient_data');
  for(const actual of ['NaN','Infinity','-Infinity','oops','',null]){
   const data=rows([4,5],0,'5',10);data[0].actual=actual;
   const fit=analyzeDistribution(data,ids.slice(0,2));
   expect(fit.status).toBe('unavailable');
   const html=renderToStaticMarkup(<DistributionCurve label="X" samples={data} cohort={ids.slice(0,2)}/>);
   expect(html).not.toContain('pc-tone-indicator');
  }
  expect(analyzeDistribution(rows([4,5],10,'5',0),ids.slice(0,2)).status).toBe('invalid_spec');
 });

});
