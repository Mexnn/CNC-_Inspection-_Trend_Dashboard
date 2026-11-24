export type SectionId = 'center' | 'arm' | 'boom';
export type Section = {id: SectionId; label: string; available: boolean};
export type BoomSourceStatus = {state:'fresh'|'stale'; sourceAt:string};
export type CenterSourceStatus = {generation:number;captured_at:string;stale:boolean};
export type DashboardSourceMetadata = {boom_source?:BoomSourceStatus;center_source?:CenterSourceStatus};
export type Point = {point_id: string; label: string; kind: 'measurement' | 'choice'};
export type StdInterpretation={derived:string;nominal:string;discrepancy:boolean;evidence:string};
export type MeasurementItem = {ordinal: number; rep_top_id: string; serial: string; registered_at_local: string; actual:string|null; min:string|null; max:string|null; std_text:string|null; std_interpretation?:StdInterpretation; outlier: boolean | null; spec_issue: string | null};
type ResultBase = DashboardSourceMetadata & {section: string; date: string; model: string; point_id: string; count: number};
export type DashboardResult = (ResultBase & {kind:'measurement'; items:MeasurementItem[]}) | (ResultBase & {kind:'choice'; summary:{ok_count:number; ng_count:number; valid_count:number; ok_percent:number | null; ng_percent:number | null}; items:{ordinal:number; rep_top_id:string; serial:string; registered_at_local:string; value:0 | 1 | null}[]});

export type PeriodMode = 'day' | 'week' | 'month' | 'custom';
export type CalendarDay = {date:string;report_count:number;candidate_count:number};
export type PeriodAvailability = {report_count:number;candidate_count:number;days_with_data:number;days_with_candidate:number};
export type RangeSummary = {ok_count:number;ng_count:number;unknown_count:number;valid_count:number;total_count:number;ng_percent:number|null};
export type RangeTrendItem = {date:string;count:number;ok:number;ng:number;unknown:number;rate:number|null};
export type RangeResult = DashboardSourceMetadata & {
 section:string; from:string; to:string; model:string; point_id:string;
 count:number; summary:RangeSummary; trend:RangeTrendItem[];
} & (
 {kind:'measurement'; items:MeasurementItem[]} |
 {kind:'choice'; items:{ordinal:number;rep_top_id:string;serial:string;registered_at_local:string;value:0|1|null}[]}
);
