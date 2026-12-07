import assert from 'node:assert/strict';
import { it } from 'node:test';
import { assertRuntimeDatabaseIdentity, validateConfig } from '../../src/config/config.js';
import { verifyWebsiteRuntimeDatabase } from '../../src/config/website-runtime-database.js';

it('startup verifies the configured administrator identity in one bounded read-only transaction',async()=>{
  const config={databaseUrl:'postgresql://postgres:synthetic@127.0.0.1:60451/website',
    expectedDatabaseOwner:'postgres',expectedDatabaseMarker:'fixture:website'};
  const row={db:'website',username:'postgres',sessionLogin:'postgres',owner:'postgres',marker:'fixture:website',privileged:true,
    serverAddress:'127.0.0.1',port:60451,readOnly:'on'};
  const statements:string[]=[];
  const database=(rows:unknown[])=>({async $transaction<T>(verify:(tx:{
    $executeRawUnsafe(sql:string):Promise<number>;$queryRawUnsafe<R>(sql:string):Promise<R>;
  })=>Promise<T>,options:{maxWait:number;timeout:number}){
    assert.deepEqual(options,{maxWait:1000,timeout:7500});
    return verify({async $executeRawUnsafe(sql){statements.push(sql);return 0;},
      async $queryRawUnsafe<R>(sql:string){statements.push(sql);return rows as R;}});
  }});
  await verifyWebsiteRuntimeDatabase(database([row]),config);
  assert.equal(statements[0],'SET TRANSACTION READ ONLY');
  assert.equal(statements.length,3);
  assert.match(statements[2],/session_user/);
  assert.doesNotMatch(statements[2],/pg_control_system|pg_roles/);
  for(const wrong of [{username:'another_role'},{sessionLogin:'another_login'},{owner:'wrong'},{marker:'wrong'},
    {serverAddress:'127.0.0.2'},{port:60452},{readOnly:'off'}])
    await assert.rejects(verifyWebsiteRuntimeDatabase(database([{...row,...wrong}]),config),/WEBSITE_RUNTIME_DATABASE_REFUSED/);
  await assert.rejects(verifyWebsiteRuntimeDatabase(database([row,row]),config),/WEBSITE_RUNTIME_DATABASE_REFUSED/);
});

const base = {
  DATABASE_URL: 'postgresql://app_reader@127.0.0.1:55438/plant_dashboard',
  DB_EXPECTED_OWNER: 'plant_owner',
  DB_EXPECTED_MARKER: 'plant:inspection:v1',
  JWT_ACCESS_SECRET: 'a'.repeat(64),
  CSRF_SIGNING_SECRET: 'b'.repeat(64),
  JWT_ISSUER: 'example',
  JWT_AUDIENCE: 'browser',
  PUBLIC_APP_ORIGIN: 'http://localhost:5173',
  COOKIE_SECURE: 'false',
  SHARED_LOGIN_PASSWORD_FILE: '/private/password',
  NODE_ENV: 'development',
};

it('validates private Backend binding and guarded Production HTTP/HTTPS modes', () => {
  assert.equal(validateConfig(base).secure, false);
  assert.equal(validateConfig(base).apiBindHost, '127.0.0.1');
  assert.equal(validateConfig({...base,API_BIND_HOST:'auto'}).apiBindHost,'127.0.0.1');
  assert.equal(validateConfig({...base, API_BIND_HOST:'localhost'}).apiBindHost, 'localhost');
  assert.throws(() => validateConfig({...base, API_BIND_HOST:'0.0.0.0'}), /public API binding/);
  assert.equal(validateConfig(base).allowLanOrigins, true);
  assert.equal(validateConfig({...base,NODE_ENV:'test'}).allowLanOrigins, false);
  assert.equal(validateConfig({...base,NODE_ENV:'production',COOKIE_SECURE:'true',PUBLIC_APP_ORIGIN:'https://plant.intranet.example'}).allowLanOrigins, false);
  assert.throws(() => validateConfig({...base,NODE_ENV:'production',DB_EXPECTED_OWNER:undefined,COOKIE_SECURE:'true',PUBLIC_APP_ORIGIN:'https://plant.intranet.example'}));
  assert.throws(() => validateConfig({...base,NODE_ENV:'production'}));
  const httpFactory={...base,NODE_ENV:'production',PUBLIC_APP_ORIGIN:'http://inspection.factory.example',COOKIE_SECURE:'false',ALLOW_HTTP_PRODUCTION:'true'};
  assert.equal(validateConfig(httpFactory).httpProductionApproved,true);
  assert.equal(validateConfig(httpFactory).secure,false);
  assert.throws(() => validateConfig({...httpFactory,ALLOW_HTTP_PRODUCTION:'false'}), /HTTP production/);
  assert.throws(() => validateConfig({...httpFactory,COOKIE_SECURE:'true'}), /HTTP production/);
  assert.throws(() => validateConfig({...httpFactory,DB_EXPECTED_OWNER:undefined}), /owner/);
  assert.throws(() => validateConfig({...httpFactory,PUBLIC_APP_ORIGIN:'https://inspection.factory.example',COOKIE_SECURE:'false'}), /HTTPS production/);
  assert.throws(() => validateConfig({...httpFactory,PUBLIC_APP_ORIGIN:'https://inspection.factory.example',COOKIE_SECURE:'true'}), /HTTPS production/);
  assert.equal(validateConfig({...httpFactory,PUBLIC_APP_ORIGIN:'https://inspection.factory.example',COOKIE_SECURE:'true',ALLOW_HTTP_PRODUCTION:'false'}).secure,true);
  assert.throws(() => validateConfig({...base,JWT_ACCESS_SECRET:'short'}));
  assert.throws(() => validateConfig({...base,CSRF_SIGNING_SECRET:base.JWT_ACCESS_SECRET}));
  assert.throws(() => validateConfig({...base,PUBLIC_APP_ORIGIN:'http://untrusted.example/path'}));
});

it('checks database, login, session role, owner, and marker against the selected configuration', () => {
 const config=validateConfig(base);
 const record={db:'plant_dashboard',username:'app_reader',sessionLogin:'app_reader',owner:'plant_owner',marker:'plant:inspection:v1'};
 assert.doesNotThrow(()=>assertRuntimeDatabaseIdentity(record,config));
 assert.throws(()=>assertRuntimeDatabaseIdentity({...record,db:'other_database'},config));
 assert.throws(()=>assertRuntimeDatabaseIdentity({...record,username:'postgres'},config));
 assert.throws(()=>assertRuntimeDatabaseIdentity({...record,owner:'unrelated'},config));
 assert.throws(()=>assertRuntimeDatabaseIdentity({...record,marker:'unrelated'},config));
 assert.throws(()=>assertRuntimeDatabaseIdentity({...record,sessionLogin:'another_login'},config));
 assert.doesNotThrow(()=>assertRuntimeDatabaseIdentity(
  {...record,db:'inspection_prod',username:'web_runtime',sessionLogin:'web_runtime',owner:'production_owner',marker:null},
  validateConfig({...base,DATABASE_URL:'postgresql://web_runtime@10.20.3.6:5432/inspection_prod',DB_EXPECTED_OWNER:'production_owner',DB_EXPECTED_MARKER:undefined,NODE_ENV:'production',COOKIE_SECURE:'true',PUBLIC_APP_ORIGIN:'https://inspection.company.example'})
 ));
});

it('rejects the retired local-admin switch in every profile', () => {
 for(const NODE_ENV of ['development','test','production']){
  assert.throws(()=>validateConfig({...base,NODE_ENV,WEBSITE_DB_ALLOW_LOCAL_ADMIN:'true'}),/WEBSITE_ADMIN_EXCEPTION_REFUSED/);
 }
 const config=validateConfig(base);
 assert.equal(config.allowLocalDatabaseAdmin,false);
});

it('permits automatic Host/Protocol mode only with paired cookie auto and trusted proxy IPs', () => {
 const auto={...base,NODE_ENV:'production',PUBLIC_APP_ORIGIN:'auto',COOKIE_SECURE:'auto',ALLOW_HTTP_PRODUCTION:'true'};
 const runtime=validateConfig(auto);
 assert.equal(runtime.autoPublicOrigin,true);
 assert.equal(runtime.allowProxyHttp,true);
 assert.equal(runtime.secure,false);
 assert.deepEqual(runtime.trustedProxyIps,['127.0.0.1','::1']);
 assert.equal(validateConfig({...auto,ALLOW_HTTP_PRODUCTION:'false'}).allowProxyHttp,false);
 assert.throws(()=>validateConfig({...auto,COOKIE_SECURE:'true'}),/Auto proxy mode/);
 assert.throws(()=>validateConfig({...auto,PUBLIC_APP_ORIGIN:'http://plant.example'}),/Auto proxy mode/);
 assert.equal(validateConfig({...auto,API_BIND_HOST:'auto'}).apiBindHost,'127.0.0.1');
 assert.equal(validateConfig({...auto,API_BIND_HOST:'10.20.3.7'}).apiBindHost,'10.20.3.7');
 assert.throws(()=>validateConfig({...auto,API_BIND_HOST:'0.0.0.0'}),/private Backend/);
 assert.throws(()=>validateConfig({...auto,API_BIND_HOST:'8.8.8.8'}),/private Backend/);
 assert.throws(()=>validateConfig({...auto,API_BIND_HOST:'factory.example'}),/Invalid API_BIND_HOST/);
 assert.throws(()=>validateConfig({...auto,TRUSTED_PROXY_IPS:'0.0.0.0'}),/trusted proxy/);
 assert.throws(()=>validateConfig({...auto,TRUSTED_PROXY_IPS:'any'}),/trusted proxy/);
 assert.deepEqual(validateConfig({...auto,TRUSTED_PROXY_IPS:'10.20.0.5,::1'}).trustedProxyIps,['10.20.0.5','::1']);
});
