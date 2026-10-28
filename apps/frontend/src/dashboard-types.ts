export type SectionId = 'center' | 'arm' | 'boom';
export type Section = {id: SectionId; label: string; available: boolean};
export type Point = {point_id: string; label: string; kind: 'measurement' | 'choice'};
export type MeasurementItem = {ordinal: number; rep_top_id: string; serial: string; registered_at_local: string; actual: string; min: string; max: string; std_text: string; outlier: boolean | null; spec_issue: string | null};
type ResultBase = {section: string; date: string; model: string; point_id: string; count: number};
export type DashboardResult = (ResultBase & {kind:'measurement'; items:MeasurementItem[]}) | (ResultBase & {kind:'choice'; summary:{ok_count:number; ng_count:number; valid_count:number; ok_percent:number | null; ng_percent:number | null}; items:{ordinal:number; rep_top_id:string; serial:string; registered_at_local:string; value:0 | 1}[]});
