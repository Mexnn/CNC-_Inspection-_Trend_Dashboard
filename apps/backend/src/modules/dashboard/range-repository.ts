import type { ChoiceItem, MeasurementItem, ReadDatabase } from './contracts.js';
import { countOutcomes, observationRows } from './observation-sql.js';
import { inspectionModels, periodSelectionSql } from './repository.js';
import type { Point, Section } from './point-registry.js';

export type RangeCounts = {
 ok_count:number;
 ng_count:number;
 unknown_count:number;
 valid_count:number;
 total_count:number;
 ng_percent:number|null;
};
export type RangeTrend = { date:string; count:number; ok:number; ng:number; unknown:number; rate:number|null };
type RangeBase = {
 section:Section;from:string;to:string;model:string;point_id:string;count:number;summary:RangeCounts;trend:RangeTrend[];
};
export type RangeResult = RangeBase &
 ({kind:'choice';items:ChoiceItem[]}|{kind:'measurement';items:MeasurementItem[]});

// One latest observation per Serial for this model across the selected inspection period.
export function selectionRangeSql(section:Section,point?:Point){
 return periodSelectionSql(section,false,point);
}

function rangeSummary(items:readonly (ChoiceItem|MeasurementItem)[]){
 const days=new Map<string,(ChoiceItem|MeasurementItem)[]>();
 for(const item of items){
  const day=days.get(item.inspection_date);
  if(day)day.push(item);
  else days.set(item.inspection_date,[item]);
 }
 const {ok_count,ng_count,unknown_count,valid_count,ng_percent}=countOutcomes(items);
 return {
  summary:{ok_count,ng_count,unknown_count,valid_count,total_count:items.length,ng_percent},
  trend:[...days].map(([date,items])=>{
   const totals=countOutcomes(items);
   return {date,count:items.length,ok:totals.ok_count,ng:totals.ng_count,unknown:totals.unknown_count,rate:totals.ng_percent};
  }),
 };
}

export function createRangeRepository(db:ReadDatabase){
 return {
  modelsRange:(section:Section,from:string,to:string)=>inspectionModels(db,section,from,to),
  async rangeResult(section:Section,from:string,to:string,model:string,point:Point):Promise<RangeResult>{
   const result=await observationRows(db,selectionRangeSql(section,point),point,[from,to,model]);
   return {...result,section,from,to,model,point_id:point.point_id,count:result.items.length,...rangeSummary(result.items)};
  },
 };
}
