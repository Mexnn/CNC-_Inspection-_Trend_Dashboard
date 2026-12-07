import {isIP} from 'node:net';
import process from 'node:process';
import {checkServerIdentity} from 'node:tls';
import {Client,type ClientConfig} from 'pg';
import type {DatabaseTarget} from '../../../../config/database-config.mjs';

type Credentials=Required<Pick<ClientConfig,'host'|'port'|'database'|'user'|'password'>>;
type SessionOptions=Omit<ClientConfig,keyof Credentials|'connectionString'|'ssl'>;
type Transport='literal-loopback'|'factory-private-network'|'verified-dns-tls';

export function selectPostgresTransport(target:DatabaseTarget,host:string):Transport{
  if(host==='127.0.0.1'||host==='::1')return 'literal-loopback';
  const [first,second]=host.split('.').map(Number);
  // The approved existing Factory route uses PostgreSQL password auth on its private LAN.
  if(target==='factory'&&isIP(host)===4&&
    (first===10||(first===172&&second>=16&&second<=31)||(first===192&&second===168)))
    return 'factory-private-network';
  if(!isIP(host)&&host.includes('.')&&!host.endsWith('.'))return 'verified-dns-tls';
  throw Error('POSTGRES_TRANSPORT_REFUSED');
}

export function assertPostgresEnvironment(env:Readonly<NodeJS.ProcessEnv>=process.env){
  if(Object.keys(env).some(key=>/^PG[A-Z_]+$/i.test(key)&&env[key]!==undefined)||
    (env.NODE_TLS_REJECT_UNAUTHORIZED!==undefined&&env.NODE_TLS_REJECT_UNAUTHORIZED!=='1')||
    env.NODE_EXTRA_CA_CERTS!==undefined||env.SSL_CERT_FILE!==undefined||env.SSL_CERT_DIR!==undefined)
    throw Error('POSTGRES_OVERRIDE_REFUSED');
}

export function postgresClientOptions(credentials:Credentials,transport:Transport,session:SessionOptions):ClientConfig{
  assertPostgresEnvironment();
  const {host,port,database,user,password}=credentials;
  return {...session,host,port,database,user,password,
    ssl:transport==='verified-dns-tls'?{
      rejectUnauthorized:true,servername:host,
      checkServerIdentity:(_hostname,cert)=>checkServerIdentity(host,cert),
    }:false};
}

export function createPostgresClient(credentials:Credentials,transport:Transport,session:SessionOptions){
  return new Client(postgresClientOptions(credentials,transport,session));
}
