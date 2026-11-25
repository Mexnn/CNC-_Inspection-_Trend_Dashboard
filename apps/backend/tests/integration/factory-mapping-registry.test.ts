import assert from 'node:assert/strict';
import test from 'node:test';
import { originals, type RawDocument, type SourceEvidence } from '../../src/modules/factory/contracts.js';
import { buildLineage, processLineage } from '../../src/modules/factory/processing.js';
import { createDefinitionObservation, proposeDefinitionChange } from '../../src/modules/factory/mapping-definition.js';
import { createMappingRegistry, versionedMappingContext, type MappingRelease, type CoverageRelease } from '../../src/modules/factory/mapping-registry.js';
import { sec305CoverageVersion, sec305MappingVersion, sec305Registry } from '../../src/modules/factory/mapping-release-sec305.js';
import { boomClusterIds, boomFormFingerprint } from '../../src/modules/dashboard/boom-mapping.js';

const source:SourceEvidence={source:'fixture',snapshot:'fixture-1',kind:'verified-export'};
const ref=(clusterId:number,type='KeyboardText')=>({sheetNumber:1,clusterId,type});
const choice=ref(10,'MultipleChoiceNumber');
const actual=ref(11,'InputNumeric'), std=ref(12), min=ref(13,'InputNumeric'), max=ref(14,'InputNumeric');

function fixture(station:keyof typeof originals) {
  const scope={station,originalFormId:originals[station],formId:90000,formRevision:3};
  const form={id:scope.formId,original:scope.originalFormId,revision:scope.formRevision,
    name:null,publication:'2',deleted:'0',registeredAt:null,updatedAt:null,projection:null};
  const version={id:900,original:900,revision:1,formId:form.id,status:'4',deleted:'0',registeredAt:null,updatedAt:null};
  const refs=[ref(1),ref(2),choice,actual,std,min,max];
  const fields=refs.map((ref,index)=>({...ref,address:'A'+index,parameters:'fixture-parameters'}));
  const observe=(input=fields)=>createDefinitionObservation({form,station,source,fields:input,sheetNumbers:[1],workbookSha256:'a'.repeat(64)});
  const observation=observe();
  const binding={...scope,fingerprint:observation.fingerprints.full,evidence:['independent synthetic mapping'],
    identity:{model:ref(1),serial:ref(2)},status:'VERIFIED' as const,points:[
      {point:'choice',kind:'choice' as const,actual:choice,status:'VERIFIED' as const,
        models:['fixture-model'],evidence:['fixture option labels'],encoding:{version:'synthetic-legacy',codes:{'0':1 as const,'1':0 as const}}},
      {point:'measure',kind:'measurement' as const,actual,std,min,max,status:'VERIFIED' as const,
        models:['fixture-model'],unit:'mm',evidence:['fixture measurement'],specifications:[
          {model:'fixture-model',std:'10 +/-1',min:'9.0',max:'11.0',status:'VERIFIED' as const,evidence:'fixture engineering approval'}]},
    ]};
  const canonicalPoints=[
    {station,id:'choice',meaning:'fixture choice',evidence:'fixture Check Sheet'},
    {station,id:'measure',meaning:'fixture measurement',evidence:'fixture Check Sheet'},
  ];
  const release:MappingRelease={schemaVersion:1,version:'v1',canonicalPoints,forms:[binding]};
  const coverage:CoverageRelease={version:'c1',forms:[{...scope,fingerprint:observation.fingerprints.full,model:'fixture-model',
    coverage:'verified',evidence:'independent fixture inventory',points:[
      {point:'choice',kind:'choice',applicability:'required'},{point:'measure',kind:'measurement',applicability:'required'},
    ]}]};
  const raw=(values:Record<number,string|null>={}):RawDocument=>({station,source,form,version,complete:true,
    sheets:[{id:50,reportId:version.id,number:1}],cells:refs.map(({clusterId:id,type},index)=>({
      id,type,sheetId:50,value:Object.hasOwn(values,id)?values[id]:['fixture-model','fixture-serial','0','10','10 +/-1','9.0','11.0'][index],
    }))});
  const run=(document=raw(),options:{observation?:typeof observation;mappingVersion?:string;coverageVersion?:string;
    registry?:ReturnType<typeof createMappingRegistry>}={})=>{
    const registry=options.registry??createMappingRegistry([release],[coverage]);
    const context=versionedMappingContext(registry,{mappingVersion:options.mappingVersion??'v1',
      coverageVersion:options.coverageVersion??'c1',definition:options.observation??observation});
    const snapshot=JSON.stringify(document);
    const result=processLineage(buildLineage(station,version.id,[document.version],true,source),context,{source,raw:document});
    assert.ok('outcome' in result);
    assert.equal(result.raw,document);
    assert.equal(JSON.stringify(document),snapshot);
    return result;
  };
  return {scope,release,coverage,fields,observe,raw,run};
}

for(const station of ['center','arm','boom'] as const){
  test(station+' exact release, independent required coverage and exact source values',()=>{
    const f=fixture(station);
    const pass=f.run();
    assert.equal(pass.outcome,1);
    assert.equal(pass.mappingDecision?.appliedVersion,'v1');
    assert.equal(pass.mappingDecision?.coverageVersion,'c1');
    assert.match(pass.mappingDecision?.mappingReleaseSha256??'',/^[0-9a-f]{64}$/);
    assert.match(pass.mappingDecision?.coverageReleaseSha256??'',/^[0-9a-f]{64}$/);
    assert.deepEqual(pass.points.find(point=>point.point==='choice')?.provenance,{
      actual:choice,evidence:['fixture option labels'],kind:'choice',encodingVersion:'synthetic-legacy',
    });
    assert.equal(f.run(f.raw({10:'unknown'})).outcome,null);
    assert.equal(f.run(f.raw({11:'11.0'})).outcome,1);
    assert.equal(f.run(f.raw({11:'11.0000000001'})).outcome,0);
    assert.equal(f.run(f.raw({12:'conflicting raw STD'})).outcome,null);
    assert.equal(f.run(f.raw({14:null})).outcome,null);
    assert.equal(f.run(f.raw({10:'1',14:null})).outcome,0);
    const missingCoverage=f.run(f.raw({10:'1',14:null}),{coverageVersion:'unavailable'});
    assert.equal(missingCoverage.outcome,0);
    assert.equal(missingCoverage.inventoryStatus,'unsupported');
    assert.equal(f.run(f.raw({1:'other-model',10:'1'})).outcome,null);
  });

  test(station+' unknown or changed definition fails closed and keeps provenance',()=>{
    const f=fixture(station);
    const raw=f.raw({10:'1'});
    const changed=f.observe(f.fields.map(field=>field.clusterId===14?{...field,parameters:'changed'}:field));
    assert.equal(f.run(raw,{observation:changed}).mappingDecision?.status,'fingerprint-mismatch');
    assert.equal(f.run(raw,{observation:changed}).outcome,null);
    assert.equal(f.run({...raw,form:{...raw.form!,revision:2}}).mappingDecision?.status,'unknown-form');
    assert.equal(f.run({...raw,version:{...raw.version,formId:90001},form:{...raw.form!,id:90001}}).mappingDecision?.status,'unknown-form');
  });
}

test('append keeps old releases replayable and never selects the latest implicitly',()=>{
  const f=fixture('center');
  const registry=createMappingRegistry([f.release],[f.coverage]);
  const binding=f.release.forms[0];
  const v2:MappingRelease={...f.release,version:'v2',forms:[{...binding,points:[]}]};
  const next=registry.appendMapping(v2);
  assert.throws(()=>next.appendMapping(v2),/DUPLICATE/);
  assert.equal(f.run(f.raw(),{registry,mappingVersion:'v2'}).mappingDecision?.status,'unknown-version');
  assert.equal(f.run(f.raw(),{registry:next}).outcome,1);
  assert.equal(f.run(f.raw(),{registry:next,mappingVersion:'v2'}).outcome,null);
  assert.equal(f.run(f.raw(),{registry:next,mappingVersion:'v2'}).idempotencyKey,f.run().idempotencyKey);
});

test('a conflicting engineering review or unresolved binding cannot certify a measurement',()=>{
  const f=fixture('center');
  const form=f.release.forms[0];
  const measure=form.points.find(point=>point.kind==='measurement');
  assert.ok(measure);
  const disputed={...measure,specifications:[...measure.specifications,
    {...measure.specifications[0],status:'CONFLICT' as const,evidence:'independent disagreement'}]};
  const registry=createMappingRegistry([{...f.release,forms:[{...form,points:[form.points[0],disputed]}]}],[f.coverage]);
  const result=f.run(f.raw(),{registry});
  assert.equal(result.outcome,null);
  assert.equal(result.points.find(point=>point.point==='measure')?.status,'unknown');
  assert.equal(f.run(f.raw({10:'1'}),{registry}).outcome,0);
});

test('release is an immutable snapshot and cannot reuse a canonical ID for changed meaning',()=>{
  const f=fixture('arm');
  const registry=createMappingRegistry([f.release],[f.coverage]);
  assert.notEqual(registry.mapping('v1'),f.release);
  assert.equal(Object.isFrozen(registry.mapping('v1')?.forms[0].points[0].actual),true);
  const points=f.release.canonicalPoints.map(point=>({...point,meaning:point.meaning+' changed'}));
  assert.throws(()=>registry.appendMapping({...f.release,version:'v2',canonicalPoints:points}),/CANONICAL_MEANING/);
});

test('archived BOOM choices have exact historical pins and no implicit mapping for unreviewed Forms',()=>{
  const mapping=sec305Registry.mapping(sec305MappingVersion);
  const coverage=sec305Registry.coverage(sec305CoverageVersion);
  assert.deepEqual(mapping?.forms.map(({formId,formRevision})=>[formId,formRevision]),
    [[1463,12],[1508,13],[1510,14],[1558,15],[1595,16],[1652,20],[1653,21],[1729,22]]);
  assert.equal(coverage?.forms.length,32);
  for(const form of mapping?.forms??[]){
    assert.equal(form.station,'boom');
    assert.match(form.fingerprint??'',/^sec265:[a-f0-9]{64}:[a-f0-9]{64}$/);
    assert.deepEqual(form.points.filter(point=>point.kind==='choice').map(point=>point.encoding?.codes),
      [{'1':1,'2':0},{'1':1,'2':0}]);
    assert.ok(form.points.filter(point=>point.kind==='measurement').every(point=>!point.specifications.length));
  }
  for(const [station,id,revision,status] of [
    ['center',1562,7,'unknown-form'],['arm',1733,21,'unknown-form'],['boom',1389,1,'unknown-form'],
    ['boom',1463,12,'fingerprint-mismatch'],['boom',1729,22,'fingerprint-mismatch'],
  ] as const){
    const f=fixture(station);
    const document=f.raw({10:'1'});
    const form={...document.form!,id,revision};
    const historical={...document,form,version:{...document.version,formId:id}};
    const definition=createDefinitionObservation({station,form,source,fields:f.fields,sheetNumbers:[1],workbookSha256:null});
    const context=versionedMappingContext(sec305Registry,{mappingVersion:sec305MappingVersion,
      coverageVersion:sec305CoverageVersion,definition});
    const result=processLineage(buildLineage(station,historical.version.id,[historical.version],true,source),
      context,{source,raw:historical});
    assert.ok('outcome' in result);
    assert.equal(result.mappingDecision?.status,status);
    assert.equal(result.outcome,null);
  }
});

test('change proposals require reviewed correspondence and never activate a release',()=>{
  const f=fixture('boom');
  const first=f.fields[0], old=f.observe();
  const moved={...first,clusterId:40,type:'InputNumeric',address:'D10'};
  const next=f.observe([moved,...f.fields.slice(2),{...first,clusterId:41}]);
  const options=[{before:first,after:moved,evidence:'reviewed cross-revision worksheet link',
    beforeMeaning:{label:'old label',unit:'mm',semanticId:'old point',specificationDigest:'a'.repeat(64),choiceOptions:[{code:'1',label:'OK'}]},
    afterMeaning:{label:'new label',unit:'cm',semanticId:'different point',specificationDigest:'b'.repeat(64),choiceOptions:[{code:'1',label:'NG'}]}}];
  const unmatched=proposeDefinitionChange(old,next);
  assert.ok(unmatched.changes.some(change=>change.kinds.includes('removed')));
  const proposal=proposeDefinitionChange(old,next,options);
  assert.equal(proposal.status,'PROPOSED');
  assert.ok(proposal.changes.some(change=>['renamed','type-changed','unit-changed','semantic-changed','moved',
    'specification-changed','choice-options-changed']
    .every(kind=>change.kinds.includes(kind as typeof change.kinds[number]))));
  assert.ok(proposal.changes.some(change=>change.kinds.includes('added')));
  assert.ok(proposal.changes.some(change=>change.kinds.includes('removed')));
  assert.equal(proposeDefinitionChange(null,next).reason,'new-form');
});

test('Sec265 fingerprint is byte-compatible with the reviewed algorithm and distinct from full-definition coverage',()=>{
  const f=fixture('boom');
  const raw=f.raw();
  const workbookSha256='b'.repeat(64);
  const fields=boomClusterIds.map(clusterId=>({...ref(clusterId),address:'T'+clusterId,parameters:'fixture'}));
  const observe=(input:typeof fields)=>createDefinitionObservation({station:'boom',form:raw.form!,source,
    fields:input,sheetNumbers:[1],workbookSha256});
  const expected=boomFormFingerprint(fields.map(field=>({cluster_id:field.clusterId,cluster_type:field.type,
    cell_addr:field.address,params:field.parameters})));
  const first=observe(fields);
  assert.equal(first.fingerprints.sec265,'sec265:'+expected+':'+workbookSha256);
  assert.deepEqual(observe([...fields].reverse()).fingerprints,first.fingerprints);
  assert.equal(observe(fields.slice(1)).fingerprints.sec265,null);
  const expanded=observe([...fields,{...fields[0],clusterId:999}]);
  assert.equal(expanded.fingerprints.sec265,first.fingerprints.sec265);
  assert.notEqual(expanded.fingerprints.full,first.fingerprints.full);
  assert.equal(proposeDefinitionChange(first,expanded).status,'PROPOSED');
});
