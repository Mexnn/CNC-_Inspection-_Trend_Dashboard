import type { Point } from './point-registry.js';
import { nonFinite } from './measurement-bounds.js';

export function choiceValueSql(point: Point): string {
 const raw='"'+point.actual+'"';
 return 'CASE WHEN '+raw+' IS NULL OR '+nonFinite(point.actual)+
  ' THEN NULL WHEN '+raw+'=1 THEN 1 ELSE 0 END';
}

export function choiceIssueSql(point:Point):string {
 const raw='"'+point.actual+'"';
 return "CASE WHEN "+raw+" IS NULL THEN 'MISSING_CHOICE' WHEN "+nonFinite(point.actual)+" THEN 'INVALID_CHOICE' END";
}
