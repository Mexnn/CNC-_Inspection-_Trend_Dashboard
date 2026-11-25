import { boomMapping } from './boom-mapping.js';

export type Section = 'center' | 'arm' | 'boom';
type Base = {point_id:string;label:string;actual:string};
export type Point = (Base & {kind:'choice'}) | (Base & {kind:'measurement';std:string;min:string;max:string});
type MeasurementPoint=Extract<Point,{kind:'measurement'}>;
export function stationPoint(point:MeasurementPoint):MeasurementPoint;
export function stationPoint(point:Point):Point;
export function stationPoint(point:Point):Point{
 const id=point.point_id;
 if(point.kind==='choice')return {...point,actual:id+'_choice'};
 return {...point,actual:id+'_actual',std:id+'_std',min:id+'_min',max:id+'_max'};
}
const col=(n:number,s='n')=>`cluster_1_${n}_${s}`;
const choice=(point_id:string,label:string,n:number,s='n'):Point=>Object.freeze({point_id,label,kind:'choice',actual:col(n,s)});
const measure=(point_id:string,label:string,a:number,s:number,min:number,max:number):Point=>Object.freeze({point_id,label,kind:'measurement',actual:col(a),std:col(s,'t'),min:col(min),max:col(max)});

// Public labels follow the approved CNC Center Section / CNC ARM Check Sheets.
// Internal point IDs and source column mappings stay unchanged.
const center:Point[]=[
 choice('c1','1 ตรวจสอบผิวงาน Face Milling (จุดประกอบ Lower Frame)',11),
 choice('c2','2 ตรวจสอบรูและเกลียว (จุดประกอบ Ring Slewing)',12),
 choice('c3','3 ตรวจสอบผิวงาน Face Milling (จุดประกอบ Swing Motor)',13),
 choice('c4','4 ตรวจสอบรูและเกลียว (จุดประกอบ Swing Motor)',14),
 measure('c5_x','5 ตรวจสอบขนาดรู Machine จุดประกอบ Swing Motor — แกน X',18,15,16,17),
 measure('c5_y','5 ตรวจสอบขนาดรู Machine จุดประกอบ Swing Motor — แกน Y',19,15,16,17),
 measure('c6_1_lh','6.1 ตรวจสอบขนาดรู Machine จุดประกอบ Boom — ด้านซ้าย (LH)',25,22,23,24),
 measure('c6_1_rh','6.1 ตรวจสอบขนาดรู Machine จุดประกอบ Boom — ด้านขวา (RH)',26,22,23,24),
 measure('c6_2_thickness','6.2 ตรวจสอบขนาดความหนาจุดประกอบ Swing Motor',61,64,65,60),
 measure('c7_lh','7 ตรวจสอบขนาดรู Machine จุดประกอบ Boom Cylinder — ด้านซ้าย (LH)',32,29,30,31),
 measure('c7_rh','7 ตรวจสอบขนาดรู Machine จุดประกอบ Boom Cylinder — ด้านขวา (RH)',34,29,30,31),
 choice('c8_lh','8 ตรวจเช็คด้วย Pin จุดประกอบ Cylinder — ด้านซ้ายทะลุผ่าน',37),
 choice('c8_rh','8 ตรวจเช็คด้วย Pin จุดประกอบ Cylinder — ด้านขวาทะลุผ่าน',38),
 choice('c9','9 ตรวจเช็คด้วย Pin จุดประกอบ Boom — ทะลุผ่าน',39),
];

const arm:Point[]=[];
const groups=[
 ['Top boss',93,148,146,147],
 ['Idler boss',97,150,144,145],
 ['Center boss',101,149,142,143],
 ['Bracket A',105,151,140,141],
 ['Bracket B',109,152,138,139],
] as const;
groups.forEach(([point,a,s,min,max],i)=>['lh_x','lh_y','rh_x','rh_y'].forEach((side,j)=>{
 const [location,axis]=side.split('_');
 const thaiSide=location==='lh'?'ด้านซ้าย (LH)':'ด้านขวา (RH)';
 arm.push(measure(`a${i+1}_${side}`,`${i+1} ตรวจสอบขนาดรู Machine จุด ${point} — ${thaiSide} แกน ${axis.toUpperCase()}`,a+j,s,min,max));
}));
arm.push(
 measure('a6_width','6 ตรวจสอบความกว้างจุด Top boss — ด้านบน Boss',113,154,135,136),
 measure('a7_width','7 ตรวจสอบความกว้างจุด Idler boss — ด้านบน Boss',114,155,133,134),
 measure('a8_width','8 ตรวจสอบความกว้างจุด Center boss — ด้านล่าง Boss',115,156,131,132),
);
for(const [n,label,a,b,s,min,max] of [[9,'Top boss',117,118,157,129,130],[10,'Idler boss',120,121,158,127,128],[11,'Center boss',123,124,159,125,126]] as const){
 arm.push(
  measure(`a${n}_gap_lh`,`${n} ตรวจสอบความลึกบ่าของบูช (Gap) จุด ${label} — ด้านซ้าย (LH)`,a,s,min,max),
  measure(`a${n}_gap_rh`,`${n} ตรวจสอบความลึกบ่าของบูช (Gap) จุด ${label} — ด้านขวา (RH)`,b,s,min,max),
 );
}
for(const [n,label,a,b] of [[9,'Top boss',161,162],[10,'Idler boss',164,163],[11,'Center boss',165,166]] as const){
 arm.push(
  choice(`a${n}_bushing`,`${n} ตรวจสอบการอัดบูชถูกต้อง จุด ${label}`,a,'t'),
  choice(`a${n}_pin`,`${n} ตรวจเช็คด้วยการสวม Pin ทะลุผ่าน จุด ${label}`,b,'t'),
 );
}
const boom: Point[] = boomMapping.map(point => {
 const base = {point_id:point.id, label:point.kind==='measurement'?point.label+' — '+point.component:point.label, actual:point.id+'_actual'};
 return point.kind==='choice' ? {...base,kind:'choice'} :
  {...base,kind:'measurement',std:point.id+'_std',min:point.id+'_min',max:point.id+'_max'};
});

export const registry=Object.freeze({
 center:Object.freeze({table:'public.report_1562',model:col(0,'t'),serial:col(1,'t'),points:Object.freeze(center)}),
 arm:Object.freeze({table:'public.report_1597',model:col(1,'t'),serial:col(2,'t'),points:Object.freeze(arm)}),
 boom:Object.freeze({table:'public.boom_inspection_mirror',model:'model',serial:'serial',points:Object.freeze(boom)}),
});
