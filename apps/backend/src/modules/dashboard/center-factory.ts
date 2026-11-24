import { createHash } from 'node:crypto';
import { planCenterReconciliation, type CenterReport, type CenterSnapshot } from './center-reconciliation.js';
import { registry } from './point-registry.js';

export type CenterScope = { source:string; forms:readonly number[] };
export type CenterStdInterpretation = { derived:string; nominal:string; discrepancy:boolean; evidence:string };
type ThicknessEvidence = { reference:string; nominal:string; min:string; max:string; acceptDiscrepancy:boolean };
export type CenterFactoryDocument = {
  id:number; original:number; revision:number; form:number; status:string; deleted:boolean;
  fields:Record<string,string|null>|null;
  engineering?:{ reference:string; thickness?:ThicknessEvidence };
};
export type CenterFactoryExport = CenterScope & {
  version:1; generation:number; capturedAt:string; terminal:true; reportVersions:number;
  mappingVersion:'center-1562-v1'; formCounts:Record<number,number>;
  reports:CenterFactoryDocument[]; verifiedMissing:number[]; emptySourceAttested?:true;
};
type MappedReport = {
  fields:Record<string,string|number> & {rep_top_id:number};
  engineeringReference:string;
  thickness:CenterStdInterpretation;
};
export type CenterCandidate = CenterScope & {
  generation:number; capturedAt:string; mappingVersion:CenterFactoryExport['mappingVersion'];
  lineages:CenterReport<MappedReport>[]; rows:MappedReport[];
};

const decimalPattern=String.raw`[+-]?(?:\d{1,30}(?:\.\d{1,16})?|\.\d{1,16})`;
const decimal=new RegExp(`^${decimalPattern}$`);
const rawSpec=new RegExp(`^\\s*(?:[Ø⌀]\\s*)?(${decimalPattern})\\s*(?:mm\\.?\\s*)?\\(\\s*(${decimalPattern})\\s*,\\s*(${decimalPattern})\\s*\\)\\s*$`,'iu');
const unit=10n**16n;
const projectedFields=new Set(['sys_regist_time',registry.center.model,registry.center.serial,
  ...registry.center.points.flatMap(point=>point.kind==='choice'?[point.actual]:[point.actual,point.std,point.min,point.max])]);

function exact(value:unknown):bigint|null {
  if(typeof value!=='string'||!decimal.test(value))return null;
  const [integer='',fraction='']=value.replace(/^[+-]/,'').split('.');
  return (BigInt(integer||'0')*unit+BigInt(fraction.padEnd(16,'0')))*(value.startsWith('-')?-1n:1n);
}

function format(value:bigint):string {
  const magnitude=value<0n?-value:value;
  const fraction=(magnitude%unit).toString().padStart(16,'0').replace(/0+$/,'');
  return (value<0n?'-':'')+(magnitude/unit).toString()+(fraction?'.'+fraction:'');
}

function matchesSpec(raw:string,nominal:bigint,min:bigint,max:bigint):boolean {
  const match=rawSpec.exec(raw);
  if(!match)return false;
  const [written,first,second]=match.slice(1).map(exact);
  if(written!==nominal||first==null||second==null)return false;
  const [lower,upper]=first<=second?[first,second]:[second,first];
  return nominal+lower===min&&nominal+upper===max;
}

const reference=(value:unknown):value is string=>typeof value==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} ./#_():+-]{0,119}$/u.test(value);
function signedOffset(value:bigint):string {
  return (value<0n?'':'+')+format(value);
}

export function normalizeCenterThickness(raw:string,min:string,max:string,evidence:ThicknessEvidence):CenterStdInterpretation|null {
  const nominal=exact(evidence.nominal),lower=exact(min),upper=exact(max);
  if(nominal===null||lower===null||upper===null||lower>upper||
    lower!==exact(evidence.min)||upper!==exact(evidence.max)||!reference(evidence.reference))return null;
  const discrepancy=!matchesSpec(raw,nominal,lower,upper);
  if(discrepancy&&evidence.acceptDiscrepancy!==true)return null;
  return {derived:`${format(nominal)} (${signedOffset(lower-nominal)},${signedOffset(upper-nominal)})`,
    nominal:format(nominal),discrepancy,evidence:evidence.reference};
}

function text(value:unknown,max=300):value is string {
  return typeof value==='string'&&value.length<=max&&!!value.trim()&&
    [...value].every(character=>character.charCodeAt(0)>=32&&character.charCodeAt(0)!==127);
}

function timestamp(value:unknown):value is string {
  if(typeof value!=='string'||value.startsWith('0000')||!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value))return false;
  const iso=value.replace(' ','T');
  const parsed=new Date(iso+'Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,19)===iso.slice(0,19);
}

function fitsInspectionNumeric(value:bigint|null):value is bigint {
  // CENTER uses numeric(19,10). Reject a lossy cast in jsonb_populate_recordset.
  const limit=10n**25n;
  return value!==null&&value>-limit&&value<limit&&value%1_000_000n===0n;
}

function mapDocument(document:CenterFactoryDocument):CenterReport<MappedReport> {
  const {id,original,revision,form,deleted,status,fields,engineering}=document;
  const identity={id,original,revision,form};
  if(deleted===true)return {...identity,outcome:{state:'deleted'}};
  const skip=(state:'ineligible'|'quarantined',reason:string):CenterReport<MappedReport>=>({...identity,outcome:{state,reason}});
  if(deleted!==false||(status!=='1'&&status!=='4'))return skip('quarantined','unverified-source-status');
  const model=fields?.[registry.center.model],serial=fields?.[registry.center.serial];
  if(!fields||!timestamp(fields.sys_regist_time)||!text(model)||!text(serial))
    return skip('ineligible','missing-required-identity');
  if(!engineering||!reference(engineering.reference))return skip('quarantined','unverified-engineering-mapping');
  const row:MappedReport['fields']={rep_top_id:id,sys_regist_time:fields.sys_regist_time,
    [registry.center.model]:model,[registry.center.serial]:serial};
  let thickness:CenterStdInterpretation|null=null;
  for(const point of registry.center.points){
    const actual=fields[point.actual];
    if(point.kind==='choice'){
      const outcome=exact(actual);
      if(outcome!==0n&&outcome!==unit)return skip('ineligible','invalid-required-choice');
      row[point.actual]=String(actual);
      continue;
    }
    const raw=fields[point.std],min=fields[point.min],max=fields[point.max];
    const lower=exact(min),upper=exact(max);
    if(!fitsInspectionNumeric(exact(actual))||!fitsInspectionNumeric(lower)||!fitsInspectionNumeric(upper)||lower>upper||!text(raw))
      return skip('ineligible','invalid-required-measurement');
    if(point.point_id==='c6_2_thickness'){
      thickness=engineering.thickness?normalizeCenterThickness(raw,String(min),String(max),engineering.thickness):null;
      if(!thickness)return skip('quarantined','unverified-thickness-spec');
    }else{
      const nominal=exact(rawSpec.exec(raw)?.[1]);
      if(nominal===null||!matchesSpec(raw,nominal,lower,upper))return skip('quarantined','unverified-measurement-spec');
    }
    row[point.actual]=String(actual);row[point.std]=raw;row[point.min]=String(min);row[point.max]=String(max);
  }
  if(!thickness)return skip('quarantined','missing-thickness-mapping');
  return {...identity,outcome:{state:'eligible',payload:{fields:row,thickness,engineeringReference:engineering.reference}}};
}

export function prepareCenterCandidate(scope:CenterScope,previous:CenterCandidate|null,capture:CenterFactoryExport):CenterCandidate {
  if(capture.version!==1||capture.mappingVersion!=='center-1562-v1'||capture.terminal!==true||
    !Number.isSafeInteger(capture.generation)||capture.generation<1||
    !Number.isFinite(Date.parse(capture.capturedAt))||new Date(capture.capturedAt).toISOString()!==capture.capturedAt||
    !Array.isArray(capture.forms)||!Array.isArray(capture.reports)||capture.reports.length>25_000||
    (!capture.reports.length&&capture.emptySourceAttested!==true)||
    !Array.isArray(capture.verifiedMissing)||capture.verifiedMissing.length>25_000||
    capture.verifiedMissing.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(capture.verifiedMissing).size!==capture.verifiedMissing.length)
    throw new Error('CENTER capture format or coverage rejected');
  const counts=new Map(scope.forms.map(form=>[form,new Set<number>()]));
  for(const report of capture.reports){
    const observed=counts.get(report?.form);
    if(!observed||!Number.isSafeInteger(report.id)||report.id<1||report.id>2_147_483_647)
      throw new Error('CENTER capture coverage includes an unknown Form or invalid report key');
    if(report.fields&&Object.keys(report.fields).some(key=>!projectedFields.has(key)))
      throw new Error('CENTER capture contains fields outside the approved projection');
    observed.add(report.id);
  }
  if(!capture.formCounts||Object.keys(capture.formCounts).length!==counts.size||
    [...counts].some(([form,ids])=>capture.formCounts[form]!==ids.size))
    throw new Error('CENTER capture per-Form coverage mismatch');
  const old:CenterSnapshot<MappedReport>|null=previous&&{
    source:previous.source,forms:previous.forms,lineages:new Map(previous.lineages.map(report=>[report.original,report])),
  };
  const planned=planCenterReconciliation(scope,old,{
    state:'complete',source:capture.source,forms:capture.forms,reportVersions:capture.reportVersions,
    reports:capture.reports.map(mapDocument),verifiedMissing:new Set(capture.verifiedMissing),
  });
  if(planned.state!=='ready')throw new Error('CENTER capture rejected by reconciliation');
  const lineages=[...planned.snapshot.lineages.values()];
  const rows=lineages.flatMap(report=>report.outcome.state==='eligible'?[report.outcome.payload]:[]);
  return {source:scope.source,forms:planned.snapshot.forms,generation:capture.generation,capturedAt:capture.capturedAt,
    mappingVersion:capture.mappingVersion,lineages,rows};
}

export function centerDigest(value:unknown):string {
  const canonical=JSON.stringify(value,(_key,member:unknown)=>{
    if(!member||typeof member!=='object'||Array.isArray(member))return member;
    return Object.fromEntries(Object.entries(member).sort(([a],[b])=>a<b?-1:a>b?1:0));
  });
  return createHash('sha256').update(canonical).digest('hex');
}
