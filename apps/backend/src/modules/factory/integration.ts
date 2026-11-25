import type { Section } from '../dashboard/point-registry.js';
import { formOriginal, originals, type Form, type ReportVersion, type SourceEvidence } from './contracts.js';
import { extractRawDocument, readDefinitionObservation, readHistoricalBatch, readLineage } from './extraction.js';
import { scopeOf, type DefinitionObservation, type FormScope, type ReviewedCorrespondence } from './mapping-definition.js';
import { createMappingRegistry, versionedMappingContext } from './mapping-registry.js';
import { authoritativeVersion, processLineage, type Lineage, type ProcessingResult } from './processing.js';
import type { FactoryReadSession } from './reader.js';

export type HistoricalPosition = { formId:number; afterReportId:number; done:boolean; complete:boolean };
export type Progress = { version:1; historical:HistoricalPosition|null; afterEvent:number; caughtUp:boolean };
export const initialProgress:Progress = {version:1,historical:null,afterEvent:0,caughtUp:false};
export type Change =
  | { sequence:number; kind:'report'; formId:number; reportId:number; originalId:number }
  | { sequence:number; kind:'definition'; formId:number }
  | { sequence:number; kind:'superseded'; originalId:number; reportId:number; supersededBy:number }
  | { sequence:number; kind:'hard-delete'; originalId:number; reportId:number; evidence:string };
export interface SourceRound {
  reader:FactoryReadSession;
  change(after:number):Promise<Change|null>;
}
export interface IntegrationSource {
  run<T>(station:Section,read:(round:SourceRound)=>Promise<T>):Promise<T>;
}
export type Observation = { form:Form; definition:DefinitionObservation; reviewed:readonly ReviewedCorrespondence[] };
export type Document = { seed:ReportVersion; lineage:Lineage; result:ProcessingResult; observation:Observation|null };
export type IntegrationPage = {
  source:SourceEvidence; next:Progress; observations:Observation[]; documents:Document[];
  change:Change|null; lane:'historical'|'incremental';
};
export type Selection = { registry:ReturnType<typeof createMappingRegistry>; mappingVersion:string; coverageVersion:string };

const validId=(id:number)=>Number.isInteger(id)&&id>0&&id<=2_147_483_647;

function assertChange(event:Change,after:number){
  if(!Number.isSafeInteger(event.sequence)||event.sequence<=after)throw Error('SYNC_EVENT_ORDER');
  switch(event.kind){
    case 'definition':
      if(!validId(event.formId))throw Error('SYNC_EVENT_IDENTITY');
      break;
    case 'report':
      if(!validId(event.formId)||!validId(event.reportId)||!validId(event.originalId))throw Error('SYNC_EVENT_IDENTITY');
      break;
    case 'superseded':
      if(!validId(event.reportId)||!validId(event.originalId)||!Number.isSafeInteger(event.supersededBy)||
        event.supersededBy<=event.sequence)throw Error('SYNC_EVENT_IDENTITY');
      break;
    case 'hard-delete':
      if(!validId(event.reportId)||!validId(event.originalId)||typeof event.evidence!=='string'||!event.evidence.trim())
        throw Error('SYNC_DELETE_EVIDENCE');
      break;
    default:throw Error('SYNC_EVENT_IDENTITY');
  }
}

export function createIntegration(source:IntegrationSource,selection:Selection,evidence?:{
  workbook:(form:Form,source:SourceEvidence)=>Promise<string|null>;
  correspondence?:(scope:FormScope)=>readonly ReviewedCorrespondence[];
},pageSize=1) {
  if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>50)throw Error('SYNC_PAGE_SIZE');
  return {
    read:(station:Section,progress:Progress)=>source.run(station,async({reader,change}):Promise<IntegrationPage>=>{
      if(!originals[station]||!reader.source.source||!reader.source.snapshot)throw Error('SYNC_SOURCE_EVIDENCE');
      const previous=progress.historical;
      const lane=previous?.complete?'incremental':'historical';
      const forms=new Map<number,Form>();
      const findForm=async(id:number)=>{
        const cached=forms.get(id);
        if(cached||lane==='historical')return cached;
        if(!validId(id))throw Error('SYNC_EVENT_IDENTITY');
        const {items:[candidate]}=await reader.forms(station,id-1,1);
        if(candidate?.id!==id||formOriginal(candidate)!==originals[station])return undefined;
        forms.set(id,candidate);
        return candidate;
      };
      const observations=new Map<number,Observation>();
      const documents:Document[]=[];
      const observe=async(form:Form)=>{
        const previous=observations.get(form.id);
        if(previous)return previous;
        if(!scopeOf(station,form))return null;
        const definition=await readDefinitionObservation(reader,station,form,await evidence?.workbook(form,reader.source)??null);
        const observation={form,definition,reviewed:evidence?.correspondence?.(definition.scope)??[]};
        observations.set(form.id,observation);
        return observation;
      };
      const collect=async(seed:ReportVersion)=>{
        const lineage=await readLineage(reader,station,seed);
        const winner=authoritativeVersion(lineage);
        const version=winner??seed;
        const form=await findForm(version.formId);
        const observation=form?await observe(form):null;
        const raw=form?await extractRawDocument(reader,station,form,version):null;
        const context=versionedMappingContext(selection.registry,{
          ...selection,definition:observation?.definition??null,
        });
        const result=processLineage(lineage,context,{source:reader.source,raw});
        documents.push({seed,lineage,result,observation});
      };
      let event:Change|null=null;
      let next:Progress;
      if(lane==='historical'){
        let after=0;
        for(;;){
          const page=await reader.forms(station,after);
          for(const form of page.items)forms.set(form.id,form);
          if(page.done)break;
          after=page.next;
        }
        const ids=[...forms.keys()];
        const formId=previous&&!previous.done?previous.formId:ids.find(id=>id>(previous?.formId??0));
        if(formId===undefined){
          if(!previous)throw Error('SYNC_NO_HISTORICAL_FORMS');
          next={...progress,historical:{...previous,complete:true}};
        }else{
          const form=forms.get(formId);
          if(!form)throw Error('SYNC_HISTORICAL_FORM_MISSING');
          await observe(form);
          const cursor={version:1 as const,station,formId,snapshot:reader.source.snapshot,
            afterReportId:previous?.formId===formId?previous.afterReportId:0};
          const page=await readHistoricalBatch(reader,station,form,cursor,pageSize);
          for(const seed of page.versions)await collect(seed);
          next={...progress,historical:{formId,afterReportId:page.checkpoint.afterReportId,done:page.done,
            complete:page.done&&formId===ids.at(-1)}};
        }
      }else{
        event=await change(progress.afterEvent);
        if(event)assertChange(event,progress.afterEvent);
        if(event?.kind==='definition'){
          const form=await findForm(event.formId);
          if(!form||!(await observe(form)))throw Error('SYNC_DEFINITION_EVENT_SCOPE');
        }
        if(event?.kind==='report'){
          if(!(await findForm(event.formId)))throw Error('SYNC_REPORT_EVENT_SCOPE');
          // A later change can remove a queued seed. The feed adapter must reconcile
          // that case explicitly before the cursor can advance.
          const page=await reader.reports(event.formId,event.reportId-1,1);
          const seed=page.items[0];
          if(seed?.id!==event.reportId||(seed.original||seed.id)!==event.originalId)throw Error('SYNC_REPORT_EVENT_IDENTITY');
          await collect(seed);
        }
        next={...progress,afterEvent:event?.sequence??progress.afterEvent,caughtUp:event===null};
      }
      return {source:reader.source,next,observations:[...observations.values()],documents,change:event,lane};
    }),
  };
}
