import {isIP} from 'node:net';
import {assertRuntimeDatabaseIdentity,type DatabaseIdentity,type RuntimeConfig} from './config.js';
import {projectWebsiteConnection} from './website-connection-policy.js';

type SessionIdentity=DatabaseIdentity&{serverAddress:string;port:number;readOnly:string};
type Transaction={
  $executeRawUnsafe(sql:string):Promise<number>;
  $queryRawUnsafe<T>(sql:string):Promise<T>;
};
type Database={
  $transaction<T>(verify:(tx:Transaction)=>Promise<T>,options:{maxWait:number;timeout:number}):Promise<T>;
};
type IdentityConfig=Pick<RuntimeConfig,'databaseUrl'|'expectedDatabaseOwner'|'expectedDatabaseMarker'>;

const identitySQL=`SELECT pg_catalog.current_database() AS db, current_user AS username, session_user AS "sessionLogin",
    pg_catalog.pg_get_userbyid(d.datdba) AS owner, pg_catalog.shobj_description(d.oid,'pg_database') AS marker,
    pg_catalog.host(pg_catalog.inet_server_addr()) AS "serverAddress", pg_catalog.inet_server_port() AS port,
    pg_catalog.current_setting('transaction_read_only') AS "readOnly"
  FROM pg_catalog.pg_database AS d
  WHERE d.datname=pg_catalog.current_database()`;

export async function verifyWebsiteRuntimeDatabase(database:Database,config:IdentityConfig){
  const target=projectWebsiteConnection(config.databaseUrl);
  await database.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '6500ms'");
    const rows=await tx.$queryRawUnsafe<SessionIdentity[]>(identitySQL);
    const [row]=rows;
    if(rows.length!==1||!row||row.readOnly!=='on'||row.port!==target.port||typeof row.serverAddress!=='string'||
      !isIP(row.serverAddress)||(target.transport==='literal-loopback'&&row.serverAddress!==target.host))
      throw Error('WEBSITE_RUNTIME_DATABASE_REFUSED');
    try{assertRuntimeDatabaseIdentity(row,config);}
    catch(error){throw Error('WEBSITE_RUNTIME_DATABASE_REFUSED',{cause:error});}
  },{maxWait:1_000,timeout:7_500});
}
