import { isDeepStrictEqual } from 'node:util';
import { normalizeBoomInspection, type BoomEligibility, type SourceBoomDocument } from './boom-inspection.js';

export type StoredRevision = { id:string; revision:number; updatedAt:string|null } &
  (BoomEligibility | { state:'conflict' });
export type BoomSyncState = { lineages: ReadonlyMap<string,StoredRevision>; stale:boolean };
export type BoomSourceCoverage = {
  endOfSource: true;
  formIds: readonly number[];
  reportVersions: number;
};
export type BoomRead = { state:'unavailable' } | {
  state:'read';
  documents: readonly SourceBoomDocument[];
  mappings: ReadonlyMap<number,string>;
  coverage?: BoomSourceCoverage;
  // An independent check certifies missing report versions by ID.
  // Catalog mismatch, missing payload, and a failed page cannot supply this list.
  verifiedMissing?: ReadonlySet<string>;
};

const sourceId = /^[1-9]\d{0,9}$/;

export function planBoomSync(previous: BoomSyncState, source: BoomRead): BoomSyncState {
  if (source.state === 'unavailable') return { ...previous, stale:true };
  const documents = new Map<string, SourceBoomDocument>();
  const groups = new Map<string, SourceBoomDocument[]>();
  const conflicts = new Set<string>();
  const invalidIds = new Set<string>();
  let stale = false;
  for (const document of source.documents) {
    if (!sourceId.test(document.id) || !sourceId.test(document.original)) {
      stale = true;
      invalidIds.add(document.id);
      if (sourceId.test(document.original)) conflicts.add(document.original);
      continue;
    }
    if (!Number.isSafeInteger(document.revision) || document.revision < 1) conflicts.add(document.original);

    const duplicate = documents.get(document.id);
    if (duplicate) {
      if (!isDeepStrictEqual(duplicate, document)) {
        conflicts.add(duplicate.original);
        conflicts.add(document.original);
      }
    } else {
      documents.set(document.id, document);
    }
    const group = groups.get(document.original) ?? [];
    if (!group.some(row => row.id === document.id)) group.push(document);
    groups.set(document.original, group);
  }

  const lineages = new Map(previous.lineages);
  for (const [original, group] of groups) {
    group.sort((a,b) => b.revision-a.revision);
    const latest = group[0]!;
    const prior = previous.lineages.get(original);
    const identity = { id:latest.id, revision:latest.revision, updatedAt:latest.updatedAt };
    const anchored = group.some(row => row.id === original && row.revision === 1);
    const priorDocument = prior && documents.get(prior.id);
    if (!anchored || conflicts.has(original) || new Set(group.map(row => row.revision)).size !== group.length ||
        group.some(row => invalidIds.has(row.id)) ||
        (prior && (invalidIds.has(prior.id) ||
          (priorDocument && (priorDocument.original !== original || priorDocument.revision !== prior.revision)) ||
          group.some(row => row.revision === prior.revision && row.id !== prior.id)))) {
      const known = prior && prior.revision >= latest.revision ? prior : identity;
      lineages.set(original, { id:known.id, revision:known.revision, updatedAt:known.updatedAt, state:'conflict' });
      continue;
    }

    // A missing version cannot invalidate a proven successor or promote its
    // predecessor. Preserve the latest tombstone across repeated snapshots.
    if (prior && !priorDocument && latest.revision < prior.revision) {
      if (prior.state === 'deleted') continue;
      if (source.verifiedMissing?.has(prior.id)) {
        lineages.set(original, { id:prior.id, revision:prior.revision, updatedAt:prior.updatedAt, state:'deleted' });
      } else {
        stale = true;
      }
      continue;
    }

    lineages.set(original, { ...identity, ...normalizeBoomInspection(latest, source.mappings) });
  }

  for (const [original, prior] of previous.lineages) {
    if (groups.has(original) || prior.state === 'deleted') continue;
    if (documents.has(prior.id) || invalidIds.has(prior.id) || conflicts.has(original)) {
      lineages.set(original, { id:prior.id, revision:prior.revision, updatedAt:prior.updatedAt, state:'conflict' });
    } else if (source.verifiedMissing?.has(prior.id)) {
      lineages.set(original, { id:prior.id, revision:prior.revision, updatedAt:prior.updatedAt, state:'deleted' });
    } else {
      stale = true;
    }
  }
  // An incomplete scan cannot update part of the last verified snapshot.
  return { lineages:stale ? previous.lineages : lineages, stale };
}
