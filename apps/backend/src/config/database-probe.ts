import {isIP} from 'node:net';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig,type DatabaseConfig,type DatabaseTarget} from '../../../../config/database-config.mjs';
import {createPostgresClient,selectPostgresTransport} from './postgres-connection.js';

type QueryResult={command:string;rows:Record<string,unknown>[]};
export interface ProbeClient{
  connect():Promise<unknown>;
  query(sql:string):Promise<QueryResult>;
  end():Promise<void>;
  destroy?():void;
}

type Transport=ReturnType<typeof selectPostgresTransport>;
type Dependencies={
  load:(target:DatabaseTarget)=>DatabaseConfig;
  createClient:(config:DatabaseConfig,transport:Transport)=>ProbeClient;
  closeTimeoutMs?:number;
};

export const probeSql=`SELECT 1 AS ok, pg_catalog.current_database() AS database,
  session_user AS login, current_user AS role,
  pg_catalog.host(pg_catalog.inet_server_addr()) AS address, pg_catalog.inet_server_port() AS port,
  pg_catalog.current_setting('transaction_read_only') = 'on' AS "readOnly",
  COALESCE((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()), false) AS tls`;

export function createReadOnlyClient(config:DatabaseConfig,transport:Transport){
  const client=createPostgresClient({...config,user:config.login},transport,{
    application_name:'i-reporter-sql', connectionTimeoutMillis:5000, query_timeout:5500,
    options:'-c default_transaction_read_only=on -c statement_timeout=4000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=10000',
  });
  // pg reports idle socket errors via the event emitter. The query or close result determines success.
  client.on('error',()=>{});
  return client;
}

export function verifyProbe(result:QueryResult,config:DatabaseConfig,transport:Transport,readOnly=true){
  const [row]=result.rows;
  if(result.command!=='SELECT'||result.rows.length!==1||row?.ok!==1)return 'SELECT_FAILED';
  if(row.readOnly!==readOnly)return readOnly?'READ_ONLY_REQUIRED':'READ_WRITE_REQUIRED';
  if(row.database!==config.database||row.port!==config.port||typeof row.address!=='string'||!isIP(row.address)||
    (isIP(config.host)&&row.address!==config.host)||row.tls!==(transport==='verified-dns-tls'))return 'TARGET_MISMATCH';
  if(row.login!==config.login||row.role!==config.login)return 'ROLE_MISMATCH';
  return 'OK';
}

const configFailures=new Set(['CONFIG_MISSING','CONFIG_INVALID','CONFIG_DUPLICATE','CONFIG_CONFLICT',
  'POSTGRES_TRANSPORT_REFUSED','POSTGRES_OVERRIDE_REFUSED']);
const reportedErrors=new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','ENOTFOUND',
  '28P01','28000','3D000','42501','25006','57014','57P03','ERR_TLS_CERT_ALTNAME_INVALID','SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE','CERT_HAS_EXPIRED']);
type Cleanup='CONFIRMED'|'UNCONFIRMED'|'NOT_STARTED';

async function closeProbe(client:ProbeClient,timeoutMs:number){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    await Promise.race([client.end(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('CLOSE_TIMEOUT')),timeoutMs);
    })]);
    return 'CONFIRMED' as const;
  }catch{
    client.destroy?.();
    return 'UNCONFIRMED' as const;
  }finally{clearTimeout(timer);}
}

export async function probeDatabase(target:DatabaseTarget,dependencies:Dependencies={
  load:loadDatabaseConfig,
  createClient(config,transport){
    const client=createReadOnlyClient(config,transport);
    return {
      connect:()=>client.connect(),query:sql=>client.query(sql),end:()=>client.end(),
      destroy:()=>client.connection.stream.destroy(),
    };
  },
}){
  const started=performance.now();
  let reason='CONFIG_UNAVAILABLE',connectionAttempted=false,began=false,fieldsPresent=0;
  let rollback:Cleanup='NOT_STARTED',close:Cleanup='NOT_STARTED';
  let client:ProbeClient|undefined;
  let transport:Transport|undefined;
  let sqlVerified=false;
  let failureCode:string|undefined;
  try{
    const config=dependencies.load(target);
    if(config.target!==target)throw Error('CONFIG_INVALID');
    fieldsPresent=5;
    transport=selectPostgresTransport(target,config.host);
    client=dependencies.createClient(config,transport);
    reason='CONNECT_FAILED';
    connectionAttempted=true;
    await client.connect();
    reason='BEGIN_FAILED';
    began=true;
    if((await client.query('BEGIN READ ONLY')).command==='BEGIN'){
      reason='SELECT_FAILED';
      reason=verifyProbe(await client.query(probeSql),config,transport);
      sqlVerified=reason==='OK';
    }
  }catch(error){
    if(!connectionAttempted&&error instanceof Error&&configFailures.has(error.message))reason=error.message;
    const code=(error as NodeJS.ErrnoException|null)?.code;
    if(code&&reportedErrors.has(code))failureCode=code;
    if(error instanceof Error&&error.message==='Query read timeout')failureCode='QUERY_TIMEOUT';
    if(error instanceof Error&&error.message==='timeout expired')failureCode='ETIMEDOUT';
  }finally{
    if(client){
      if(began){
        rollback='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')rollback='CONFIRMED';}
        catch{/* The report retains the unconfirmed rollback. */}
      }
      close=await closeProbe(client,dependencies.closeTimeoutMs??2000);
    }
  }
  if(reason==='OK'&&rollback!=='CONFIRMED')reason='ROLLBACK_UNCONFIRMED';
  if(reason==='OK'&&close!=='CONFIRMED')reason='CLOSE_UNCONFIRMED';
  return {target,status:reason==='OK'?'PASS':'FAIL',reason,failureCode,fieldsPresent,transport,connectionAttempted,sqlVerified,rollback,close,
    elapsedMs:Math.round(performance.now()-started)};
}
