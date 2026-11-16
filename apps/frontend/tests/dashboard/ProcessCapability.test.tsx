import { renderToStaticMarkup } from 'react-dom/server';
import { describe,it,expect } from 'vitest';
import { analyzeDistribution,fixedSpecificationDomain,standardNominal,type MeasurementSample } from '../../src/features/process-capability/distribution-math';
import { DistributionCurve } from '../../src/features/process-capability/DistributionCurve';
import { DistributionPage,previousBangkokDay } from '../../src/features/process-capability/DistributionPage';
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

describe('Process Capability — unified CENTER + ARM midpoint/normal/quality demonstration',()=>{
 it('selects only yesterday in Bangkok across midnight and year boundaries',()=>{
  expect(previousBangkokDay(new Date('2026-11-16T02:58:00Z'))).toBe('2026-11-15');
  expect(previousBangkokDay(new Date('2026-11-15T17:01:00Z'))).toBe('2026-11-15');
  expect(previousBangkokDay(new Date('2026-12-31T17:20:00Z'))).toBe('2026-12-31');
  expect(previousBangkokDay(new Date('2026-01-01T00:00:00+07:00'))).toBe('2025-12-31');
 });
 it('renders CENTER+ARM filters with non-editable previous-day and one-axis UI',()=>{
  const html=renderToStaticMarkup(<DistributionPage onSessionExpired={()=>{}}/>);
  expect(html).toContain('<option value="center">CENTER</option>');
  expect(html).toContain('<option value="arm">ARM</option>');
  expect(html).toContain('data-source-day="');
  expect(html).toContain('วันก่อนหน้า (อัตโนมัติ)');
  expect(html).not.toContain('calendar-trigger');
  expect(html).toContain('เลือก Model');
  expect(html).not.toContain('DEMO-');
 });
 it('computes N30 Mean, unbiased sample SD and 161 finite normal density points',()=>{
  const v=seq(30,i=>i+1),fit=analyzeDistribution(rows(v,0,'12',40),ids);
  expect(fit.status).toBe('ready');
  if(fit.status!=='ready')return;
  expect(fit.mean).toBe(15.5);
  expect(fit.sd).toBeCloseTo(Math.sqrt(77.5),11);
  expect(fit.target).toBe(20);
  expect(fit.n).toBe(30);
  expect(fit.belowMin).toBe(0);expect(fit.withinSpec).toBe(30);expect(fit.aboveMax).toBe(0);
  expect(fit.curve).toHaveLength(161);
  expect(fit.curve.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.y>=0)).toBe(true);
  expect(fit.curve[0].x).toBeCloseTo(fit.domain[0],12);
  expect(fit.curve[160].x).toBeCloseTo(fit.domain[1],12);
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
  expect(first).toContain('STD Nominal');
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
  expect(html).toContain('data-visual-status="out_of_spec"');
  expect(html).toContain('พบ Actual หลุด MIN/MAX');
 });
 it('uses symmetric green/yellow on both sides and RED only for actual NG',()=>{
  expect(visualTone(5,0,10,0,0).stroke).toBe(VISUAL_REFERENCE_COLORS.center);
  expect(visualTone(2.5,0,10,0,0).status).toBe('center');
  expect(visualTone(7.5,0,10,0,0).status).toBe('center');
  expect(visualTone(2.49,0,10,0,0).status).toBe('near_limit');
  expect(visualTone(7.51,0,10,0,0).status).toBe('near_limit');
  expect(visualTone(2,0,10,0,0).direction).toBe('left');
  expect(visualTone(8,0,10,0,0).direction).toBe('right');
  expect(visualTone(2,0,10,0,0).stroke).toBe(VISUAL_REFERENCE_COLORS.nearLimit);
  expect(visualTone(8,0,10,0,0).stroke).toBe(VISUAL_REFERENCE_COLORS.nearLimit);
  expect(visualTone(5,0,10,1,0).stroke).toBe(VISUAL_REFERENCE_COLORS.outOfSpec);
  expect(visualTone(5,0,10,0,1).stroke).toBe(VISUAL_REFERENCE_COLORS.outOfSpec);
  expect(()=>visualTone(5,0,0,0,0)).toThrow();
  expect(()=>visualTone(Number.NaN,0,10,0,0)).toThrow();
 });
 it('renders center/left/right distribution movement from 30 matched vehicles without changing geometry',()=>{
  for(const [fraction,direction,status] of [[.5,'aligned','center'],[.1,'left','near_limit'],[.9,'right','near_limit']] as const){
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
 it('does not invent quality cause, SPC, vehicle data or alternative chart type',()=>{
  const html=render(seq(30,i=>3+i*.03),0,'12',40);
  expect(html).not.toContain('Tool Wear Suspected');
  expect(html).not.toContain('Process Stable / Good Capability');
  expect(html).toContain('Sample SD');
  expect(html).toContain('Target Midpoint');
  expect(html).not.toContain('pc-actual-tick');
 });
});