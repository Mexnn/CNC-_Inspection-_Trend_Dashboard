import assert from 'node:assert/strict';
import {test} from 'node:test';
import {probeDatabase,type ProbeClient} from '../../src/config/database-probe.js';
import {selectPostgresTransport} from '../../src/config/postgres-connection.js';

const config={target:'factory',host:'192.168.20.30',port:5432,database:'fixture',login:'reader',password:'secret'} as const;

function fixture(readOnly=true){
  const calls:string[]=[];
  const client:ProbeClient={
    async connect(){calls.push('connect');},
    async query(sql){
      const command=sql.split(' ')[0];
      calls.push(command);
      const rows=command==='SELECT'?[{ok:1,database:config.database,login:config.login,role:config.login,
        port:config.port,address:config.host,readOnly,tls:false}]:[];
      return {command,rows};
    },
    async end(){calls.push('end');},
  };
  return {calls,client};
}

test('the configured Factory read-only operation probes and closes one session',async()=>{
  const f=fixture();
  const result=await probeDatabase('factory',{load:()=>config,createClient:()=>f.client});
  assert.equal(result.status,'PASS');
  assert.equal(result.rollback,'CONFIRMED');
  assert.equal(result.close,'CONFIRMED');
  assert.deepEqual(f.calls,['connect','BEGIN','SELECT','ROLLBACK','end']);
  assert.doesNotMatch(JSON.stringify(result),/secret|reader|fixture|192\.168/);
});

test('a transaction without read-only enforcement fails and still rolls back and closes',async()=>{
  const f=fixture(false);
  const result=await probeDatabase('factory',{load:()=>config,createClient:()=>f.client});
  assert.equal(result.status,'FAIL');
  assert.equal(result.reason,'READ_ONLY_REQUIRED');
  assert.deepEqual(f.calls,['connect','BEGIN','SELECT','ROLLBACK','end']);
});

test('the approved Factory private network policy does not enable plaintext for other remote routes',()=>{
  assert.equal(selectPostgresTransport('factory',config.host),'factory-private-network');
  assert.equal(selectPostgresTransport('central','127.0.0.1'),'literal-loopback');
  assert.equal(selectPostgresTransport('website','db.example.test'),'verified-dns-tls');
  assert.throws(()=>selectPostgresTransport('website',config.host),/TRANSPORT_REFUSED/);
  assert.throws(()=>selectPostgresTransport('factory','192.0.2.10'),/TRANSPORT_REFUSED/);
});
