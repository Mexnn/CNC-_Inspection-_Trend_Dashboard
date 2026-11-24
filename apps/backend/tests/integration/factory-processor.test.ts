import assert from 'node:assert/strict';
import test from 'node:test';
import type { RawDocument, SourceEvidence } from '../../src/modules/factory/contracts.js';
import { originals } from '../../src/modules/factory/contracts.js';
import { buildLineage, processLineage, type Mapping } from '../../src/modules/factory/processing.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import { findRequiredPointInventory, type RequiredPointInventory } from '../../src/modules/factory/required-points.js';

const source:SourceEvidence = {kind:'verified-export',source:'synthetic',snapshot:'fixture'};
const ref=(clusterId:number,type='KeyboardText')=>({sheetNumber:1,clusterId,type});

test('CENTER 897 R5 with c1 OK cannot pass the whole document',()=>{
  const version={id:10,original:10,revision:1,formId:897,status:'4',deleted:'0',registeredAt:null,updatedAt:null};
  const raw:RawDocument={
    station:'center',source,version,complete:true,
    form:{id:897,original:893,revision:5,name:null,publication:'2',deleted:'0',registeredAt:null,updatedAt:null,projection:null},
    sheets:[{id:20,reportId:10,number:1}],cells:[
      {id:0,sheetId:20,type:'KeyboardText',value:'synthetic model'},
      {id:1,sheetId:20,type:'KeyboardText',value:'synthetic serial'},
      {id:11,sheetId:20,type:'Select',value:'1'},
    ],
  };
  const mapping:Mapping={
    formId:897,formRevision:5,evidence:'synthetic verified c1',
    model:ref(0),serial:ref(1),points:[{kind:'choice',point:'c1',cell:ref(11,'Select'),codes:new Map([['1',1]])}],
  };
  const result=processLineage(buildLineage('center',10,[version],true,source),()=>mapping,{source,raw});
  assert.ok('outcome' in result);
  assert.equal(result.outcome,null);
  assert.equal(result.kind,'partial');
  assert.equal(result.inventoryStatus,'unverified');
  assert.equal(result.points.filter(point=>point.status==='missing-mapping').length,13);
});

const stations=['center','arm','boom'] as const;
function fixture(station:(typeof stations)[number], encoding:'canonical'|'legacy'='canonical'){
  const formId=90000+stations.indexOf(station), formRevision=3;
  const version={id:10,original:10,revision:1,formId,status:'4',deleted:'0',registeredAt:null,updatedAt:null};
  const identity=[
    {id:0,sheetId:20,type:'KeyboardText',value:'  Fixture Model  '},
    {id:1,sheetId:20,type:'KeyboardText',value:'Fixture Serial'},
  ];
  const codes=encoding==='canonical'?new Map<string,0|1>([['1',1],['0',0]]):new Map<string,0|1>([['0',1],['1',0]]);
  const shapes=registry[station].points;
  const cells=[...identity];
  const points:Mapping['points']=shapes.map(({point_id:point,kind},i)=>{
    const clusterId=10+i*4;
    if(kind==='choice'){
      cells.push({id:clusterId,sheetId:20,type:'Select',value:encoding==='canonical'?'1':'0'});
      return {point,kind,cell:ref(clusterId,'Select'),codes};
    }
    const vals=['10.00','10 (-1,+1)','9.00','11.00'];
    vals.forEach((value,offset)=>cells.push({id:clusterId+offset,sheetId:20,type:offset===1?'KeyboardText':'InputNumeric',value}));
    return {point,kind,actual:ref(clusterId,'InputNumeric'),std:ref(clusterId+1),min:ref(clusterId+2,'InputNumeric'),
      max:ref(clusterId+3,'InputNumeric'),verifiedSpec:({std,min,max})=>std===vals[1]&&min===vals[2]&&max===vals[3]};
  });
  const raw:RawDocument={station,source,version,complete:true,
    form:{id:formId,original:originals[station],revision:formRevision,name:null,publication:'2',deleted:'0',registeredAt:null,updatedAt:null,projection:null},
    sheets:[{id:20,reportId:10,number:1}],cells,
  };
  const inventory:RequiredPointInventory={station,formId,formRevision,coverage:'verified',evidence:'independent synthetic Check Sheet',
    points:shapes.map(({point_id,kind})=>({point:point_id,kind,applicability:'required'}))};
  const mapping:Mapping={formId,formRevision,evidence:'synthetic per-point evidence',model:ref(0),serial:ref(1),points};
  const lineage=buildLineage(station,10,[version],true,source);
  const choice=points.find(point=>point.kind==='choice')!;
  assert.equal(choice.kind,'choice');
  const measurement=points.find(point=>point.kind==='measurement')!;
  assert.equal(measurement.kind,'measurement');
  const replaceCell=(id:number,value:string|null):RawDocument=>({...raw,cells:raw.cells.map(cell=>cell.id===id?{...cell,value}:cell)});
  const run=(selected:Mapping|null, document=raw, coverage:RequiredPointInventory|null=inventory)=>{
    const before=JSON.stringify(document);
    const result=processLineage(lineage,()=>selected,{source,raw:document,requiredPoints:()=>coverage});
    assert.ok('outcome' in result);
    assert.equal(result.raw,document);
    assert.equal(JSON.stringify(result.raw),before);
    return result;
  };
  return {raw,inventory,mapping,choice,measurement,replaceCell,run};
}

for(const station of stations){
  test(station+' partial OK is N/A and partial NG remains NG',()=>{
    const f=fixture(station);
    const onlyChoice={...f.mapping,points:[f.choice]};
    const pass=f.run(onlyChoice);
    assert.equal(pass.kind,'partial');
    assert.equal(pass.outcome,null);
    assert.equal(pass.points.filter(point=>point.status==='missing-mapping').length,f.inventory.points.length-1);
    const fail=f.run(onlyChoice,f.replaceCell(f.choice.cell.clusterId,'0'));
    assert.equal(fail.kind,'partial');
    assert.equal(fail.outcome,0);
    assert.equal(fail.points.find(point=>point.point===f.choice.point)?.value,0);
  });

  test(station+' complete verified inventory evaluates all required points under canonical and legacy encoding',()=>{
    for(const encoding of ['canonical','legacy'] as const){
      const f=fixture(station,encoding);
      const result=f.run(f.mapping);
      assert.equal(result.kind,'valid');
      assert.equal(result.outcome,1);
      assert.equal(result.inventoryStatus,'verified');
      assert.equal(result.points.length,{center:14,arm:35,boom:22}[station]);
      assert.ok(result.points.every(point=>point.status==='evaluated'&&point.value===1));
      const bad=f.run(f.mapping,f.replaceCell(f.choice.cell.clusterId,encoding==='canonical'?'0':'1'));
      assert.equal(bad.outcome,0);
    }
  });

  test(station+' separates unknown applicability, missing specification, missing mapping and supported N/A',()=>{
    const f=fixture(station);
    const unresolved={...f.inventory,points:f.inventory.points.map(point=>point.point===f.choice.point
      ? {...point,applicability:'unknown' as const}:point)};
    const applicability=f.run(f.mapping,f.raw,unresolved);
    assert.equal(applicability.outcome,null);
    assert.deepEqual(applicability.points.find(point=>point.point===f.choice.point),
      {point:f.choice.point,status:'unknown',value:null,reason:'applicability'});
    const nA={...unresolved,points:unresolved.points.map(point=>point.point===f.choice.point
      ? {...point,applicability:'not-applicable' as const,evidence:'verified fixture exclusion'}:point)};
    const applicable=f.run(f.mapping,f.raw,nA);
    assert.equal(applicable.outcome,1);
    assert.equal(applicable.points.find(point=>point.point===f.choice.point)?.status,'not-applicable');
    const missingSpec=f.run(f.mapping,f.replaceCell(f.measurement.std.clusterId,null));
    assert.equal(missingSpec.outcome,null);
    assert.deepEqual(missingSpec.points.find(point=>point.point===f.measurement.point),
      {point:f.measurement.point,status:'unknown',value:null,reason:'specification'});
    const invalidCode=f.run(f.mapping,f.replaceCell(f.choice.cell.clusterId,'UNKNOWN'));
    assert.equal(invalidCode.outcome,null);
    assert.deepEqual(invalidCode.points.find(point=>point.point===f.choice.point),
      {point:f.choice.point,status:'unknown',value:null,reason:'choice-code'});
    const absent=f.run(null);
    assert.equal(absent.kind,'unknown');
    assert.ok(absent.points.every(point=>point.status==='missing-mapping'));
  });

  test(station+' gates whole-document OK on exact independently verified Form coverage',()=>{
    const f=fixture(station);
    for(const coverage of [null,{...f.inventory,formRevision:f.inventory.formRevision+1}]){
      const unsupported=f.run(f.mapping,f.raw,coverage);
      assert.equal(unsupported.outcome,null);
      assert.equal(unsupported.inventoryStatus,'unsupported');
    }
    const unverified={...f.inventory,coverage:'unverified' as const};
    assert.equal(f.run(f.mapping,f.raw,unverified).outcome,null);
    assert.equal(f.run(f.mapping,f.replaceCell(f.choice.cell.clusterId,'0'),unverified).outcome,0);
  });
}

test('all points excluded or an exclusion without evidence cannot produce OK',()=>{
  const f=fixture('center');
  const points=f.inventory.points.map(point=>({...point,applicability:'not-applicable' as const,evidence:'reviewed fixture'}));
  const excluded=f.run(f.mapping,f.raw,{...f.inventory,points});
  assert.equal(excluded.outcome,null);
  assert.ok(excluded.points.every(point=>point.status==='not-applicable'));
  const noEvidence={...f.inventory,points:f.inventory.points.map(point=>point.point===f.choice.point
    ? {...point,applicability:'not-applicable' as const,evidence:'  '}:point)};
  const unresolved=f.run(f.mapping,f.raw,noEvidence);
  assert.equal(unresolved.outcome,null);
  assert.equal(unresolved.points.find(point=>point.point===f.choice.point)?.status,'unknown');
});

test('built-in inventory requires exact station, Form ID and revision',()=>{
  const candidates=[
    ['center',897,5,'unverified',14],
    ['arm',1651,17,'unverified',35],
    ['boom',1729,22,'verified',22],
  ] as const;
  for(const [station,id,revision,coverage,count] of candidates){
    const f=fixture(station);
    const raw={...f.raw,form:{...f.raw.form!,id,revision}};
    const actual=findRequiredPointInventory(raw);
    assert.equal(actual?.coverage,coverage);
    assert.equal(actual?.points.length,count);
    assert.equal(findRequiredPointInventory({...raw,form:{...raw.form,revision:revision+1}}),null);
  }
});
