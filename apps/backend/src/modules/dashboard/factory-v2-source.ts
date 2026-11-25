import {z} from 'zod';
import type { ReadDatabase } from './contracts.js';
import { schema } from './factory-observed-preview.js';
import { registry, stationPoint, type Section } from './point-registry.js';
import { readFactoryRuntimeHealth } from '../factory/runtime-health.js';

const literal=(value:string)=>"'"+value.replaceAll("'","''")+"'";
const servingTable={center:'factory_v2.center_inspection',arm:'factory_v2.arm_inspection',boom:'factory_v2.boom_inspection'} as const;
function createV2DashboardSource<T extends 'factory'|'synthetic'>(db:ReadDatabase,sourceId:string,kind:T,enabled:(station:Section)=>boolean,sourceDigest?:string){
  return {
    async status(){
      const health=await readFactoryRuntimeHealth(db,sourceId,kind,Date.now(),sourceDigest);
      const stations=Object.fromEntries(health.stations.map(row=>[row.station,{
        displayed:enabled(row.station)?row.coverage.total:0,captured_at:enabled(row.station)?row.lastSuccess:null,
        quarantined:enabled(row.station)?row.quarantine:0,mode:kind+'-runtime',
      }])) as Record<Section,{displayed:number;captured_at:Date|null;quarantined:number;mode:string}>;
      return {available:health.stations.some(station=>enabled(station.station)&&station.lastSuccess!==null),primary:true,
        source:kind,stations,health: {...health,stations:health.stations.filter(row=>enabled(row.station))}};
    },
    reader(database:ReadDatabase,section:Section):ReadDatabase {
      const {table,model,serial,points}=registry[section];
      const stationColumns=kind==='factory';
      const fields=new Map<string,string>();
      for(const base of points){
        const point=stationColumns?stationPoint(base):base;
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
        const inspections=kind==='factory'
          ? `${servingTable[section]} inspection CROSS JOIN LATERAL (SELECT inspection.point_values AS points) payload`
          : `factory_v2.dashboard_inspection inspection
              LEFT JOIN LATERAL (SELECT jsonb_object_agg(p.point_id,to_jsonb(p)) AS points FROM factory_v2.dashboard_point p
                WHERE p.processing_id=inspection.processing_id AND p.source_id=inspection.source_id AND p.station=inspection.station) payload ON true`;
        const extract=`__v2_inspections AS (
          SELECT mapped.*,inspection.outcome AS v2_outcome FROM ${inspections}
          CROSS JOIN LATERAL jsonb_to_record(${objects.join(' || ')}) AS mapped(${schema(section,stationColumns)})
          WHERE inspection.station=$${args.length+1} AND inspection.source_id=$${args.length+2}::bigint
          AND EXISTS(SELECT 1 FROM factory_v2.runtime_health health WHERE health.source_id=inspection.source_id
            AND health.station=inspection.station AND health.source_kind=$${args.length+3}
            AND ($${args.length+4}::text IS NULL OR health.source_key=$${args.length+4})))`;
        const scoped=/^\s*WITH\s/i.test(source)?source.replace(/^\s*WITH\s/i,'WITH '+extract+', '):'WITH '+extract+' '+source;
        const bound=[...args,section,sourceId,kind,sourceDigest??null];
        return live&&database.queryLive?database.queryLive<T>(scoped,bound):database.query<T>(scoped,bound);
      };
      return {choiceStorage:'canonical-one-ok',authoritativeOutcome:true,stationColumns,
        query:(sql,args)=>read(sql,args,false),queryLive:(sql,args)=>read(sql,args,true)};
    },
  };
}

export const createSyntheticDashboardSource=(db:ReadDatabase,sourceId:string)=>createV2DashboardSource(db,sourceId,'synthetic',()=>true);

/** A future trusted deployment caller must provide the reviewed station release. */
export function createFactoryDashboardCandidate(db:ReadDatabase,release:{
  scope:'factory-dashboard-cutover'; sourceId:string; reference:string; stations:readonly Section[]; sourceDigest?:string;
}){
  const order=['center','arm','boom'];
  if(release.scope!=='factory-dashboard-cutover'||!/^[1-9][0-9]{0,8}$/.test(release.sourceId)||!release.reference.trim()||
    (release.sourceDigest!==undefined&&!/^[a-f0-9]{64}$/.test(release.sourceDigest))||release.stations.length===0||release.stations.some((station,index)=>station!==order[index]))
    throw Error('SYNC_DASHBOARD_RELEASE_REQUIRED');
  const stations=new Set(release.stations);
  return createV2DashboardSource(db,release.sourceId,'factory',station=>stations.has(station),release.sourceDigest);
}

/** Consume the reviewed station release from protected machine enrollment.
 * The caller supplies the actual pinned Website identity from its connection. */
export async function openReleasedFactoryDashboard(db:ReadDatabase,value:unknown){
  const pin=z.strictObject({db:z.string().min(1),username:z.string().min(1),owner:z.string().min(1),
    marker:z.string().min(1),host:z.string().min(1),port:z.int().min(1).max(65535),oid:z.string().regex(/^[1-9][0-9]*$/)});
  const release=z.strictObject({scope:z.literal('factory-dashboard-cutover'),sourceId:z.string().regex(/^[1-9][0-9]{0,8}$/),
    sourceDigest:z.string().regex(/^[a-f0-9]{64}$/),reference:z.string().min(1),
    stations:z.array(z.enum(['center','arm','boom'])).min(1).max(3),destination:pin}).parse(value);
  const [actual]=await db.query<z.infer<typeof pin>>(`SELECT current_database() AS db,current_user AS username,
    pg_get_userbyid(datdba) AS owner,shobj_description(oid,'pg_database') AS marker,
    host(inet_server_addr()) AS host,inet_server_port() AS port,oid::text AS oid
    FROM pg_database WHERE datname=current_database()`,[]);
  if(!actual||Object.entries(release.destination).some(([k,v])=>actual[k as keyof typeof actual]!==v))
    throw Error('SYNC_DASHBOARD_DESTINATION_PIN');
  const candidate=createFactoryDashboardCandidate(db,release);
  // Verify exact source key and station inventory before serving any new cohort.
  await candidate.status();
  const fixture=/^phase03_fixture_([a-f0-9]{16})$/.exec(actual.db);
  const fixtureOnly=!!fixture&&actual.marker==='isolated-phase03:'+fixture[1]&&actual.host==='127.0.0.1'&&actual.port!==55438;
  const schemas=await db.query<{station:Section}>(`SELECT station FROM factory_v2.station_schema_release
    WHERE source_key=$1 AND fixture_only=$2 AND station::text=ANY($3::text[])`,
    [release.sourceDigest,fixtureOnly,release.stations]);
  if(schemas.length!==release.stations.length)throw Error('SYNC_DASHBOARD_STATION_SCHEMA_REQUIRED');
  return candidate;
}
