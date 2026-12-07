import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath,URL} from 'node:url';
import process from 'node:process';
import {promisify} from 'node:util';
import {createServer as createHttpServer,request} from 'node:http';
import {once} from 'node:events';
import {networkInterfaces} from 'node:os';
import * as ingressModule from '../../../../config/website-ingress.mjs';

const {canOpenWebsiteLogin,openWebsiteIngress,selectServerIpv4}=ingressModule;

const execute=promisify(execFile);
const actualLauncher=fileURLToPath(new URL('../../../../config/launcher.mjs',import.meta.url));
async function availablePort(){
  const reservation=createServer();
  await new Promise((resolve,reject)=>{
    reservation.once('error',reject);
    reservation.listen(0,'127.0.0.1',resolve);
  });
  const {port}=reservation.address();
  await new Promise((resolve,reject)=>reservation.close(error=>error?reject(error):resolve()));
  return port;
}

test('Website launcher uses the selected config once and stops before runtime on refusal',async t=>{
  const scratch=await mkdtemp(join(await realpath(tmpdir()),'website-launcher-'));
  t.after(()=>rm(scratch,{recursive:true,force:true}));
  const launcher=join(scratch,'config','launcher.mjs');
  const configModule=join(scratch,'apps','backend','src','config','website-startup.ts');
  const runtime=join(dirname(dirname(configModule)),'server-runtime.ts');
  await mkdir(dirname(launcher),{recursive:true});
  await mkdir(dirname(configModule),{recursive:true});
  await writeFile(join(scratch,'package.json'),'{"type":"module"}');
  await copyFile(actualLauncher,launcher);
  await writeFile(join(dirname(launcher),'website-ingress.mjs'),
    'export const openWebsiteIngress=()=>({close:async()=>{}}); export const canOpenWebsiteLogin=()=>false;');
  await writeFile(configModule,`
    export function prepareWebsiteStartup(lane,args){
      process.stdout.write('PREPARE '+lane+' '+args.join(' ')+'\\n');
      if(args[0]==='--check-config')return {mode:'check'};
      if(process.env.LAUNCH_TEST_DENY==='yes')throw Error('WEBSITE_TARGET_ENROLLMENT_MISMATCH');
      const port=Number(process.env.LAUNCH_TEST_PORT);
      return {mode:'run',env:{selected:port},config:{apiBindHost:'127.0.0.1',port},
        builtWeb:args.includes('--built-web'),syncManagementEnabled:args.includes('--enable-sync-management')};
    }
    export const websiteStartupFailure=error=>error.message;
  `);
  await writeFile(runtime,`
    export function startWebsiteServer(env,config,builtWeb,syncManagementEnabled){
      if(process.env.NODE_ENV!=='production'||!builtWeb||env.selected!==config.port)
        throw Error('Fixture composition mismatch');
      if(!syncManagementEnabled)throw Error('Sync controls were not enabled');
      process.stdout.write('RUNTIME '+config.port+'\\n');
    }
  `);
  let previous=0;
  for(let position=0;position<2;position++){
    let port=await availablePort();
    if(port===previous)port=0;
    previous=port;
    await assert.rejects(execute(process.execPath,[launcher,'website','--no-pause'],{
      env:{...process.env,LAUNCH_TEST_PORT:String(port),LAUNCH_TEST_DENY:'no'},cwd:scratch,windowsHide:true,timeout:5000,
    }),error=>{
      assert.match(error.stderr,/Backend did not start/);
      assert.equal((error.stdout.match(/PREPARE backend --built-web --enable-sync-management/g)??[]).length,1);
      assert.ok(error.stdout.includes('RUNTIME '+port+'\n'));
      assert.doesNotMatch(error.stdout,/Website Login:/);
      return true;
    });
  }
  const {stdout}=await execute(process.execPath,[launcher,'website','--check'],{
    env:{...process.env,LAUNCH_TEST_DENY:'yes'},cwd:scratch,windowsHide:true,timeout:5000,
  });
  assert.match(stdout,/PREPARE backend --check-config/);
  assert.doesNotMatch(stdout,/RUNTIME/);
  await assert.rejects(execute(process.execPath,[launcher,'website','--no-pause'],{
    env:{...process.env,LAUNCH_TEST_DENY:'yes'},cwd:scratch,windowsHide:true,timeout:5000,
  }),error=>error.code===1&&error.stderr.includes('WEBSITE_TARGET_ENROLLMENT_MISMATCH')&&!error.stdout.includes('RUNTIME'));
});

test('selects one usable private IPv4 from an active physical adapter with a gateway', () => {
  const preferred = { InterfaceIndex:3, HardwareInterface:true, Status:'Up', InterfaceType:71, Gateway:true,
    Addresses:[{IPAddress:'10.20.30.40',AddressState:'Preferred',SkipAsSource:false}] };
  const invalid = [
    {...preferred,InterfaceIndex:4,HardwareInterface:false},
    {...preferred,InterfaceIndex:5,Status:'Disconnected'},
    {...preferred,InterfaceIndex:6,Gateway:false},
    {...preferred,InterfaceIndex:7,InterfaceType:131},
    ...['169.254.5.6','203.0.113.2','127.0.0.1'].map(IPAddress=>({
      ...preferred,Addresses:[{...preferred.Addresses[0],IPAddress}],
    })),
    {...preferred,Addresses:[{...preferred.Addresses[0],AddressState:'Tentative'}]},
    {...preferred,Addresses:[{...preferred.Addresses[0],SkipAsSource:true}]},
  ];
  assert.equal(selectServerIpv4([...invalid,preferred]),'10.20.30.40');
  assert.throws(()=>selectServerIpv4(invalid),{message:'WEBSITE_LAN_IPV4_UNAVAILABLE'});
  const second = {...preferred, InterfaceIndex:8, InterfaceType:6,
    Addresses:[{...preferred.Addresses[0],IPAddress:'192.168.0.23'}]};
  assert.throws(()=>selectServerIpv4([preferred,second]),{message:'WEBSITE_LAN_IPV4_AMBIGUOUS'});
  assert.throws(()=>selectServerIpv4([{...preferred,Addresses:[...preferred.Addresses,...second.Addresses]}]),
    {message:'WEBSITE_LAN_IPV4_AMBIGUOUS'});
});

test('approved configured ingress is reused without opening a local proxy', async () => {
  const ingress=await openWebsiteIngress({autoPublicOrigin:false,origin:'https://approved.example'}, {},
    async ()=>'192.168.14.9');
  assert.equal(ingress.origin.href,'https://approved.example/');
  assert.equal(ingress.serverIpv4,'192.168.14.9');
});

test('private IPv4 ingress verifies owned health, built Login and same-origin CSRF', async t => {
  const bind = Object.values(networkInterfaces()).flat().find(x=>x?.family==='IPv4'&&!x.internal&&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(x.address))?.address;
  if (!bind) { t.skip('test host has no private LAN IPv4 to bind'); return; }
  let csrfAllowed = true;
  let received;
  let assetMethod;
  const backend = createHttpServer((req,res) => {
    received = req.headers;
    if (req.url === '/health/live') return res.writeHead(200, {'x-website-instance':'owned'}).end('{}');
    if (req.url === '/') return res.writeHead(200, {'content-type':'text/html'}).end('<script src="/assets/app-hashed.js"></script>');
    if (req.url === '/assets/app-hashed.js') {
      assetMethod = req.method;
      return res.writeHead(200, {'content-type':'text/javascript'}).end('true');
    }
    if (csrfAllowed) return res.writeHead(200, {'set-cookie':'csrf_nonce=test; HttpOnly'}).end('{"csrfToken":"test"}');
    res.writeHead(403).end();
  });
  backend.listen(0,'127.0.0.1');
  await once(backend,'listening');
  t.after(()=>new Promise(resolve=>{backend.close(resolve);backend.closeAllConnections();}));
  const config = {autoPublicOrigin:true,httpProductionApproved:true,apiBindHost:'127.0.0.1',
    trustedProxyIps:['127.0.0.1'],port:backend.address().port};
  const discover = async () => bind;
  const ingress = await openWebsiteIngress(config,{},discover);
  t.after(()=>ingress.close());
  assert.equal(ingress.origin.hostname,bind);
  assert.equal(ingress.serverIpv4,bind);
  const probe = id => canOpenWebsiteLogin(ingress.origin,id,globalThis.AbortSignal.timeout(5000));
  assert.equal(await probe('foreign'),false);
  assert.equal(await probe('owned'),true);
  assert.equal(assetMethod,'HEAD');
  csrfAllowed = false;
  assert.equal(await probe('owned'),false);
  const send = headers => new Promise((resolve,reject)=>{
    request(new URL('/health/live',ingress.origin),{headers},res=>{res.resume();resolve(res.statusCode);})
      .once('error',reject).end();
  });
  assert.equal(await send({host:'unapproved.example'}),400);
  assert.equal(await send({forwarded:'for=192.0.2.1','x-forwarded-proto':'https','x-forwarded-for':'192.0.2.1'}),200);
  assert.equal(received.forwarded,undefined);
  assert.equal(received['x-forwarded-host'],ingress.origin.host);
  assert.equal(received['x-forwarded-proto'],'http');
  assert.equal(received['x-forwarded-for'],bind);
  await assert.rejects(openWebsiteIngress({...config,httpProductionApproved:false},{}),/WEBSITE_INGRESS_REQUIRED/);
  await assert.rejects(openWebsiteIngress(config,{WEB_PORT:ingress.origin.port},discover),{code:'EADDRINUSE'});
});

