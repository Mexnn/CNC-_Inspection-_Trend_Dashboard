import { boomHistory, registeredBoomForms } from '../dashboard/boom-mapping.js';
import { registry, type Point, type Section } from '../dashboard/point-registry.js';
import type { RawDocument } from './contracts.js';

type Applicability = { applicability:'required'|'unknown' } |
  { applicability:'not-applicable'; evidence:string };
export type RequiredPoint = Readonly<{ point:string; kind:Point['kind'] } & Applicability>;
export type RequiredPointInventory = Readonly<{
  station:Section;
  formId:number;
  formRevision:number;
  coverage:'verified'|'unverified';
  evidence:string;
  points:readonly RequiredPoint[];
}>;

/** The audit caller supplies an independently reviewed inventory, separately from its Mapping resolver. */
export type ResolveRequiredPoints = (raw:RawDocument)=>RequiredPointInventory|null;

const referencePoints = (station:Section):readonly RequiredPoint[] => Object.freeze(
  registry[station].points.map(({point_id,kind})=>Object.freeze({point:point_id,kind,applicability:'required'})),
);
const center=referencePoints('center');
const arm=referencePoints('arm');
const boom=referencePoints('boom');

const inventories:readonly RequiredPointInventory[] = [
  // Sec272 verified selected definition shapes across these revisions. Candidate points need
  // Form-specific coverage review before the processor may conclude whole-document OK.
  ...([[897,5],[1562,7],[1649,11]] as const).map(([formId,formRevision]):RequiredPointInventory=>({
    station:'center',formId,formRevision,coverage:'unverified',points:center,
    evidence:'Sec272 selected fields and CENTER Check Sheet reference',
  })),
  ...([[1651,17],[1733,21]] as const).map(([formId,formRevision]):RequiredPointInventory=>({
    station:'arm',formId,formRevision,coverage:'unverified',points:arm,
    evidence:'Sec264/283 historical revisions and ARM Check Sheet reference',
  })),
  // Sec265 documents 20 required measurement axes and two required choices for the
  // fingerprinted BOOM definitions. Verifying a particular mapping/spec is a separate check.
  ...[...registeredBoomForms.keys()].map((formId):RequiredPointInventory=>({
    station:'boom',formId,formRevision:boomHistory.findIndex(id=>id===formId)+1,
    coverage:'verified',points:boom,evidence:'Sec265 fingerprinted BOOM Check Sheet requirements',
  })),
].map(inventory=>Object.freeze(inventory));

export const findRequiredPointInventory:ResolveRequiredPoints = ({station,form}) =>
  inventories.find(inventory=>inventory.station===station&&inventory.formId===form?.id&&
    inventory.formRevision===form.revision)??null;
