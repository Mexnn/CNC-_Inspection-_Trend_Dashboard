import assert from 'node:assert/strict';
import process from 'node:process';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync} from 'node:fs';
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
const hash=b=>createHash('sha256').update(b).digest('hex');
test('approved admin dispatches the selected runtime while caller overrides and dev profiles still refuse',t=>{
 const parent=realpathSync.native(dirname(fileURLToPath(import.meta.url)));
 const scratch=mkdtempSync(join(parent,'.sec518-no-connect-'));
 const mirror=join(scratch,'Code'),file=join(mirror,'.env'),sentinel=join(scratch,'runtime-imported');
 t.after(()=>{assert.equal(dirname(realpathSync.native(scratch)),parent);rmSync(scratch,{recursive:true,force:true});assert.equal(existsSync(scratch),false);});
 mkdirSync(mirror);
 for(const name of copies){const dest=join(mirror,name);mkdirSync(dirname(dest),{recursive:true});copyFileSync(join(code,name),dest);assert.equal(hash(readFileSync(dest)),hash(readFileSync(join(code,name))));}
 for(const lane of ['server','worker'])writeFileSync(join(mirror,'apps/backend/src/'+lane+'-runtime.ts'),
  "import {writeFileSync} from 'node:fs';writeFileSync("+JSON.stringify(sentinel)+",'synthetic runtime dispatch');export const startWebsiteServer=()=>console.log('FIXTURE_RUNTIME');export const startWebsiteWorker=startWebsiteServer;\n",{flag:'wx'});
 return (async()=>{
  const {enrollConfiguration,statePathFor}=await import(pathToFileURL(join(mirror,'config/central-config.mjs')).href);
  const {writePrivateFile}=await import(pathToFileURL(join(mirror,'apps/backend/scripts/local-config.mjs')).href);
  const passwordFile=join(scratch,'fixture-login.txt');writePrivateFile(passwordFile,'fixture-login-only');
  const password='SEC518_SYNTHETIC_DB_PASSWORD_NOT_FOR_OUTPUT';
  const primary={WEBSITE_DB_HOST:'127.0.0.1',WEBSITE_DB_PORT:'60438',WEBSITE_DB_NAME:'sec518_fixture',
   WEBSITE_DB_USER:'cnc_mock_admin',WEBSITE_DB_PASSWORD:password,
   FACTORY_DB_HOST:'',FACTORY_DB_PORT:'',FACTORY_DB_NAME:'',FACTORY_DB_USER:'',FACTORY_DB_PASSWORD:'',
   FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'};
  writePrivateFile(file,Object.entries(primary).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n');
  enrollConfiguration(file,{owner:'fixture_owner',marker:'sec518:fixture-only',passwordFile});
  const statePath=statePathFor(file),baseEnv=readFileSync(file),baseState=readFileSync(statePath);
  const entries=[
   ['apps/backend/src/server.ts',['--built-web']],
   ['apps/backend/src/worker.ts',[]],
  ];
  const fake='CALLER_SUPPLIED_APPROVAL_NOT_AUTHORITY';
  const run=([entry,args],extra,reason)=>{
   if(existsSync(sentinel))rmSync(sentinel);
   const r=spawnSync(process.execPath,['--import',import.meta.resolve('tsx'),join(mirror,entry),...args],
    {cwd:scratch,env:{...safeEnv,...extra},encoding:'utf8',timeout:16000,windowsHide:true,maxBuffer:65536});
   const out=(r.stdout??'')+(r.stderr??'');
   assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.status,reason?1:0);
   if(reason){
    assert.ok(out.includes('['+reason+']'),entry+' did not report expected masked refusal');
    assert.match(out,/canonical Code\/.env/);
   }else assert.match(out,/FIXTURE_RUNTIME/);
   assert.ok(!out.includes(password)&&!out.includes(passwordFile)&&!out.includes(fake));
   assert.equal(existsSync(sentinel),!reason);
  };
  for(const entry of entries){
   run(entry,{WEBSITE_PRIVILEGED_APPROVAL:fake});
   run(entry,{WEBSITE_DB_USER:'unapproved_login',WEBSITE_PRIVILEGED_APPROVAL:fake},'WEBSITE_CONFIG_OVERRIDE_CONFLICT');
  }
  run(entries[0],{NODE_ENV:'development'},'WEBSITE_PROFILE_REFUSED');
  run(entries[1],{WEBSITE_DB_ALLOW_LOCAL_ADMIN:'true'},'WEBSITE_ADMIN_EXCEPTION_REFUSED');
  assert.deepEqual(readFileSync(file),baseEnv);assert.deepEqual(readFileSync(statePath),baseState);
 })();
});
