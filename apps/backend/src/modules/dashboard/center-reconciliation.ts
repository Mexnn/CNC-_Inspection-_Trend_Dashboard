import { isDeepStrictEqual } from 'node:util';

type Scope = { source:string; forms:readonly number[] };
type Outcome<T> =
  | { state:'eligible'; payload:T }
  | { state:'ineligible'|'quarantined'; reason:string }
  | { state:'deleted' };
export type CenterReport<T> = {
  id:number; original:number; revision:number; form:number; outcome:Outcome<T>;
};
export type CenterSnapshot<T> = Scope & { lineages:ReadonlyMap<number,CenterReport<T>> };
export type CenterCapture<T> = { state:'unavailable' } | (Scope & {
  state:'complete';
  reportVersions:number;
  reports:readonly CenterReport<T>[];
  // Separately verified missing report version IDs, scoped to this read.
  verifiedMissing:ReadonlySet<number>;
});
type Result<T> =
  | { state:'ready'; snapshot:CenterSnapshot<T> }
  | { state:'stale'|'blocked'; snapshot:CenterSnapshot<T>|null };

const positive = (value:number)=>Number.isSafeInteger(value)&&value>0;
function covers(actual:readonly number[], expected:ReadonlySet<number>):boolean {
  return actual.length===expected.size && new Set(actual).size===expected.size &&
    actual.every(id=>expected.has(id));
}

/**
 * Plans one CENTER snapshot in memory. The caller supplies the complete scoped
 * master read and engineering-verified per-document outcomes. It owns source
 * authentication, coverage proof, durable checkpoint and publication.
 */
export function planCenterReconciliation<T>(
  expected:Scope, previous:CenterSnapshot<T>|null, capture:CenterCapture<T>,
):Result<T> {
  const forms=new Set(expected.forms);
  if(!expected.source || !forms.size || !expected.forms.every(positive) || forms.size!==expected.forms.length ||
     (previous && (previous.source!==expected.source || !covers(previous.forms,forms))) ||
     (capture.state==='complete' && capture.source!==expected.source)) {
    return {state:'blocked',snapshot:previous};
  }
  const stale={state:'stale' as const,snapshot:previous};
  if(capture.state==='unavailable' || !covers(capture.forms,forms))return stale;

  const byId=new Map<number,CenterReport<T>>();
  const groups=new Map<number,CenterReport<T>[]>();
  const conflicts=new Set<number>();
  for(const report of capture.reports){
    if(!positive(report.id)||!positive(report.original)||!positive(report.revision)||!forms.has(report.form))return stale;
    if(capture.verifiedMissing.has(report.id))return stale;
    const existing=byId.get(report.id);
    if(existing){
      if(existing.original!==report.original||existing.revision!==report.revision||existing.form!==report.form)return stale;
      if(!isDeepStrictEqual(existing.outcome,report.outcome))conflicts.add(report.original);
      continue;
    }
    byId.set(report.id,report);
    const versions=groups.get(report.original)??[];
    versions.push(report);
    groups.set(report.original,versions);
  }
  if(byId.size!==capture.reportVersions)return stale;

  const prior=previous?.lineages??new Map<number,CenterReport<T>>();
  const allLineages=[...new Set([...prior.keys(),...groups.keys()])].sort((a,b)=>a-b);
  const lineages=new Map<number,CenterReport<T>>();
  for(const original of allLineages){
    const known=prior.get(original);
    const versions=(groups.get(original)??[]).sort((a,b)=>b.revision-a.revision || a.id-b.id);
    const latest=versions[0];
    if(known && (!latest||latest.revision<known.revision)){
      if(known.outcome.state==='deleted')lineages.set(original,known);
      else if(capture.verifiedMissing.has(known.id))lineages.set(original,{...known,outcome:{state:'deleted'}});
      else return stale;
      continue;
    }
    if(!latest)continue;

    const knownVersion=known&&byId.get(known.id);
    const anchored=versions.some(report=>report.id===original&&report.revision===1);
    const tied=new Set(versions.map(report=>report.revision)).size!==versions.length;
    const identityChanged=known && (
      (knownVersion && (knownVersion.original!==original||knownVersion.revision!==known.revision||knownVersion.form!==known.form)) ||
      versions.some(report=>report.revision===known.revision&&report.id!==known.id)
    );
    if(!anchored||tied||identityChanged||conflicts.has(original)){
      const retained=known&&known.revision>=latest.revision ? known : latest;
      lineages.set(original,{...retained,outcome:{state:'quarantined',reason:'ambiguous-lineage'}});
    } else {
      lineages.set(original,latest);
    }
  }
  return {state:'ready',snapshot:{source:expected.source,forms:[...expected.forms].sort((a,b)=>a-b),lineages}};
}
