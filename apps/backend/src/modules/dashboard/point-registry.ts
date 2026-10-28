export type Section = 'center' | 'arm';
type Base = {point_id:string;label:string;actual:string};
export type Point = (Base & {kind:'choice'}) | (Base & {kind:'measurement';std:string;min:string;max:string});
const col=(n:number,s='n')=>`cluster_1_${n}_${s}`;
const choice=(point_id:string,label:string,n:number,s='n'):Point=>Object.freeze({point_id,label,kind:'choice',actual:col(n,s)});
const measure=(point_id:string,label:string,a:number,s:number,min:number,max:number):Point=>Object.freeze({point_id,label,kind:'measurement',actual:col(a),std:col(s,'t'),min:col(min),max:col(max)});
const center:Point[]=[
 choice('c1','1 Face Milling – Lower Frame',11),choice('c2','2 Thread/Hole – Ring Slewing',12),choice('c3','3 Face Milling – Swing Motor',13),choice('c4','4 Thread/Hole – Swing Motor',14),
 measure('c5_x','5-X Swing Motor Hole X',18,15,16,17),measure('c5_y','5-Y Swing Motor Hole Y',19,15,16,17),
 measure('c6_1_lh','6.1-LH Boom Hole LH',25,22,23,24),measure('c6_1_rh','6.1-RH Boom Hole RH',26,22,23,24),measure('c6_2_thickness','6.2 Swing Motor Thickness',61,64,65,60),
 measure('c7_lh','7-LH Boom Cylinder Hole LH',32,29,30,31),measure('c7_rh','7-RH Boom Cylinder Hole RH',34,29,30,31),choice('c8_lh','8-LH Press Bushing Pin Cylinder LH',37),choice('c8_rh','8-RH Press Bushing Pin Cylinder RH',38),choice('c9','9 Press Bushing Pin Boom',39),
];
const arm:Point[]=[];
const groups=[['Top boss',93,148,146,147],['Idler boss',97,150,144,145],['Center boss',101,149,142,143],['Bracket A',105,151,140,141],['Bracket B',109,152,138,139]] as const;
groups.forEach(([label,a,s,min,max],i)=>['lh_x','lh_y','rh_x','rh_y'].forEach((side,j)=>arm.push(measure(`a${i+1}_${side}`,`${i+1} ${label} ${side.toUpperCase().replace('_','-')}`,a+j,s,min,max))));
arm.push(measure('a6_width','6 Top boss Width',113,154,135,136),measure('a7_width','7 Idler boss Width',114,155,133,134),measure('a8_width','8 Center boss Width',115,156,131,132));
for(const [n,label,a,b,s,min,max] of [[9,'Top boss',117,118,157,129,130],[10,'Idler boss',120,121,158,127,128],[11,'Center boss',123,124,159,125,126]] as const){arm.push(measure(`a${n}_gap_lh`,`${n} ${label} Gap LH`,a,s,min,max),measure(`a${n}_gap_rh`,`${n} ${label} Gap RH`,b,s,min,max));}
for(const [n,a,b] of [[9,161,162],[10,164,163],[11,165,166]] as const)arm.push(choice(`a${n}_bushing`,`${n} Bushing`,a,'t'),choice(`a${n}_pin`,`${n} Pin`,b,'t'));
export const registry=Object.freeze({
 center:Object.freeze({table:'public.report_1562',model:col(0,'t'),serial:col(1,'t'),points:Object.freeze(center)}),
 arm:Object.freeze({table:'public.report_1597',model:col(1,'t'),serial:col(2,'t'),points:Object.freeze(arm)}),
});
