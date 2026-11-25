import type { ReadDatabase } from '../dashboard/contracts.js';
import type { Section } from '../dashboard/point-registry.js';
import type { Progress } from './integration.js';
import { deriveFreshness, SYNC_INTERVAL_MS } from './offline-sync.js';
import { retryDelay } from './sync-runtime.js';

type HealthRow = {
  station:Section; last_attempt:Date|null; last_success:Date|null; lease_until:Date|null;
  retry_count:number; active_run:boolean; worker_present:boolean; error_class:string|null;
  runtime_progress:Progress|null; quarantine:number; proposals:number; visible:number; covered:number;
};

export async function readFactoryRuntimeHealth<T extends 'synthetic'|'factory'>(db:ReadDatabase,sourceId:string,source:T,now=Date.now(),sourceDigest?:string){
  const rows=await db.query<HealthRow>(
    'SELECT station,last_attempt,last_success,lease_until,retry_count,active_run,worker_present,error_class,runtime_progress,quarantine,proposals,visible,covered FROM factory_v2.runtime_health WHERE source_id=$1::bigint AND source_kind=$2 AND ($3::text IS NULL OR source_key=$3) ORDER BY station',[sourceId,source,sourceDigest??null]);
  if(rows.length!==3)throw Error('SYNC_HEALTH_SCOPE');
  return {
    source,
    intervalMs:SYNC_INTERVAL_MS,
    stations:rows.map(row=>{
      const lastAttempt=row.last_attempt?.getTime()??null;
      const lastSuccess=row.last_success?.getTime()??null;
      const leaseValid=(row.lease_until?.getTime()??0)>now;
      const worker=row.worker_present?(row.active_run&&leaseValid?'processing':'ready'):'offline';
      const phase=row.runtime_progress?.historical?.complete
        ? source==='factory'&&!row.runtime_progress.caughtUp?'awaiting-evidence':row.runtime_progress.caughtUp?'caught-up':'incremental'
        : row.runtime_progress?'historical':'unknown';
      const exportOnly=source==='factory'&&(!row.worker_present||phase==='awaiting-evidence');
      const connection=exportOnly?'unknown':['unavailable','source-timeout'].includes(row.error_class??'')?'unavailable':row.error_class!==null||lastSuccess===null?'unknown':
        now-lastSuccess>2*SYNC_INTERVAL_MS?'stale':'reachable';
      const nextAttempt=phase!=='awaiting-evidence'&&lastAttempt!==null&&row.worker_present&&(!row.active_run||!leaseValid)
        ? new Date(Math.max(now,lastAttempt+retryDelay(row.retry_count))).toISOString():null;
      const caughtUp=row.runtime_progress?.caughtUp??null;
      const freshness=deriveFreshness({enabled:true,authorized:true,lastSuccessMs:lastSuccess,nowMs:now,caughtUp,
        lastError:row.error_class!==null||row.active_run&&!leaseValid});
      return {station:row.station,worker,connection,lastAttempt:row.last_attempt,lastSuccess:row.last_success,nextAttempt,
        freshness,phase,caughtUp,retryCount:row.retry_count,quarantine:row.quarantine,mappingProposals:row.proposals,
        coverage:{verified:row.covered,total:row.visible}};
    }),
  };
}

export const readSyntheticHealth=(db:ReadDatabase,sourceId:string,now=Date.now())=>
  readFactoryRuntimeHealth(db,sourceId,'synthetic',now);
