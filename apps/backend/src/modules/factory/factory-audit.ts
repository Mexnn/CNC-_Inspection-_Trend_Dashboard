import type { Section } from '../dashboard/point-registry.js';
import { originals } from './contracts.js';
import { extractRawDocument, readDefinitionObservation, readLineage } from './extraction.js';
import type { IntegrationSource } from './integration.js';
import { authoritativeVersion } from './processing.js';
import type { createFactoryReader, ReadApproval } from './reader.js';

type Reader=ReturnType<typeof createFactoryReader>;

/** Source contract shared with Integration. Incremental reads require separately
 * verified Factory semantics and remain unavailable on a Phase01 approval. */
export function createBoundedFactorySource(reader:Reader,approval:ReadApproval):IntegrationSource {
  return {async run(station,read){
    if(!approval.originals.includes(originals[station]))throw Error('FACTORY_AUDIT_STATION');
    const {data}=await reader.run(approval,session=>read({
      reader:session,
      change:async()=>{throw Error('FACTORY_INCREMENTAL_EVIDENCE_REQUIRED');},
    }));
    return data;
  }};
}

export type AuditRequest =
  | {station:Section; target:'forms'; after:number}
  | {station:Section; target:'indexes'; after:number}
  | {station:Section; target:'definition'; formId:number; projection:boolean}
  | {station:Section; target:'report'; formId:number; afterReportId:number};

export function runFactoryAudit(reader:Reader,approval:ReadApproval,request:AuditRequest){
  if(!approval.originals.includes(originals[request.station]))throw Error('FACTORY_AUDIT_STATION');
  return reader.run(approval,async session=>{
    if(request.target==='forms'){
      const page=await session.forms(request.station,request.after);
      return {next:page.next,done:page.done,forms:page.items.map(form=>({
        id:form.id,original:form.original,revision:form.revision,publication:form.publication,deleted:form.deleted,
        registeredAt:form.registeredAt,updatedAt:form.updatedAt,hasProjection:form.projection!==null,
      }))};
    }
    if(request.target==='indexes'){
      if(!session.sourceIndexes)throw Error('FACTORY_AUDIT_INDEXES');
      return session.sourceIndexes(request.station,request.after);
    }
    const listed=await session.forms(request.station,request.formId-1,1);
    const form=listed.items[0];
    if(form?.id!==request.formId)throw Error('FACTORY_AUDIT_FORM');
    if(request.target==='definition'){
      const definition=await readDefinitionObservation(session,request.station,form,null);
      const projection=request.projection&&form.projection?await session.projectionSchema(form.id):null;
      return {scope:definition.scope,fingerprints:definition.fingerprints,fields:definition.fields,projection};
    }
    const reports=await session.reports(form.id,request.afterReportId,1);
    const seed=reports.items[0];
    if(!seed)return {next:reports.next,done:reports.done,lineage:null};
    const lineage=await readLineage(session,request.station,seed);
    const winner=authoritativeVersion(lineage);
    const winnerForm=winner?.formId===form.id?form:winner
      ? (await session.forms(request.station,winner.formId-1,1)).items[0]:null;
    const raw=winner&&winnerForm?.id===winner.formId
      ? await extractRawDocument(session,request.station,winnerForm,winner):null;
    return {next:reports.next,done:reports.done,lineage,winner,childSheetCount:raw?.sheets.length??null,
      childCellCount:raw?.cells.length??null};
  });
}
