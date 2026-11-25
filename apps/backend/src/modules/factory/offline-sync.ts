// Sec311-312: offline orchestration candidate. No live connection or scheduler registration.
import type { Section } from '../dashboard/point-registry.js';
export const stations = ['center', 'arm', 'boom'] as const satisfies readonly Section[];
export const SYNC_INTERVAL_MS = 15000;
export type Cursor = Readonly<{ sequence: number; snapshot: string }>;
export type Change = Readonly<{ sequence: number; documentId: string; revision: number; contentHash: string; kind: 'upsert' | 'tombstone'; deleteProof?: string }>;
export type Checkpoint = Readonly<{ cursor: Cursor; version: number }>;
export type Page = Readonly<{ changes: readonly Change[]; next: Cursor; caughtUp: boolean }>;
export interface FixtureSource {
  readonly mode: 'synthetic-fixture';
  read(station: Section, after: Cursor, limit: number): Promise<Page>;
}
// Implementations must persist the batch and checkpoint atomically, enforce the
// fence at COMMIT, and return the durable checkpoint after ambiguous outcomes.
export interface FixtureSink {
  readonly mode: 'synthetic-fixture';
  checkpoint(station: Section): Promise<Checkpoint>;
  commit(station: Section, expected: Checkpoint, page: Page): Promise<void>;
}
export type TickResult = 'disabled' | 'busy' | 'caught-up' | 'catching-up' | 'retry';
const safeInt = (n:number) => Number.isSafeInteger(n) && n >= 0;
function validatePage(previous:Cursor,page:Page,limit:number) {
  if(!safeInt(previous.sequence)||!previous.snapshot||page.next.snapshot!==previous.snapshot||
      !safeInt(page.next.sequence)||page.changes.length>limit) throw Error('SYNC_INVALID_PAGE');
  let last=previous.sequence;
  for(const change of page.changes){
    if(!safeInt(change.sequence)||change.sequence!==last+1||!change.documentId||
       !safeInt(change.revision)||!change.contentHash||!['upsert','tombstone'].includes(change.kind)||
       (change.kind==='tombstone'&&!change.deleteProof?.trim())) throw Error('SYNC_INVALID_CHANGE');
    last=change.sequence;
  }
  // Only explicit empty caught-up page can leave a cursor unchanged.
  if(page.next.sequence!==last||(!page.caughtUp&&last===previous.sequence)) throw Error('SYNC_INVALID_CURSOR');
}
export function createOfflineSync(options:{enabled:boolean;source:()=>FixtureSource;sink:FixtureSink;pageSize:number;maxPages:number;now?:()=>number}) {
  if(options.sink.mode!=='synthetic-fixture'||!safeInt(options.pageSize)||options.pageSize<1||options.pageSize>1000||
      !safeInt(options.maxPages)||options.maxPages<1||options.maxPages>20) throw Error('SYNC_FIXTURE_SCOPE');
  const now=options.now??Date.now;
  let busy=false, failures=0, retryAt=0, nextStation=0;
  async function tick():Promise<TickResult>{
    if(!options.enabled)return 'disabled';
    if(busy)return 'busy';
    if(now()<retryAt)return 'retry';
    busy=true;
    try{
      const source=options.source();
      if(source.mode!=='synthetic-fixture')throw Error('SYNC_FIXTURE_SCOPE');
      let allCaughtUp=true;
      for(let i=0;i<stations.length;i++){
        const station=stations[(nextStation+i)%stations.length];
        let caughtUp=false;
        for(let batch=0;batch<options.maxPages;batch++){
          const checkpoint=await options.sink.checkpoint(station);
          const page=await source.read(station,checkpoint.cursor,options.pageSize);
          validatePage(checkpoint.cursor,page,options.pageSize);
          if(page.changes.length)await options.sink.commit(station,checkpoint,page);
          if(page.caughtUp){caughtUp=true;break;}
        }
        if(!caughtUp)allCaughtUp=false;
      }
      failures=0;retryAt=0;
      return allCaughtUp?'caught-up':'catching-up';
    }catch{
      failures++;
      retryAt=now()+Math.min(300000,SYNC_INTERVAL_MS*2**Math.min(failures-1,5));
      return 'retry';
    }finally{
      nextStation=(nextStation+1)%stations.length;
      busy=false;
    }
  }
  return {tick, retryAt:()=>retryAt};
}


// Monitoring projection is offline-only until the real checkpoint adapter is approved.
export type Freshness = 'disabled'|'unknown'|'error'|'stale'|'catching-up'|'fresh';
export function deriveFreshness(input:{
  enabled:boolean; authorized:boolean; lastSuccessMs:number|null; nowMs:number;
  caughtUp:boolean|null; lastError:boolean;
}):Freshness {
  if(!input.enabled)return 'disabled';
  if(!input.authorized)return 'unknown';
  if(input.lastError)return 'error';
  if(input.lastSuccessMs===null||!safeInt(input.lastSuccessMs)||!safeInt(input.nowMs)||
     input.lastSuccessMs>input.nowMs||input.caughtUp===null)return 'unknown';
  if(input.nowMs-input.lastSuccessMs>2*SYNC_INTERVAL_MS)return 'stale';
  return input.caughtUp?'fresh':'catching-up';
}

export async function runOfflineSchedule(worker:ReturnType<typeof createOfflineSync>,options:{
  signal:AbortSignal; now:()=>number; sleep:(ms:number,signal:AbortSignal)=>Promise<void>;
  onTick?:(result:TickResult)=>void;
}):Promise<void>{
  while(!options.signal.aborted){
    const result=await worker.tick();
    options.onTick?.(result);
    if(result==='disabled'||options.signal.aborted)return;
    // Start-to-start never faster than the normal 15-second interval.
    const delay=Math.max(SYNC_INTERVAL_MS,worker.retryAt()-options.now());
    try{await options.sleep(delay,options.signal);}
    catch(error){if(!options.signal.aborted)throw error;}
  }
}
