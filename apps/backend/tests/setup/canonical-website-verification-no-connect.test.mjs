import assert from 'node:assert/strict';
import process from 'node:process';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const code=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const files=['config/central-config.mjs','config/central-config.d.mts','config/database-config.mjs','config/launcher.mjs',
 'apps/backend/package.json','apps/backend/scripts/local-config.mjs','apps/backend/src/config/config.ts',
 'apps/backend/src/config/bind-host.ts','apps/backend/src/config/load-env.ts','apps/backend/src/config/website-startup.ts',
 'apps/backend/src/config/postgres-connection.ts',
 'apps/backend/src/config/website-connection-policy.ts',
 'apps/backend/src/config/website-connection-verification.ts','apps/backend/src/server.ts','apps/backend/src/worker.ts'];
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
 /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|SYSTEMDRIVE)$/i.test(key)));
const sha=b=>createHash('sha256').update(b).digest('hex');
test('canonical single-account actual CLI A to B, no provider, no real pg or service',async t=>{
 const parent=realpathSync.native(dirname(fileURLToPath(import.meta.url))),scratch=mkdtempSync(join(parent,'.sec521-no-connect-'));
 t.after(()=>{assert.equal(dirname(realpathSync.native(scratch)),parent);rmSync(scratch,{recursive:true,force:true});assert.equal(existsSync(scratch),false);});
 const root=join(scratch,'Code'),file=join(root,'.env'),trace=join(scratch,'fixture-transport.json'),runtime=join(scratch,'runtime-imported');
 for(const name of files){const dest=join(root,name);mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(code,name),dest);assert.equal(sha(readFileSync(dest)),sha(readFileSync(join(code,name))));}
 for(const lane of ['server','worker'])writeFileSync(join(root,'apps/backend/src/'+lane+'-runtime.ts'),
  "import {writeFileSync} from 'node:fs';writeFileSync("+JSON.stringify(runtime)+",'synthetic runtime dispatch');export const startWebsiteServer=()=>console.log('FIXTURE_RUNTIME');export const startWebsiteWorker=startWebsiteServer;");
 // Replace pg inside the isolated mirror, before any CLI is invoked. This is
 // a transport double only, not a provider or production enrollment proof.
 const pg=join(root,'node_modules','pg');mkdirSync(pg,{recursive:true});
 writeFileSync(join(pg,'package.json'),JSON.stringify({name:'pg',type:'module',exports:'./index.js'}));
 writeFileSync(join(pg,'index.js'),`import assert from 'node:assert/strict';
 import {writeFileSync} from 'node:fs';
 export class Client{
 constructor(options){this.o=options;this.calls=[];assert.equal(options.host,'127.0.0.1');assert.equal(options.user,'cnc_mock_admin');
 assert.equal(options.password,'sec521-synthetic-only');assert.equal(options.ssl,false);assert.match(options.options,/default_transaction_read_only=on/);
 assert.equal(options.connectionTimeoutMillis,3500);}
 async connect(){this.calls.push('connect');}
 async query(sql){this.calls.push(sql);
 if(sql.includes('pg_control_system()')){
 const a=this.o.port===60451;assert.equal(this.o.database,a?'sec521_a':'sec521_b');
 return {rows:[{serverAddress:'127.0.0.1',port:this.o.port,database:this.o.database,owner:a?'fixture_owner_a':'fixture_owner_b',
 marker:a?'fixture-a':'fixture-b',oid:a?'19001':'19002',cluster:a?'9007199254740992':'9007199254740993',
 sessionLogin:this.o.user,currentRole:this.o.user,canLogin:true,superuser:true,createDb:true,createRole:true,
 replication:false,bypassRls:true,createSchema:true,createPublic:true,readOnly:'on'}]};}
 if(sql.includes('FROM pg_catalog.pg_class'))return {rows:['users','user_sessions','user_import_batches','user_import_errors','activity_logs','system_error_logs'].map(name=>({schema:'fixture_schema',name,kind:'r'}))};
 assert.ok(sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'||sql.startsWith('SET LOCAL')||sql==='ROLLBACK');
 return {rows:[]};}
 async end(){assert.equal(this.calls.at(-1),'ROLLBACK');writeFileSync(${JSON.stringify(trace)},JSON.stringify({port:this.o.port,readOnly:this.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'),rolledBack:true,closed:true,calls:this.calls.length}));}
 }`);
 const {enrollConfiguration,approveWebsiteTarget,statePathFor}=await import(pathToFileURL(join(root,'config/central-config.mjs')).href);
 const {writePrivateFile}=await import(pathToFileURL(join(root,'apps/backend/scripts/local-config.mjs')).href);
 const passwordFile=join(scratch,'fixture-web-login.txt');writePrivateFile(passwordFile,'fixture-web-login');
 const base={WEBSITE_DB_HOST:'127.0.0.1',WEBSITE_DB_PORT:'60451',WEBSITE_DB_NAME:'sec521_a',WEBSITE_DB_USER:'cnc_mock_admin',
  WEBSITE_DB_PASSWORD:'sec521-synthetic-only',FACTORY_DB_HOST:'',FACTORY_DB_PORT:'',FACTORY_DB_NAME:'',FACTORY_DB_USER:'',FACTORY_DB_PASSWORD:'',
  FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'};
 const encode=obj=>Object.entries(obj).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n';
 writePrivateFile(file,encode(base));enrollConfiguration(file,{owner:'fixture_owner_a',marker:'fixture-a',passwordFile});
 const aEnv=readFileSync(file),aState=readFileSync(statePathFor(file));
 const invoke=(entry,args,expected,exit,extra={},dispatch=false)=>{
  if(existsSync(trace))rmSync(trace);
  if(existsSync(runtime))rmSync(runtime);
  const r=spawnSync(process.execPath,['--import',import.meta.resolve('tsx'),join(root,entry),...args],
    {cwd:scratch,env:{...cleanEnv,...extra},encoding:'utf8',timeout:16000,windowsHide:true,maxBuffer:65536});
  const out=(r.stdout??'')+(r.stderr??'');
  assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.status,exit);assert.ok(out.includes(expected),out);
  for(const value of ['sec521-synthetic-only','cnc_mock_admin','fixture_owner_a','fixture_owner_b','fixture-a','fixture-b',passwordFile])assert.ok(!out.includes(value));
  assert.equal(existsSync(runtime),dispatch);
  return existsSync(trace)?JSON.parse(readFileSync(trace,'utf8')):undefined;
 };
 const backend='apps/backend/src/server.ts',worker='apps/backend/src/worker.ts',launcher='config/launcher.mjs';
 for(const [entry,args]of [[backend,['--check-config']],[worker,['--check-config']],[launcher,['website','--check']]])
  assert.equal(invoke(entry,args,'admission HOLD',0),undefined);
 assert.deepEqual(invoke(backend,['--verify-website'],'CONFIG_MATCH_ONLY',1),{port:60451,readOnly:true,rolledBack:true,closed:true,calls:7});
 assert.equal(invoke(backend,['--built-web'],'FIXTURE_RUNTIME',0,{},true),undefined);
 writeFileSync(file,encode({...base,WEBSITE_DB_PORT:'60452',WEBSITE_DB_NAME:'sec521_b'}));
 assert.equal(invoke(backend,['--check-config'],'[WEBSITE_TARGET_ENROLLMENT_MISMATCH]',1),undefined);
 approveWebsiteTarget(file,{owner:'fixture_owner_b',marker:'fixture-b'});
 const bEnv=readFileSync(file),bState=readFileSync(statePathFor(file));
 assert.deepEqual(invoke(worker,['--verify-website'],'CONFIG_MATCH_ONLY',1),{port:60452,readOnly:true,rolledBack:true,closed:true,calls:7});
 assert.deepEqual(invoke(launcher,['website','--verify'],'CONFIG_MATCH_ONLY',1),{port:60452,readOnly:true,rolledBack:true,closed:true,calls:7});
 assert.equal(invoke(worker,[],'FIXTURE_RUNTIME',0,{},true),undefined);
 assert.equal(invoke(backend,['--verify-website'],'[WEBSITE_PROFILE_REFUSED]',1,{NODE_ENV:'development'}),undefined);
 assert.equal(invoke(backend,['--verify-website'],'[WEBSITE_CONNECTION_OVERRIDE_REFUSED]',1,{PGHOST:'other'}),undefined);
 assert.equal(invoke(backend,['--verify-website'],'[WEBSITE_ADMIN_EXCEPTION_REFUSED]',1,{WEBSITE_DB_ALLOW_LOCAL_ADMIN:'true'}),undefined);
 writeFileSync(file,encode({...base,WEBSITE_DB_PORT:'60452',WEBSITE_DB_NAME:'sec521_b',FACTORY_SYNC_ENABLED:'true'}));
 try{assert.equal(invoke(worker,['--verify-website'],'[WEBSITE_SYNC_MUST_REMAIN_OFF]',1),undefined);}
 finally{writeFileSync(file,bEnv);}
 writeFileSync(file,'DATABASE_URL=postgresql://legacy:synthetic@127.0.0.1:60452/legacy_fixture\n');
 try{assert.equal(invoke(backend,['--verify-website'],'[WEBSITE_MANAGED_CONFIG_REQUIRED]',1),undefined);}
 finally{writeFileSync(file,bEnv);}
 assert.equal(invoke(backend,['--dev'],'[WEBSITE_START_OPTION_REFUSED]',1),undefined);
 assert.equal(invoke(backend,['--verify-website','--built-web'],'[WEBSITE_START_OPTION_REFUSED]',1),undefined);
 assert.deepEqual(readFileSync(file),bEnv);assert.deepEqual(readFileSync(statePathFor(file)),bState);
 assert.notDeepEqual(aEnv,bEnv);assert.notDeepEqual(aState,bState);
});
