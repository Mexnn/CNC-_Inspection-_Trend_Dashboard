import type { Point } from './point-registry.js';

type Measurement=Extract<Point,{kind:'measurement'}>;
const quote=(column:string)=>'"'+column+'"';
// PostgreSQL compares NaN and infinities as numbers, so exclude them explicitly.
export const nonFinite=(column:string)=>"("+quote(column)+"::text IN ('NaN','Infinity','-Infinity'))";

export function invalidMeasurementBounds(point:Measurement){
 const min=quote(point.min),max=quote(point.max),std=quote(point.std);
 return "("+min+" IS NULL OR "+max+" IS NULL OR COALESCE("+std+",'') !~ '[0-9]' OR "+
  nonFinite(point.min)+" OR "+nonFinite(point.max)+" OR "+min+">"+max+")";
}

export function measurementOutcomeSql(point:Measurement){
 const actual=quote(point.actual),min=quote(point.min),max=quote(point.max);
 return 'CASE WHEN '+invalidMeasurementBounds(point)+' OR '+nonFinite(point.actual)+
  ' THEN NULL WHEN '+actual+'<'+min+' THEN -1 WHEN '+actual+'>'+max+' THEN 1 WHEN '+actual+' IS NOT NULL THEN 0 END';
}

// Sec378 permits numeric-only evaluation. Use a unit only when the report's STD states it.
export function measurementUnitSql(point:Measurement){
 return "CASE WHEN "+quote(point.std)+" ~* '(^|[^[:alpha:]])mm([^[:alpha:]]|$)' THEN 'mm' END";
}
