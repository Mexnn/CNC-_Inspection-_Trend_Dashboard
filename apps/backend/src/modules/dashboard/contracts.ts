import type { Section } from './point-registry.js';
import type { CenterStdInterpretation } from './center-factory.js';
export interface MeasurementItem {ordinal:number;rep_top_id:string;serial:string;registered_at_local:string;actual:string|null;min:string|null;max:string|null;std_text:string|null;outlier:boolean|null;spec_issue:'INVALID_BOUNDS'|null;std_interpretation?:CenterStdInterpretation}
type Base={section:Section;date:string;model:string;point_id:string;count:number};
export interface ChoiceItem {ordinal:number;rep_top_id:string;serial:string;registered_at_local:string;value:0|1|null}
export type Result=(Base & {kind:'measurement';items:MeasurementItem[]}) | (Base & {kind:'choice';items:ChoiceItem[];summary:{ok_count:number;ng_count:number;unknown_count:number;valid_count:number;ok_percent:number|null;ng_percent:number|null}});
export interface ReadDatabase {
  choiceStorage?: import('./choice.js').ChoiceStorage;
  authoritativeOutcome?: boolean;
  stationColumns?: boolean;
  query<T extends object>(sql:string,values:unknown[]):Promise<T[]>;
  /** Optional bounded, read-only database transaction for Live snapshots. */
  queryLive?<T extends object>(sql:string,values:unknown[]):Promise<T[]>;
}
