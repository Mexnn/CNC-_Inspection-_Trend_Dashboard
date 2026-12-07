import {isIP} from 'node:net';
import process from 'node:process';
import {assertPostgresEnvironment} from './postgres-connection.js';

type Env=Readonly<Record<string,string|undefined>>;
const refused=()=>Error('WEBSITE_CONNECTION_TRANSPORT_REFUSED');

/** Single canonical credential. Only literal loopback or explicit DNS-name
 * certificate verification with existing Node trust is supported here.
 * No alternate URLs, client key files, trust-on-first-use or insecure TLS.
 * Transport is not an independent database identity/operation approval.
 */
export function projectWebsiteConnection(databaseUrl:string){
 try{
  const url=new URL(databaseUrl);
  const host=url.hostname.replace(/^\[|\]$/g,'');
  const database=decodeURIComponent(url.pathname.slice(1)),user=decodeURIComponent(url.username),password=decodeURIComponent(url.password);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!host||!url.port||url.hash||
     !database.trim()||!user.trim()||!password||[database,user,password].some(v=>v.includes('\0')))throw refused();
  const seen=new Set<string>();
  for(const [key,value]of url.searchParams){
   if(seen.has(key)||!(key==='schema'&&value==='public'||key==='sslmode'&&['disable','verify-full'].includes(value)))throw refused();
   seen.add(key);
  }
  const loopback=host==='127.0.0.1'||host==='::1';
  const sslmode=url.searchParams.get('sslmode');
  if(loopback){if(sslmode!==null&&sslmode!=='disable')throw refused();}
  else if(isIP(host)||sslmode!=='verify-full'||!host.includes('.')||host.endsWith('.'))throw refused();
  const port=Number(url.port);
  if(!Number.isInteger(port)||port<1||port>65535)throw refused();
  return {host,port,database,user,password,transport:loopback?'literal-loopback' as const:'verified-dns-tls' as const};
 }catch(error){throw Error('WEBSITE_CONNECTION_TRANSPORT_REFUSED',{cause:error});}
}

/** Do not inherit a separate libpq credential/transport/session selection. */
export function assertWebsiteTransportEnvironment(env:Env=process.env){
 try{assertPostgresEnvironment(env);}
 catch(error){throw Error('WEBSITE_CONNECTION_OVERRIDE_REFUSED',{cause:error});}
}
