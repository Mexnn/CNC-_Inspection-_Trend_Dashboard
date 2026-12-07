import assert from 'node:assert/strict';
import process from 'node:process';
import {Buffer} from 'node:buffer';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,rmSync,renameSync,realpathSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const code=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const copies=['config/central-config.mjs','config/central-config.d.mts','config/database-config.mjs','config/launcher.mjs',
 'apps/backend/package.json','apps/backend/scripts/local-config.mjs','apps/backend/src/config/config.ts',
 'apps/backend/src/config/bind-host.ts','apps/backend/src/config/load-env.ts','apps/backend/src/config/website-startup.ts',
 'apps/backend/src/config/postgres-connection.ts','apps/backend/src/config/website-connection-policy.ts','apps/backend/src/server.ts','apps/backend/src/worker.ts'];
const safeEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
 /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|SYSTEMDRIVE)$/i.test(key)));
const entries=[
 {name:'Launcher Backend',file:'config/launcher.mjs',args:['backend','--check']},
 {name:'Launcher Website',file:'config/launcher.mjs',args:['website','--check']},
 {name:'Launcher Worker',file:'config/launcher.mjs',args:['worker','--check']},
 {name:'Backend CLI',file:'apps/backend/src/server.ts',args:['--check-config']},
 {name:'Worker CLI',file:'apps/backend/src/worker.ts',args:['--check-config']},
];
const primary={WEBSITE_DB_HOST:'127.0.0.1',WEBSITE_DB_PORT:'60427',WEBSITE_DB_NAME:'sec517_no_connect_fixture',
 WEBSITE_DB_USER:'sec517_fixture_runtime',WEBSITE_DB_PASSWORD:'ONLY_SYNTHETIC_SECRET_DO_NOT_PRINT',
 FACTORY_DB_HOST:'',FACTORY_DB_PORT:'',FACTORY_DB_NAME:'',FACTORY_DB_USER:'',FACTORY_DB_PASSWORD:'',
 FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'};
const encode=obj=>Object.entries(obj).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n';
const hash=b=>createHash('sha256').update(b).digest('hex');

test('normal Website entrypoints are production-only and fail closed before runtime modules',async t=>{
 const parent=realpathSync.native(dirname(fileURLToPath(import.meta.url)));
 const scratch=mkdtempSync(join(parent,'.sec517-no-connect-'));
 const mirror=join(scratch,'Code'),file=join(mirror,'.env'),sentinel=join(scratch,'runtime-imported');
 t.after(()=>{assert.equal(dirname(realpathSync.native(scratch)),parent);rmSync(scratch,{recursive:true,force:true});assert.equal(existsSync(scratch),false);});
 mkdirSync(mirror);
 for(const name of copies){const dest=join(mirror,name);mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(code,name),dest);assert.equal(hash(readFileSync(dest)),hash(readFileSync(join(code,name))));}
 // Only exact config/CLI sources are copied. Runtime and database libraries
 // cannot be invoked by the child: these markers prove any attempted dispatch.
 for(const lane of ['server','worker'])writeFileSync(join(mirror,'apps/backend/src/'+lane+'-runtime.ts'),
  "import {writeFileSync} from 'node:fs';writeFileSync("+JSON.stringify(sentinel)+",'synthetic runtime dispatch');export const startWebsiteServer=()=>console.log('FIXTURE_RUNTIME');export const startWebsiteWorker=startWebsiteServer;\n",{flag:'wx'});
 const {enrollConfiguration,approveWebsiteTarget,statePathFor,migrateConfiguration}=await import(pathToFileURL(join(mirror,'config/central-config.mjs')).href);
 const {writePrivateFile}=await import(pathToFileURL(join(mirror,'apps/backend/scripts/local-config.mjs')).href);
 const passwordFile=join(scratch,'fixture-login.txt');writePrivateFile(passwordFile,'fixture-login-only');
 writePrivateFile(file,encode(primary));enrollConfiguration(file,{owner:'sec517_fixture_owner',marker:'sec517:fixture-only',passwordFile});
 const statePath=statePathFor(file),baseEnv=readFileSync(file),baseState=readFileSync(statePath);
 const run=(entry,extra={},args=entry.args,reason,expectRuntime=false)=>{
  if(existsSync(sentinel))rmSync(sentinel);
  const r=spawnSync(process.execPath,['--import',import.meta.resolve('tsx'),join(mirror,entry.file),...args],
   {cwd:scratch,env:{...safeEnv,...extra},encoding:'utf8',timeout:12000,windowsHide:true,maxBuffer:65536});
  const out=(r.stdout??'')+(r.stderr??'');
  assert.equal(r.error,undefined,entry.name+' child error');assert.equal(r.signal,null,entry.name+' signal');
  assert.ok(!out.includes(primary.WEBSITE_DB_PASSWORD)&&!out.includes(passwordFile),'secret or private path printed');
  assert.equal(existsSync(sentinel),expectRuntime,'normal runtime dispatch did not match the expected path');
  if(reason){assert.equal(r.status,1,entry.name+' expected refusal: '+out);assert.ok(out.includes('['+reason+']'),entry.name+' incorrect reason: '+out);assert.match(out,/canonical Code\/.env/);}
  else{assert.equal(r.status,0,entry.name+' expected acceptance: '+out);assert.match(out,expectRuntime?/FIXTURE_RUNTIME/:/No (?:service or database|database or service) opened/);}
 };
 const restore=()=>{writeFileSync(file,baseEnv);writeFileSync(statePath,baseState);};
 await t.test('canonical managed configuration dispatches the selected non-admin runtime only in start mode',()=>{
  for(const entry of entries)run(entry);
  run(entries[3],{NODE_ENV:'production',CNC_ENV_FILE:file,WEBSITE_DB_ALLOW_LOCAL_ADMIN:'false'});
  run(entries[3],{},['--built-web'],undefined,true);
  run(entries[4],{},[],undefined,true);
  assert.deepEqual(readFileSync(file),baseEnv);assert.deepEqual(readFileSync(statePath),baseState);
 });
 await t.test('legacy fixture/dev flags and test profile cannot select another runtime',()=>{
  run(entries[3],{},['--synthetic-source-id=1'],'WEBSITE_START_OPTION_REFUSED');
  run(entries[3],{},['--factory-fixture-source-id=1'],'WEBSITE_START_OPTION_REFUSED');
  run(entries[4],{},['--dev'],'WEBSITE_START_OPTION_REFUSED');
  run(entries[0],{},['backend','--dev'],'WEBSITE_START_OPTION_REFUSED');
  run(entries[3],{NODE_ENV:'development'},['--built-web'],'WEBSITE_PROFILE_REFUSED');
  run(entries[4],{NODE_ENV:'test'},[],'WEBSITE_PROFILE_REFUSED');
  run(entries[1],{NODE_ENV:'development'},undefined,'WEBSITE_PROFILE_REFUSED');
 });
 await t.test('retired admin switch refuses from process and canonical file even before normal runtime dispatch',()=>{
  for(const entry of [entries[0],entries[3],entries[4]])run(entry,{WEBSITE_DB_ALLOW_LOCAL_ADMIN:'true'},undefined,'WEBSITE_ADMIN_EXCEPTION_REFUSED');
  writeFileSync(file,Buffer.concat([baseEnv,Buffer.from('\nWEBSITE_DB_ALLOW_LOCAL_ADMIN=true\n')]));
  try{run(entries[3],{},['--built-web'],'WEBSITE_ADMIN_EXCEPTION_REFUSED');run(entries[4],{},[],'WEBSITE_ADMIN_EXCEPTION_REFUSED');}finally{restore();}
 });
 await t.test('alternate paths, missing config, legacy-only config and missing private state cannot fall back',()=>{
  const alternate=join(scratch,'alternate.env');writePrivateFile(alternate,baseEnv);
  run(entries[3],{CNC_ENV_FILE:alternate},['--built-web'],'WEBSITE_CONFIG_PATH_REFUSED');
  run(entries[4],{CNC_ENV_FILE:'alternate.env'},[],'WEBSITE_CONFIG_PATH_REFUSED');
  const saved=file+'.saved';renameSync(file,saved);
  try{run(entries[3],{},['--built-web'],'WEBSITE_CONFIG_FILE_INVALID');run(entries[4],{CNC_ENV_FILE:alternate},[],'WEBSITE_CONFIG_PATH_REFUSED');}
  finally{renameSync(saved,file);}
  writeFileSync(file,'DATABASE_URL=postgresql://legacy:fixture@127.0.0.1:60427/fixture\n');
  try{run(entries[0],{},undefined,'WEBSITE_MANAGED_CONFIG_REQUIRED');}finally{restore();}
  const savedState=statePath+'.saved';renameSync(statePath,savedState);
  try{run(entries[4],{},[],'WEBSITE_PRIVATE_STATE_INVALID');}finally{renameSync(savedState,statePath);}
 });
 await t.test('stale target enrollment, protected override and Sync-on refuse before runtime',()=>{
  writeFileSync(file,baseEnv.toString('utf8').replace('60427','60428'));
  try{run(entries[3],{},['--built-web'],'WEBSITE_TARGET_ENROLLMENT_MISMATCH');run(entries[4],{},[],'WEBSITE_TARGET_ENROLLMENT_MISMATCH');}
  finally{restore();}
  run(entries[4],{DATABASE_URL:'postgresql://different:fixture@127.0.0.1:60429/fixture'},[],'WEBSITE_CONFIG_OVERRIDE_CONFLICT');
  run(entries[3],{CNC_MANAGED_CONFIG_FINGERPRINT:'f'.repeat(64)},['--built-web'],'WEBSITE_CONFIG_CHANGED_DURING_STARTUP');
  writeFileSync(file,baseEnv.toString('utf8').replace('FACTORY_SYNC_ENABLED="false"','FACTORY_SYNC_ENABLED="true"'));
  try{run(entries[0],{},undefined,'WEBSITE_SYNC_MUST_REMAIN_OFF');}finally{restore();}
 });
 await t.test('an enrolled administrator or database owner dispatches Backend and Worker',()=>{
  for(const user of ['cnc_mock_admin','sec517_fixture_owner']){
   writeFileSync(file,encode({...primary,WEBSITE_DB_USER:user}));
   approveWebsiteTarget(file,{owner:'sec517_fixture_owner',marker:'sec517:fixture-only'});
   try{run(entries[3],{},['--built-web'],undefined,true);run(entries[4],{},[],undefined,true);}
   finally{restore();}
  }
 });
 await t.test('the retired version-1 development marker remains metadata during production dispatch',()=>{
  const legacy=join(scratch,'legacy.env');writePrivateFile(legacy,encode({
   DATABASE_URL:'postgresql://fixture:synthetic@127.0.0.1:60427/fixture',
   DB_EXPECTED_OWNER:'sec517_fixture_owner',DB_EXPECTED_MARKER:'sec517:fixture-only',
   JWT_ACCESS_SECRET:'a'.repeat(64),CSRF_SIGNING_SECRET:'b'.repeat(64),JWT_ISSUER:'fixture',JWT_AUDIENCE:'fixture',
   SHARED_LOGIN_PASSWORD_FILE:passwordFile,NODE_ENV:'development',FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'
  }));
  migrateConfiguration(legacy);
  const migratedEnv=readFileSync(legacy),migratedState=readFileSync(statePathFor(legacy));
  writeFileSync(file,migratedEnv);writeFileSync(statePath,migratedState);
  try{
   run(entries[3],{},['--built-web'],undefined,true);
   run(entries[4],{},[],undefined,true);
   assert.deepEqual(readFileSync(file),migratedEnv);
   assert.deepEqual(readFileSync(statePath),migratedState);
  }
  finally{restore();}
 });
 assert.deepEqual(readFileSync(file),baseEnv);assert.deepEqual(readFileSync(statePath),baseState);
});
