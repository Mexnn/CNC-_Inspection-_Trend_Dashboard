import type { ReadDatabase } from './contracts.js';
import { schema } from './factory-observed-preview.js';
import { registry, type Section } from './point-registry.js';
import { readFactoryRuntimeHealth } from '../factory/runtime-health.js';

const literal=(value:string)=>"'"+value.replaceAll("'","''")+"'";
function createV2DashboardSource<T extends 'factory'|'synthetic'>(db:ReadDatabase,sourceId:string,kind:T,enabled:(station:Section)=>boolean){
  return {
    async status(){
      const health=await readFactoryRuntimeHealth(db,sourceId,kind);
      const stations=Object.fromEntries(health.stations.map(row=>[row.station,{
        displayed:enabled(row.station)?row.coverage.total:0,captured_at:enabled(row.station)?row.lastSuccess:null,
        quarantined:enabled(row.station)?row.quarantine:0,mode:kind+'-runtime',
      }])) as Record<Section,{displayed:number;captured_at:Date|null;quarantined:number;mode:string}>;
      return {available:health.stations.some(station=>enabled(station.station)&&station.lastSuccess!==null),primary:true,
        source:kind,stations,health: {...health,stations:health.stations.filter(row=>enabled(row.station))}};
    },
    reader(database:ReadDatabase,section:Section):ReadDatabase {
      const {table,model,serial,points}=registry[section];
      const fields=new Map<string,string>();
      for(const point of points){
        const node='payload.points->'+literal(point.point_id);
        if(point.kind==='choice')fields.set(point.actual,node+"->'outcome'");
        else for(const [column,key] of [[point.actual,'actual'],[point.std,'std'],[point.min,'minimum'],[point.max,'maximum']] as const){
          const value=`CASE WHEN ${node}->>'specification_status'='verified' AND ${node}->>'status'='evaluated' THEN ${node}->${literal(key)} END`;
          const prior=fields.get(column);
          fields.set(column,prior?`coalesce(nullif(${prior},'null'::jsonb),${value})`:value);
        }
      }
      const values=['rep_top_id','inspection.report_id','sys_regist_time','inspection.registered_local',
        model,'inspection.model',serial,'inspection.serial'].reduce<string[]>((output,value,i)=>[...output,i%2?value:literal(value)],[]);
      for(const [key,value] of fields)values.push(literal(key),value);
      // Build in chunks because PostgreSQL limits a function call to 100 arguments.
      const objects:string[]=[];
      for(let start=0;start<values.length;start+=80)objects.push('jsonb_build_object('+values.slice(start,start+80).join(',')+')');
      const read=<T extends object>(sql:string,args:unknown[],live:boolean):Promise<T[]>=>{
        if(!enabled(section)||!sql.includes(table))return Promise.reject(Error('SYNC_DASHBOARD_SCOPE'));
        const source=sql.replaceAll(table,'__v2_inspections');
        const extract=`__v2_inspections AS (
          SELECT mapped.*,inspection.outcome AS v2_outcome FROM factory_v2.dashboard_inspection inspection
          LEFT JOIN LATERAL (SELECT jsonb_object_agg(p.point_id,to_jsonb(p)) AS points FROM factory_v2.dashboard_point p
            WHERE p.processing_id=inspection.processing_id AND p.source_id=inspection.source_id AND p.station=inspection.station) payload ON true
          CROSS JOIN LATERAL jsonb_to_record(${objects.join(' || ')}) AS mapped(${schema(section)})
          WHERE inspection.station=$${args.length+1} AND inspection.source_id=$${args.length+2}::bigint
          AND EXISTS(SELECT 1 FROM factory_v2.runtime_health health WHERE health.source_id=inspection.source_id
            AND health.station=inspection.station AND health.source_kind=$${args.length+3}))`;
        const scoped=/^\s*WITH\s/i.test(source)?source.replace(/^\s*WITH\s/i,'WITH '+extract+', '):'WITH '+extract+' '+source;
        const bound=[...args,section,sourceId,kind];
        return live&&database.queryLive?database.queryLive<T>(scoped,bound):database.query<T>(scoped,bound);
      };
      return {choiceStorage:'canonical-one-ok',authoritativeOutcome:true,
        query:(sql,args)=>read(sql,args,false),queryLive:(sql,args)=>read(sql,args,true)};
    },
  };
}

export const createSyntheticDashboardSource=(db:ReadDatabase,sourceId:string)=>createV2DashboardSource(db,sourceId,'synthetic',()=>true);

/** A future trusted deployment caller must provide the reviewed station release. */
export function createFactoryDashboardCandidate(db:ReadDatabase,release:{
  scope:'factory-dashboard-cutover'; sourceId:string; reference:string; stations:readonly Section[];
}){
  const order=['center','arm','boom'];
  if(release.scope!=='factory-dashboard-cutover'||!/^[1-9][0-9]{0,8}$/.test(release.sourceId)||!release.reference.trim()||
    release.stations.length===0||release.stations.some((station,index)=>station!==order[index]))
    throw Error('SYNC_DASHBOARD_RELEASE_REQUIRED');
  const stations=new Set(release.stations);
  return createV2DashboardSource(db,release.sourceId,'factory',station=>stations.has(station));
}
