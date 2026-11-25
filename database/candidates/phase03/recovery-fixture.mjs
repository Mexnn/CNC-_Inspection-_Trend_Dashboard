// Integrated synthetic recovery test; called only by the identity-verified disposable runner.
import assert from 'node:assert/strict';
import console from 'node:console';
import {createHash,randomUUID} from 'node:crypto';
import {createOfflineSync,stations} from '../../../apps/backend/src/modules/factory/offline-sync.ts';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function verifyRecovery({client,database,nonce}){
  const q=async(sql,args=[]) => (await client.query(sql,args)).rows;
  const [pin]=await q("SELECT current_database() db,shobj_description(oid,'pg_database') marker,host(inet_server_addr()) host,inet_server_port() port FROM pg_database WHERE datname=current_database()");
  assert.deepEqual([pin.db,pin.marker,pin.host],[database,'isolated-phase03:'+nonce,'127.0.0.1']);
  assert.notEqual(pin.port,55438);
  await q('SET ROLE phase03_migrator');
  const [{source_id:id}]=await q("INSERT INTO factory_v2.source_system(source_key,source_kind,source_timezone,evidence_ref) VALUES('synthetic-recovery','synthetic','Asia/Bangkok','fixture') RETURNING source_id");
  const snapshot='recovery-fixture';
  const [{snapshot_id:snapshotId}]=await q("INSERT INTO factory_v2.source_snapshot(source_id,snapshot_key,captured_at,kind,evidence_ref) VALUES($1,$2,now(),'synthetic','fixture') RETURNING snapshot_id",[id,snapshot]);
  for(const station of stations){
    await q('INSERT INTO factory_v2.source_station VALUES($1,$2)',[id,station]);
    await q('INSERT INTO factory_v2.sync_checkpoint(source_id,station) VALUES($1,$2)',[id,station]);
  }
  await q('SET ROLE phase03_sync');
  let clock=0, loseAck=true, rollback=true;
  const checkpoint=async station=>{
    const [row]=await q('SELECT historical_cursor,checkpoint_revision FROM factory_v2.sync_checkpoint WHERE source_id=$1 AND station=$2',[id,station]);
    return {cursor:{sequence:Number(row.historical_cursor?.afterReportId??0),snapshot},version:Number(row.checkpoint_revision)};
  };
  const sink={mode:'synthetic-fixture',checkpoint,commit:async(station,expected,page)=>{
    const run=randomUUID();
    const [{fence}]=await q("SELECT factory_v2.claim_sync($1,$2,$3,'historical',60) fence",[id,station,run]);
    let committed=false;
    try{
      await q('BEGIN');
      const event=hash([station,expected.cursor,page.next]);
      const [{batch}]=await q('SELECT factory_v2.begin_batch($1,$2,$3,$4,$5,$6,$7,$8,$9) batch',
        [id,station,run,fence,expected.version,snapshotId,event,hash(page.changes),page.changes.length]);
      assert.ok(batch);
      for(const [i,change] of page.changes.entries()){
        const [{raw_id:raw}]=await q("INSERT INTO factory_v2.raw_observation(source_id,station,report_id,form_id,snapshot_id,source_document,content_sha256,extracted_at) VALUES($1,$2,$3,999,$4,$5,$6,now()) RETURNING raw_id",
          [id,station,change.sequence,snapshotId,{synthetic:change},change.contentHash]);
        const [{quarantine_id:quarantine}]=await q("INSERT INTO factory_v2.quarantine(source_id,station,raw_id,snapshot_id,reason,event_key,raw_provenance) VALUES($1,$2,$3,$4,'fixture-unmapped',$5,$6) RETURNING quarantine_id",
          [id,station,raw,snapshotId,hash([station,change.sequence]),{synthetic:true,sequence:change.sequence}]);
        await q("INSERT INTO factory_v2.batch_item VALUES($1,$2,$3,$4,$5,$6,'quarantined')",[batch,id,station,i+1,raw,quarantine]);
      }
      await q('SELECT factory_v2.finish_batch($1,$2,$3,$4,NULL,NULL)',[batch,run,fence,
        {version:1,formId:999,afterReportId:page.next.sequence,snapshotKey:snapshot,done:page.caughtUp}]);
      if(rollback){rollback=false;throw Error('synthetic failure before commit');}
      await q('COMMIT');committed=true;
      if(loseAck){loseAck=false;throw Error('synthetic lost ACK');}
    }catch(error){
      if(!committed){await q('ROLLBACK');await q("SELECT factory_v2.fail_sync($1,$2,$3,$4,'unavailable')",[id,station,run,fence]);}
      throw error;
    }
  }};
  const source=()=>({mode:'synthetic-fixture',read:async(station,after,limit)=>{
    const changes=Array.from({length:5},(_,i)=>({sequence:i+1,documentId:station+'-'+(i+1),revision:1,kind:'upsert',
      contentHash:hash([station,i+1])})).filter(x=>x.sequence>after.sequence).slice(0,limit);
    const sequence=changes.at(-1)?.sequence??after.sequence;
    return {changes,next:{sequence,snapshot},caughtUp:sequence===5};
  }});
  const worker=()=>createOfflineSync({enabled:true,source,sink,pageSize:2,maxPages:1,now:()=>clock});
  assert.equal(await worker().tick(),'retry');
  assert.equal((await checkpoint('center')).cursor.sequence,0);
  assert.equal((await q('SELECT count(*)::int n FROM factory_v2.raw_observation WHERE source_id=$1',[id]))[0].n,0);
  assert.equal(await worker().tick(),'retry');
  assert.equal((await checkpoint('center')).cursor.sequence,2);
  for(let i=0;i<3;i++){clock+=15000;const result=await worker().tick();assert.equal(result,i===2?'caught-up':'catching-up');}
  for(const station of stations)assert.equal((await checkpoint(station)).cursor.sequence,5);
  assert.equal(await worker().tick(),'caught-up');
  const rows=await q('SELECT station,count(*)::int n FROM factory_v2.raw_observation WHERE source_id=$1 GROUP BY station ORDER BY station',[id]);
  assert.deepEqual(rows,[{station:'arm',n:5},{station:'boom',n:5},{station:'center',n:5}]);
  assert.equal((await q('SELECT count(*)::int n FROM factory_v2.quarantine WHERE source_id=$1',[id]))[0].n,15);
  assert.equal((await q("SELECT count(*)::int n FROM factory_v2.sync_batch WHERE source_id=$1 AND finished_at IS NOT NULL",[id]))[0].n,9);
  console.log('PASS: integrated 3-station synthetic quarantine recovery; durable checkpoint; pre-commit rollback; post-commit lost ACK; 15 unique raw rows; 9 sealed batches');
}
