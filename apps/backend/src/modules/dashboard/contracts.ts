import type { Section } from './point-registry.js';

export interface Observation {
 ordinal:number;
 rep_top_id:string;
 serial:string;
 registered_at_local:string|null;
 inspection_date:string;
 inspection_times:(string|null)[];
}
export interface MeasurementItem extends Observation {
 actual:string|null;
 min:string|null;
 max:string|null;
 std_text:string|null;
 unit:'mm'|null;
 outlier:boolean|null;
 spec_issue:'INVALID_BOUNDS'|null;
 value_issue:'MISSING_MEASUREMENT'|'INVALID_MEASUREMENT'|null;
}
export interface ChoiceItem extends Observation {
 value:0|1|null;
 raw_value:string|null;
 value_issue:'MISSING_CHOICE'|'INVALID_CHOICE'|null;
}
export type OutcomeSummary={ok_count:number;ng_count:number;unknown_count:number;valid_count:number;ok_percent:number|null;ng_percent:number|null};
type Base={section:Section;date:string;model:string;point_id:string;count:number;total_count:number;summary:OutcomeSummary};
export type Result=(Base & {kind:'measurement';items:MeasurementItem[]}) | (Base & {kind:'choice';items:ChoiceItem[]});
export interface ReadDatabase {
 query<T extends object>(sql:string,values:unknown[]):Promise<T[]>;
 /** Optional bounded, read-only database transaction for Live snapshots. */
 queryLive?<T extends object>(sql:string,values:unknown[]):Promise<T[]>;
}
