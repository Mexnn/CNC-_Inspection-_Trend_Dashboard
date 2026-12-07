import {isIP} from 'node:net';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import process from 'node:process';
import {fileURLToPath,URL} from 'node:url';
import {parseEnv} from 'node:util';

export const databaseTargets=Object.freeze(['factory','central','website']);
export const databaseFields=Object.freeze(['HOST','PORT','NAME','USER','PASSWORD']);
const prefixes=Object.freeze({factory:'FACTORY_DB_',central:'CENTRAL_DB_',website:'WEBSITE_DB_'});
export const databaseKeys=Object.freeze(Object.fromEntries(databaseTargets.map(target=>
  [target,Object.freeze(databaseFields.map(field=>prefixes[target]+field))])));
const targetKeys=new Set(Object.values(databaseKeys).flat());
const conflicts=/^(?:DATABASE_URL|CNC_ENV_FILE|PG[A-Z_]+)$/;
const singleLineQuote={
  '"':/^"(?:[^"\\]|\\.)*"[ \t]*(?:#.*)?$/,
  "'":/^'[^']*'[ \t]*(?:#.*)?$/,
  '\x60':/^\x60[^\x60]*\x60[ \t]*(?:#.*)?$/,
};
const hostname=/^(?=.{1,253}$)[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*\.?$/i;
export const defaultEnvFile=fileURLToPath(new URL('../.env',import.meta.url));
export function readCanonicalDatabaseEnv(){
  const comparable=path=>process.platform==='win32'?path.toLowerCase():path;
  const info=lstatSync(defaultEnvFile);
  if(!info.isFile()||info.isSymbolicLink()||comparable(realpathSync.native(defaultEnvFile))!==comparable(defaultEnvFile))
    throw Error('CONFIG_INVALID');
  return readFileSync(defaultEnvFile,'utf8');
}
function invalid(code,field){return Object.assign(Error(code),{field});}
// Managed runtime supplies its primary-key allowlist; SQL operations read only explicit
// prefixed fields. Neither accepts alternate connection aliases in this format.
export function parsePrefixedSettings(text,allowedKeys,selectedTarget){
  const managed=allowedKeys!==undefined,allowed=new Set(allowedKeys??targetKeys);
  const values=Object.create(null),seen=new Set();
  for(const line of text.split(/\r?\n/)){
    if(/^\s*(?:#.*)?$/.test(line))continue;
    const assignment=/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*(.*)$/.exec(line);
    if(!assignment)throw Error('CONFIG_INVALID');
    const [,key,value]=assignment,upper=key.toUpperCase();
    if(conflicts.test(upper))throw Error('CONFIG_CONFLICT');
    const quote=singleLineQuote[value[0]];
    if(quote&&!quote.test(value))throw Error('CONFIG_INVALID');
    if(managed&&(!allowed.has(key)||/^[ \t]*export[ \t]+/.test(line)))throw Error('CONFIG_INVALID');
    if(!allowed.has(upper))continue;
    if(key!==upper||seen.has(key))throw Error('CONFIG_DUPLICATE');
    seen.add(key);
    if(selectedTarget!==undefined&&!databaseKeys[selectedTarget].includes(key))continue;
    let parsed;
    if(value.startsWith('"')){try{parsed=JSON.parse(value);}catch{/* ordinary dotenv quoting */}}
    if(parsed===undefined){try{parsed=parseEnv(key+'='+value)[key];}catch{throw Error('CONFIG_INVALID');}}
    if(typeof parsed!=='string'||/[\0\r\n]/.test(parsed))throw Error('CONFIG_INVALID');
    values[key]=parsed;
  }
  return values;
}
export function databaseSettings(env,target,allowEmptyPassword=false){
  if(!databaseTargets.includes(target))throw Error('CONFIG_INVALID');
  const keys=databaseKeys[target],list=keys.map(key=>env[key]);
  for(const [i,value] of list.entries()){
    if(typeof value!=='string'||(!value.length&&!(i===4&&allowEmptyPassword)))throw invalid('CONFIG_MISSING',keys[i]);
    if(/[\0\r\n]/.test(value))throw invalid('CONFIG_INVALID',keys[i]);
  }
  const [hostInput,portInput,database,login,password]=list;
  const host=hostInput.replace(/^\[([^\]]+)\]$/,'$1').toLowerCase(),port=Number(portInput);
  if(!isIP(host)&&(!hostname.test(hostInput)||hostInput!==hostInput.trim()))throw invalid('CONFIG_INVALID',keys[0]);
  if(!/^\d{1,5}$/.test(portInput)||port<1||port>65535)throw invalid('CONFIG_INVALID',keys[1]);
  if(!database.trim()||database==='.'||database==='..')throw invalid('CONFIG_INVALID',keys[2]);
  if(!login.trim())throw invalid('CONFIG_INVALID',keys[3]);
  return Object.freeze({target,host,port,database,login,password});
}
export function parseDatabaseConfig(text,target){
  if(!databaseTargets.includes(target))throw Error('CONFIG_INVALID');
  return databaseSettings(parsePrefixedSettings(text,undefined,target),target);
}
export function loadDatabaseConfig(target){
  return parseDatabaseConfig(readCanonicalDatabaseEnv(),target);
}
