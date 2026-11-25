import type { Section } from '../dashboard/point-registry.js';
import { originals, formOriginal, originalId, type DefinitionSheet, type FieldLabelDecoder, type Form, type HistoricalCursor, type RawDocument, type ReportSheet, type RawCell, type ReportVersion } from './contracts.js';
import { authoritativeVersion, buildLineage, processLineage, type MappingContext, type ResolveMapping } from './processing.js';
import { createDefinitionObservation, type DefinitionField } from './mapping-definition.js';
import type { FactoryReadSession } from './reader.js';

/** Accumulate only one report at a time. A failed round yields no incomplete document. */
export async function extractRawDocument(session:FactoryReadSession, station:Section, form:Form,
  version:ReportVersion):Promise<RawDocument>{
  if(form.id!==version.formId||formOriginal(form)!==originals[station])throw Error('FACTORY_DOCUMENT_SCOPE');
  const sheets:ReportSheet[]=[], cells:RawCell[]=[];
  let sheetCursor=0, moreSheets=true;
  while(moreSheets){
    const page=await session.reportSheets(version.id,sheetCursor);
    for(const sheet of page.items){
      sheets.push(sheet);
      let cellCursor=-1, moreCells=true;
      while(moreCells){
        const cellPage=await session.cells(sheet.id,cellCursor);
        cells.push(...cellPage.items);
        moreCells=!cellPage.done;
        cellCursor=cellPage.next;
      }
    }
    moreSheets=!page.done;
    sheetCursor=page.next;
  }
  return {station,source:session.source,form,version,sheets,cells,complete:true};
}

/** Resolve all sibling metadata before reading a winner's payload, even across Form revisions. */
export async function readLineage(session:FactoryReadSession,station:Section,seed:ReportVersion){
  const original=originalId(seed), versions:ReportVersion[]=[];
  let after=0, done=false;
  while(!done){
    const page=await session.lineage(original,after);
    versions.push(...page.items);
    after=page.next;
    done=page.done;
  }
  return buildLineage(station,original,versions,versions.some(row=>row.id===seed.id),session.source);
}

export async function readAndProcessLineage(session:FactoryReadSession,station:Section,seed:ReportVersion,
  forms:ReadonlyMap<number,Form>,resolve:ResolveMapping|MappingContext){
  const lineage=await readLineage(session,station,seed);
  const winner=authoritativeVersion(lineage);
  const form=winner?forms.get(winner.formId):undefined;
  const raw=winner&&form&&formOriginal(form)===originals[station]
    ? await extractRawDocument(session,station,form,winner)
    : null;
  return {lineage,result:processLineage(lineage,resolve,{source:session.source,raw})};
}

/** Read a single exact Form within the caller's existing approved read budget. Incomplete pages throw. */
export async function readDefinitionObservation(session:FactoryReadSession,station:Section,form:Form,
  workbookSha256:string|null){
  if(formOriginal(form)!==originals[station])throw Error('FACTORY_DEFINITION_SCOPE');
  const sheetNumbers:number[]=[], fields:DefinitionField[]=[];
  let sheetAfter=0, sheetsDone=false;
  while(!sheetsDone){
    const page=await session.definitionSheets(form.id,sheetAfter);
    for(const sheet of page.items){
      sheetNumbers.push(sheet.number);
      let fieldAfter=-1, fieldsDone=false;
      while(!fieldsDone){
        const fieldPage=await session.definitionFields(sheet.id,fieldAfter);
        for(const field of fieldPage.items)fields.push({sheetNumber:sheet.number,clusterId:field.id,type:field.type,
          address:field.address,parameters:field.parameters});
        fieldAfter=fieldPage.next;
        fieldsDone=fieldPage.done;
      }
    }
    sheetAfter=page.next;
    sheetsDone=page.done;
  }
  return createDefinitionObservation({station,form,source:session.source,workbookSha256,sheetNumbers,fields});
}

/** A continuation cursor names the Form and the snapshot that produced it. */
export async function readHistoricalBatch(session:FactoryReadSession,station:Section,form:Form,
  cursor?:HistoricalCursor,size=50){
  if(formOriginal(form)!==originals[station]||
    (cursor&&(cursor.version!==1||cursor.formId!==form.id||cursor.station!==station||cursor.snapshot!==session.source.snapshot)))
    throw Error('FACTORY_HISTORICAL_CURSOR');
  const page=await session.reports(form.id,cursor?.afterReportId??0,size);
  const checkpoint:HistoricalCursor={version:1,station,formId:form.id,afterReportId:page.next,snapshot:session.source.snapshot};
  return {versions:page.items,checkpoint,done:page.done};
}


export async function readFieldDefinitions(session:FactoryReadSession,form:Form,sheet:DefinitionSheet,
  decode:FieldLabelDecoder,after=-1,size=100){
  if(sheet.formId!==form.id)throw Error('FACTORY_DEFINITION_SCOPE');
  const page=await session.definitionFields(sheet.id,after,size);
  return {...page,items:page.items.map(field=>({field,labels:decode(form,sheet,field)}))};
}
