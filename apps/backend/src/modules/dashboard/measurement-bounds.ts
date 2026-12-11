import { registry, type Point } from './point-registry.js';

type Measurement=Extract<Point,{kind:'measurement'}>;
const quote=(column:string)=>'"'+column+'"';
// PostgreSQL compares NaN and infinities as numbers, so exclude them explicitly.
export const nonFinite=(column:string)=>"("+quote(column)+"::text IN ('NaN','Infinity','-Infinity'))";

const boomGapForm=1729, boomGapModel='13T';
export const isBoomGapPoint=(pointId:string)=>pointId==='b7_gap_lh'||pointId==='b7_gap_rh';

export function permitsBoundsWithoutStandard(pointId:string,formId:number|null,model:string|null){
 return isBoomGapPoint(pointId)&&formId===boomGapForm&&model?.replace(/^ +| +$/g,'')===boomGapModel;
}

function boomGapWithoutStandardSql(point:Measurement){
 // CNC_Boom form 1729 records the gap limits in millimeters for this model.
 return isBoomGapPoint(point.point_id)?`COALESCE(def_top_id=${boomGapForm},false)
  AND COALESCE(BTRIM(${quote(registry.boom.model)}),'')='${boomGapModel}'
  AND COALESCE(${quote(point.std)},'') ~ '^[[:space:]]*$'`:null;
}

export function invalidMeasurementBounds(point:Measurement){
 const min=quote(point.min),max=quote(point.max),std=quote(point.std);
 const exception=boomGapWithoutStandardSql(point);
 const invalidStd=`COALESCE(${std},'') !~ '[0-9]'${exception?` AND NOT (${exception})`:''}`;
 return "("+min+" IS NULL OR "+max+" IS NULL OR ("+invalidStd+") OR "+
  nonFinite(point.min)+" OR "+nonFinite(point.max)+" OR "+min+">"+max+")";
}

export function measurementOutcomeSql(point:Measurement){
 const actual=quote(point.actual),min=quote(point.min),max=quote(point.max);
 return 'CASE WHEN '+invalidMeasurementBounds(point)+' OR '+nonFinite(point.actual)+
  ' THEN NULL WHEN '+actual+'<'+min+' THEN -1 WHEN '+actual+'>'+max+' THEN 1 WHEN '+actual+' IS NOT NULL THEN 0 END';
}

// Use the reported unit or the verified unit for the scoped BOOM gap exception.
export function measurementUnitSql(point:Measurement){
 const exception=boomGapWithoutStandardSql(point);
 return "CASE WHEN "+quote(point.std)+" ~* '(^|[^[:alpha:]])mm([^[:alpha:]]|$)'"+
  (exception?` OR (${exception})`:'')+" THEN 'mm' END";
}
