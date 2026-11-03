export type LiveDefectPoint = { point_id:string; label:string };
export type LiveVehicle = {
  rep_top_id:string; serial:string; model:string; registered_at_local:string;
  status:'ok'|'ng'|'unknown'; defects:LiveDefectPoint[]; invalid_bounds:boolean;
};
export type LiveSnapshot = {
  section:'center'|'arm'; count:number; ok_count:number; ng_count:number; unknown_count:number;
  latest_registered_at_local:string|null; vehicles:LiveVehicle[];
  top_defects:(LiveDefectPoint & {count:number})[];
};
