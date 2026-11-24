import { originals, type CellRef } from './contracts.js';
import { createMappingRegistry, type CoverageRelease, type FormBinding, type MappingRelease,
  type PointBinding } from './mapping-registry.js';
import type { RequiredPoint } from './required-points.js';

export const sec305MappingVersion='sec305-offline-v1';
export const sec305CoverageVersion='sec305-coverage-v1';

type ArchivedPoint =
  | readonly [id:string,meaning:string,actual:number]
  | readonly [id:string,meaning:string,actual:number,std:number,min:number,max:number];

// Frozen Sec265 evidence snapshot. New reviews belong in a new release.
const evidencedForms=[
  [1463,12,"af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c:022fa65f991af0836ebcafe653e2ab10bbd85dd6fa001ea506cb6bf32af8ffa9"],
  [1508,13,"af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c:b3a8ff1c6c83a551a293f2271ee6201ebb1b7e4159a2a164a4b6ab6deb030d20"],
  [1510,14,"af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c:b3a8ff1c6c83a551a293f2271ee6201ebb1b7e4159a2a164a4b6ab6deb030d20"],
  [1558,15,"af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c:c96020fd1c691b96569e6d3c6a421249a801914b1e8bfc0d0241941c6bcb77ba"],
  [1595,16,"af9b2ff916aa102388d3ded4d7b7bf6cd4739b7cb93d6499f14996b0df57ac0c:734dcf49cbea2d396c113e0e5778c8db0939ffe7374945c7c24aced6f209d524"],
  [1652,20,"1461427a06e58431af24d2782e5fe110ce0f8e6aa7d12293cf8335eb899e63a4:df5ce65e78b8c7fc00ead4fc07237b4edb520573cca9cd5741183f0ed74dd466"],
  [1653,21,"1461427a06e58431af24d2782e5fe110ce0f8e6aa7d12293cf8335eb899e63a4:4deb007e729808e748ae776241fecf72bc33829ba0dc0dd9ca145790337684e3"],
  [1729,22,"1461427a06e58431af24d2782e5fe110ce0f8e6aa7d12293cf8335eb899e63a4:2a21a2c2d3eff8363395b020938a3dc300412bb505711c8507f3e575de7cdfe5"],
] as const;

const evidencedPoints=[
  ["b1_lh_x","1 ขนาดรู Machine จุด Top boss / LH · X",93,148,146,147],
  ["b1_lh_y","1 ขนาดรู Machine จุด Top boss / LH · Y",94,148,146,147],
  ["b1_rh_x","1 ขนาดรู Machine จุด Top boss / RH · X",95,148,146,147],
  ["b1_rh_y","1 ขนาดรู Machine จุด Top boss / RH · Y",96,148,146,147],
  ["b2_lh_x","2 ขนาดรู Machine จุด Bracket / LH · X",97,150,144,145],
  ["b2_lh_y","2 ขนาดรู Machine จุด Bracket / LH · Y",98,150,144,145],
  ["b2_rh_x","2 ขนาดรู Machine จุด Bracket / RH · X",99,150,144,145],
  ["b2_rh_y","2 ขนาดรู Machine จุด Bracket / RH · Y",100,150,144,145],
  ["b3_lh_x","3 ขนาดรู Machine จุด Center boss / LH · X",101,149,142,143],
  ["b3_lh_y","3 ขนาดรู Machine จุด Center boss / LH · Y",102,149,142,143],
  ["b3_rh_x","3 ขนาดรู Machine จุด Center boss / RH · X",103,149,142,143],
  ["b3_rh_y","3 ขนาดรู Machine จุด Center boss / RH · Y",104,149,142,143],
  ["b4_lh_x","4 ขนาดรู Machine จุด Foot boss / LH · X",105,151,140,141],
  ["b4_lh_y","4 ขนาดรู Machine จุด Foot boss / LH · Y",106,151,140,141],
  ["b4_rh_x","4 ขนาดรู Machine จุด Foot boss / RH · X",107,151,140,141],
  ["b4_rh_y","4 ขนาดรู Machine จุด Foot boss / RH · Y",108,151,140,141],
  ["b5_width","5 ความกว้างด้านใน Top boss / ความกว้าง",113,154,135,136],
  ["b6_width","6 ความกว้างด้านนอก Foot boss / ความกว้าง",115,155,133,134],
  ["b7_bushing","7 ตรวจสอบการอัดบูช Foot boss / การอัดบูช",89],
  ["b7_pin","7 ตรวจด้วยการสวม Pin จุด Foot boss / การสวม Pin",90],
  ["b7_gap_lh","7 ความลึกบ่าของบูช Foot boss (Gap) / LH",123,159,125,126],
  ["b7_gap_rh","7 ความลึกบ่าของบูช Foot boss (Gap) / RH",124,159,125,126],
] as const satisfies readonly ArchivedPoint[];

const boomModels=['13T','20T','25T','35T'] as const;
const choiceEvidence=['Sec265 selected definition and workbook fingerprints',
  'Sec299/300 reviewed item 7 source option labels', 'BOOM 13T/20T/25T/35T Check Sheets'];
const measurementEvidence=['Sec265 selected definition and workbook fingerprints',
  'Sec295 VERIFIED field location; per-Form engineering specifications open'];
const ref=(clusterId:number,type:string):CellRef=>({sheetNumber:1,clusterId,type});
const numeric=(clusterId:number)=>ref(clusterId,'InputNumeric');
const text=(clusterId:number)=>ref(clusterId,'KeyboardText');

const boomForms:readonly FormBinding[]=evidencedForms.map(([formId,formRevision,fingerprint])=>({
  station:'boom',originalFormId:originals.boom,formId,formRevision,
  fingerprint:`sec265:${fingerprint}`,status:'VERIFIED',
  identity:{model:text(1),serial:text(2)},
  evidence:['Sec265 exact Form selected-field and workbook fingerprints','Sec295 field evidence'],
  points:evidencedPoints.map(([point,,actual,std,min,max]):PointBinding=>std===undefined?{
    point,kind:'choice',actual:ref(actual,'MultipleChoiceNumber'),status:'VERIFIED',
    models:boomModels,evidence:choiceEvidence,encoding:{version:'sec265-raw-1-ok-2-ng',codes:{'1':1,'2':0}},
  }:{
    point,kind:'measurement',actual:numeric(actual),std:text(std),
    min:numeric(min),max:numeric(max),status:'VERIFIED',
    models:boomModels,unit:null,specifications:[],evidence:measurementEvidence,
  }),
}));

const mapping:MappingRelease={
  schemaVersion:1,version:sec305MappingVersion,forms:boomForms,
  canonicalPoints:evidencedPoints.map(([id,meaning])=>({station:'boom',id,meaning,
    evidence:'Sec265 Check Sheet point and axis review'})),
};

// Sec265 reviewed required list. Keep this independent from mapping bindings and their statuses.
const required:readonly RequiredPoint[]=[
  ...['b1','b2','b3','b4'].flatMap(group=>['lh_x','lh_y','rh_x','rh_y'].map(axis=>group+'_'+axis)),
  'b5_width','b6_width','b7_gap_lh','b7_gap_rh',
].map(point=>({point,kind:'measurement',applicability:'required'}));
const requiredChoices:readonly RequiredPoint[]=['b7_bushing','b7_pin'].map(point=>
  ({point,kind:'choice',applicability:'required'}));
const coverage:CoverageRelease={
  version:sec305CoverageVersion,
  forms:evidencedForms.flatMap(([formId,formRevision,fingerprint])=>boomModels.map(model=>({
    station:'boom' as const,originalFormId:originals.boom,formId,formRevision,
    fingerprint:`sec265:${fingerprint}`,model,coverage:'verified' as const,
    evidence:'Sec265 independent 20-axis and 2-choice Required Point Inventory for fingerprinted BOOM Check Sheets',
    points:[...required,...requiredChoices],
  }))),
};

export const sec305Registry=createMappingRegistry([mapping],[coverage]);
