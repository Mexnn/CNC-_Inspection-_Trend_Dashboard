import { registry } from './point-registry.js';

const identityColumns = [
  ['lineage_id','bigint'], ['rep_top_id','bigint'], ['revision','integer'],
  ['source_form_id','integer'], ['source_mapping','text'], ['model','text'], ['serial','text'],
  ['inspection_date','date'], ['sys_regist_time','timestamp without time zone'],
  ['sys_update_time','timestamp without time zone'],
] as const;

const table = registry.boom.table;
const columnTypes = new Map<string,string>(identityColumns);
for (const point of registry.boom.points) {
  if (point.kind === 'choice') columnTypes.set(point.actual,'smallint');
  else {
    columnTypes.set(point.actual,'numeric(19,10)');
    columnTypes.set(point.std,'text');
    columnTypes.set(point.min,'numeric(19,10)');
    columnTypes.set(point.max,'numeric(19,10)');
  }
}
const quote = (name: string) => '"' + name + '"';
export const boomMirrorColumns: ReadonlyArray<readonly [string,string]> =
  Object.freeze([...columnTypes].map(entry=>Object.freeze(entry)));

export function boomMirrorMatchesSchema(columns: ReadonlyMap<string,string>): boolean {
  return [...columnTypes].every(([name,type]) => columns.get(name) === type);
}

/**
 * Destination only. Input describes the independently verified mirror, or null
 * for a new relation. This module emits reviewable SQL without executing it.
 */
export function previewBoomMirror(existing: ReadonlyMap<string,string> | null) {
  if (existing === null) {
    const columns = [...columnTypes].map(([name,type]) => quote(name)+' '+type+' NOT NULL');
    const checks = registry.boom.points.map(point => point.kind === 'choice'
      ? 'CHECK ('+quote(point.actual)+' IN (0,1))'
      : 'CHECK ('+quote(point.min)+' <= '+quote(point.max)+')');
    return { conflicts:[], statements:[
      'CREATE TABLE '+table+' ('+[...columns,'PRIMARY KEY (lineage_id)','UNIQUE (rep_top_id)',...checks].join(', ')+')',
      'CREATE INDEX boom_inspection_mirror_model_time_idx ON '+table+' (model, sys_regist_time DESC, rep_top_id DESC)',
      'CREATE INDEX boom_inspection_mirror_time_idx ON '+table+' (sys_regist_time DESC, rep_top_id DESC)',
    ] };
  }

  const identity = new Set<string>(identityColumns.map(([name])=>name));
  const conflicts: string[] = [];
  const statements: string[] = [];
  for (const [name,type] of columnTypes) {
    const storedType = existing.get(name);
    if (storedType === type) continue;
    if (storedType !== undefined || identity.has(name)) conflicts.push(name);
    else statements.push('ALTER TABLE '+table+' ADD COLUMN IF NOT EXISTS '+quote(name)+' '+type);
  }
  return { conflicts, statements:conflicts.length ? [] : statements };
}
