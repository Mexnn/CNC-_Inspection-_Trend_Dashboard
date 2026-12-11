import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSyncSettings, type SyncRun, type SyncSettings, type SyncStage } from '../../src/modules/sync/sync-pipeline-state.js';
import { createDashboardFreshness } from '../../src/modules/dashboard/freshness.js';

const clock=(minute:number,second:number)=>new Date(Date.UTC(2026,11,7,4,minute,second)).toISOString();
function stages(minute:number):SyncStage {
 return {status:'COMPLETE',attempt:clock(minute,20),success:clock(minute,25),elapsedMs:5000,error:null,
  stations:(['CENTER','ARM','BOOM'] as const).map((station,index)=>({
   station,scanned:10+index,persisted:10+index,insert:0,update:0,skip:10+index,excluded:0,deleteIneligible:0,held:0,reasons:{},
  }))};
}
function run(minute:number):SyncRun {
 const sync2=stages(minute);
 return {id:randomUUID(),trigger:'MANUAL',actor:null,startedAt:clock(minute,0),endedAt:clock(minute,26),
  outcome:'COMPLETE',phase:'DONE',error:null,sync1:null,sync2};
}
test('only paired confirmed checkpoint and Sync 2 history advance the opaque Dashboard version',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'reporter-freshness-test-'));
 const files={checkpoint:join(directory,'checkpoint'),settings:join(directory,'settings'),journals:[join(directory,'pending')]};
 const read=createDashboardFreshness(files);
 const settings=openSyncSettings(files.settings);
 let state:SyncSettings=settings.read();
 function save(next:Partial<SyncSettings>){state={...state,...next};settings.save(state);}
 function checkpoint(minute:number,runId:string){
  writeFileSync(files.checkpoint,JSON.stringify({runId,persistedAt:clock(minute,24),
   source:{sha256:'a'.repeat(64),isolation:'repeatable read',startedAt:clock(minute,20)},
   stations:['CENTER','ARM','BOOM'].map((station,index)=>({station,rows:10+index}))}));
 }
 assert.equal((await read()).status,'unavailable');
 const first=run(1),second=run(2);
 checkpoint(1,randomUUID());
 save({runs:[first],sync2Success:first.sync2!.success});
 const generation=await read();
 assert.equal(generation.status,'confirmed');
 assert.match(generation.version!,/^[a-f0-9]{64}$/);
 assert.equal(generation.last_confirmed_at,first.sync2!.success);
 assert.deepEqual(await createDashboardFreshness(files)(),generation);
 const running:SyncRun={...second,phase:'SYNC2',outcome:'RUNNING',sync2:null,endedAt:null};
 save({runs:[running,first],revision:randomUUID(),sync1Success:clock(2,19)});
 assert.deepEqual(await read(),generation);
 checkpoint(2,randomUUID());
 assert.equal((await read()).status,'stale');
 writeFileSync(files.journals[0],'pending');
 save({runs:[second,first],sync2Success:second.sync2!.success});
 assert.equal((await read()).status,'stale');
 unlinkSync(files.journals[0]);
 const next=await read();
 assert.equal(next.status,'confirmed');assert.notEqual(next.version,generation.version);
 const failed:SyncRun={...run(3),outcome:'PARTIAL',sync2:{...stages(3),status:'UNCONFIRMED',success:null}};
 save({runs:[failed,second,first]});
 assert.deepEqual(await read(),next);
 writeFileSync(files.checkpoint,'invalid');
 assert.equal((await read()).status,'unavailable');
 unlinkSync(files.checkpoint);unlinkSync(files.settings);
});
