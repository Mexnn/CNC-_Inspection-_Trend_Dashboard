import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import console from 'node:console';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { freemem, totalmem, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const folder=dirname(fileURLToPath(import.meta.url));
const mode=process.argv[2];
assert.ok(mode===undefined||mode==='--red'||mode==='--recovery'||mode==='--recovery-only'||mode==='--integrated'||mode==='--restore'||mode==='--audit-budget'||mode==='--recurring-runtime'||mode==='--recurring-browser');
const nonce=randomBytes(8).toString('hex');
const password=randomBytes(32).toString('hex');
const user='phase03_fixture_admin';
const database='phase03_fixture_'+nonce;
const tempRoot=realpathSync(tmpdir());
const dir=mkdtempSync(join(tempRoot,'ireporter-sec308-'));
const data=join(dir,'data');
const marker=join(dir,'sec308-owner');
writeFileSync(marker,nonce);
const passwordFile=join(dir,'bootstrap.txt');
writeFileSync(passwordFile,password+'\n',{mode:0o600});
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(PG|POSTGRES)/i.test(key)));
const binary=(name)=>process.platform==='win32'?name+'.exe':name;
const enough=()=>freemem()>=2**30&&1-freemem()/totalmem()<=0.92;
let port, launched=false;

async function command(exe,args,{input,output=false,cleanup=false,psql=false,quiet=false}={}){
  if(!cleanup&&!enough())throw Error('PHASE03_RESOURCE_GUARD_BEFORE_COMMAND');
  return await new Promise((resolve,reject)=>{
    const child=spawn(binary(exe),args,{windowsHide:true,env:psql?{...environment,PGPASSWORD:password}:environment,
      stdio:quiet?'ignore':['pipe','pipe','pipe']});
    let stdout='',stderr='',stopped=false;
    child.stdout?.setEncoding('utf8').on('data',chunk=>{stdout+=chunk;});
    child.stderr?.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
    child.stdin?.on('error',()=>{});
    child.stdin?.end(input);
    const guard=setInterval(()=>{if(!cleanup&&!enough()){stopped=true;child.kill();}},500);
    const timeout=setTimeout(()=>{stopped=true;child.kill();},90000);
    child.once('error',error=>{clearInterval(guard);clearTimeout(timeout);reject(error);});
    child.once('close',code=>{
      clearInterval(guard);
      clearTimeout(timeout);
      if(stopped||code!==0)reject(Error(exe+' exit '+code+': '+stderr.trim()+' '+stdout.trim()));
      else {if(output){process.stdout.write(stdout);process.stderr.write(stderr);} resolve(stdout);}
    });
  });
}
function sql(db,args,options={}){
  return command('psql',['-X','-w','-h','127.0.0.1','-p',String(port),'-U',user,'-d',db,'-v','ON_ERROR_STOP=1',...args],
    {...options,psql:true});
}
const inFixture=async(name)=>await sql(database,['-v','fixture_nonce='+nonce,'-f',join(folder,name)],{output:true});
const reserve=async()=>await new Promise((resolve,reject)=>{
  const socket=createServer();
  socket.once('error',reject);
  socket.listen({host:'127.0.0.1',port:0,exclusive:true},()=>{
    const {port}=socket.address();
    socket.close(error=>error?reject(error):resolve(port));
  });
});

async function concurrentFence(){
  const make=()=>new pg.Client({host:'127.0.0.1',port,database,user,password,ssl:false,
    connectionTimeoutMillis:2500,statement_timeout:5000});
  const a=make(), b=make();
  const idA='00000000-0000-0000-0000-000000003001';
  const idB='00000000-0000-0000-0000-000000003002';
  const idC='00000000-0000-0000-0000-000000003003';
  const claim='SELECT factory_v2.claim_sync(1,\'arm\',$1,\'incremental\',$2) AS fence';
  try{
    if(!enough())throw Error('PHASE03_RESOURCE_GUARD_BEFORE_CONCURRENCY');
    await Promise.all([a.connect(),b.connect()]);
    await Promise.all([a.query('SET ROLE phase03_sync'),b.query('SET ROLE phase03_sync')]);
    await a.query('BEGIN');
    await a.query(claim,[idA,60]);
    await assert.rejects(b.query(claim,[idB,60]),{code:'55P03'});
    await a.query('ROLLBACK');
    await b.query(claim,[idB,1]);
    await assert.rejects(a.query(claim,[idA,60]),/LEASE_HELD/);
    await b.query('SELECT pg_sleep(1.1)');
    const {rows:[head]}=await a.query(claim,[idC,60]);
    assert.equal(head.fence,'2');
    await assert.rejects(b.query("SELECT factory_v2.fail_sync(1,'arm',$1,1,'invalid-batch')",[idB]),/STALE_FENCE/);
    const {rows:[abandoned]}=await b.query('SELECT status,error_class FROM factory_v2.sync_run WHERE run_id=$1',[idB]);
    assert.deepEqual(abandoned,{status:'failed',error_class:'lease-expired'});
    await a.query("SELECT factory_v2.fail_sync(1,'arm',$1,2,'unavailable')",[idC]);
    const {rows:[checkpoint]}=await b.query("SELECT checkpoint_revision,active_run,retry_count FROM factory_v2.sync_checkpoint WHERE source_id=1 AND station='arm'");
    assert.deepEqual(checkpoint,{checkpoint_revision:'0',active_run:null,retry_count:2});
    console.log('PASS: concurrent worker lock; expired lease takeover; stale fence rejected; retry count and checkpoint preserved');
  }finally{
    await Promise.allSettled([a.end(),b.end()]);
  }
}

try {
  port=await reserve();
  assert.notEqual(port,55438);
  await command('initdb',['-D',data,'-U',user,'--pwfile='+passwordFile,'--auth=scram-sha-256',
    '--no-locale','--encoding=UTF8']);
  rmSync(passwordFile);
  launched=true;
  await command('pg_ctl',['-D',data,'-l',join(dir,'server.log'),'-w','-t','15','-o',
    '-p '+port+' -c listen_addresses=127.0.0.1 -c shared_buffers=64MB -c max_connections='+ (mode==='--integrated'?24:12) +' -c statement_timeout=30000 -c jit=off','start'],{quiet:true});
  const identity=(await sql('postgres',['-Atc',`SELECT current_database(),session_user,host(inet_server_addr()),
    inet_server_port(),current_setting('data_directory'),(pg_control_system()).system_identifier`])).trim().split('|');
  const control=await command('pg_controldata',[data]);
  const cluster=/Database system identifier:\s*(\d+)/.exec(control)?.[1];
  assert.ok(cluster);
  assert.deepEqual(identity.slice(0,4),['postgres',user,'127.0.0.1',String(port)]);
  assert.equal(resolve(identity[4]).toLowerCase(),resolve(data).toLowerCase());
  assert.equal(identity[5],cluster);
  await sql('postgres',['-c','CREATE DATABASE '+database]);
  await sql(database,[],{input:`
    COMMENT ON DATABASE ${database} IS 'isolated-phase03:${nonce}';
    CREATE ROLE phase03_migrator NOLOGIN;
    CREATE ROLE phase03_sync NOLOGIN;
    CREATE ROLE phase03_api NOLOGIN;
    CREATE ROLE phase03_reader NOLOGIN;
    GRANT CREATE ON DATABASE ${database} TO phase03_migrator;
    CREATE SCHEMA dashboard_factory;
    CREATE TABLE dashboard_factory.capture(singleton boolean PRIMARY KEY);
    CREATE TABLE dashboard_factory.inspection(station text, original_id integer, PRIMARY KEY(station,original_id));
    INSERT INTO dashboard_factory.capture VALUES(true);
    INSERT INTO dashboard_factory.inspection VALUES('center',1),('arm',2),('boom',3);
  `});
  console.log(JSON.stringify({fixtureIdentity:'PASS',database,port,cluster,host:'127.0.0.1',synthetic:true}));
  if(mode==='--red'){
    await assert.rejects(inFixture('validate.sql'),/relation "factory_v2\.source_system" does not exist/);
    console.log('RED: candidate objects absent in baseline fixture');
  }else if(mode==='--restore'){
    const {verifyRestore}=await import('./restore-qa.mjs');
    await verifyRestore({admin:{host:'127.0.0.1',port,user,password,ssl:false,connectionTimeoutMillis:2500,
      statement_timeout:15000},database,nonce,dir,cluster,command,sql});
  }else if(mode==='--integrated'||mode==='--audit-budget'||mode==='--recurring-runtime'||mode==='--recurring-browser'){
    await inFixture('up.sql');
    const sourceDatabase='synthetic_source_'+nonce;
    await sql('postgres',['-c','CREATE DATABASE '+sourceDatabase]);
    const {verifyIntegration}=await import('./integration-fixture.mjs');
    await verifyIntegration({
      admin:{host:'127.0.0.1',port,user,password,ssl:false,connectionTimeoutMillis:2500,statement_timeout:8000},
      database,sourceDatabase,nonce,dir,auditBudgetOnly:mode==='--audit-budget',recurringRuntimeOnly:mode==='--recurring-runtime'||mode==='--recurring-browser',browserOnly:mode==='--recurring-browser',
    });
  }else{
    await assert.rejects(sql(database,['-v','fixture_nonce=incorrect','-f',join(folder,'up.sql')]),/PHASE03_FIXTURE_IDENTITY_REQUIRED/);
    console.log('PASS: migration rejects a mismatched fixture marker');
    await inFixture('up.sql');
    await inFixture('down.sql');
    const empty=await sql(database,['-Atc',"SELECT to_regnamespace('factory_v2') IS NULL AND (SELECT count(*) FROM dashboard_factory.inspection)=3"]);
    assert.equal(empty.trim(),'t');
    console.log('PASS: empty down removes candidate only; legacy sentinel unchanged');
    await inFixture('up.sql');
    await inFixture('validate.sql');
    await concurrentFence();
    await inFixture('catalog.sql');
    // Recovery-only is a separate focused suite; default full performance is unchanged.
    if(mode!=='--recovery-only')await inFixture('performance.sql');
    if(mode==='--recovery'||mode==='--recovery-only'){
      const {verifyRecovery}=await import('./recovery-fixture.mjs');
      const client=new pg.Client({host:'127.0.0.1',port,database,user,password,ssl:false,connectionTimeoutMillis:2500,statement_timeout:5000});
      try{await client.connect();await verifyRecovery({client,database,nonce});}
      finally{await client.end();}
    }
    await assert.rejects(inFixture('down.sql'),/PHASE03_ROLLBACK_REQUIRES_EMPTY_SCHEMA/);
    console.log('PASS: populated rollback refused');
  }
}finally{
  if(launched){
    await command('pg_ctl',['-D',data,'-w','-t','15','-m','fast','stop'],{cleanup:true});
  }
  const checked=realpathSync(dir);
  const rel=relative(tempRoot,checked);
  assert.ok(rel===basename(checked)&&!isAbsolute(rel)&&rel.startsWith('ireporter-sec308-'));
  assert.equal(readFileSync(marker,'utf8'),nonce);
  rmSync(checked,{recursive:true,force:false});
}
