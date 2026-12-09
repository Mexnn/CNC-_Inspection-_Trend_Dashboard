import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {URL} from 'node:url';
import {isManagedConfiguration,readRuntimeEnv,composeWebsiteUrl} from '../../../../config/managed-config.mjs';
import {databaseTargets,parseDatabaseConfig} from '../../../../config/database-config.mjs';

test('managed config accepts Factory and Website fields and requires existing Website enrollment',t=>{
  const dir=mkdtempSync(join(tmpdir(),'sec528-managed-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'.env');
  const website={WEBSITE_DB_HOST:'127.0.0.1',WEBSITE_DB_PORT:'61241',WEBSITE_DB_NAME:'website_synthetic',
    WEBSITE_DB_USER:'shared_synthetic',WEBSITE_DB_PASSWORD:'synthetic # website'};
  const factory={FACTORY_DB_HOST:'127.0.0.1',FACTORY_DB_PORT:'61241',FACTORY_DB_NAME:'factory_synthetic',
    FACTORY_DB_USER:'shared_synthetic',FACTORY_DB_PASSWORD:'synthetic # factory'};
  const text='# CNC Phase 00\n'+Object.entries({...website,...factory,FACTORY_SYNC_ENABLED:'false'})
    .map(([k,v])=>k+'='+JSON.stringify(v)).join('\n');
  writeFileSync(file,text);
  assert.equal(isManagedConfiguration(file),true);
  assert.deepEqual(databaseTargets,['factory','website']);
  assert.throws(()=>parseDatabaseConfig(text,'central'),/CONFIG_INVALID/);
  assert.equal(parseDatabaseConfig(text,'factory').database,factory.FACTORY_DB_NAME);
  assert.equal(new URL(composeWebsiteUrl({...website,...factory})).pathname,'/website_synthetic');
  assert.throws(()=>readRuntimeEnv(file,{}),/state/i);
  writeFileSync(file,text+'\nFACTORY_DB_PORT=61242');
  assert.throws(()=>isManagedConfiguration(file),/Duplicate/);
  writeFileSync(file,text.replace('FACTORY_DB_HOST=','export FACTORY_DB_HOST='));
  assert.throws(()=>isManagedConfiguration(file),/Unexpected|invalid/);
  writeFileSync(file,text+'\nDATABASE_URL=postgresql://synthetic.invalid');
  assert.throws(()=>isManagedConfiguration(file),/Unexpected|invalid/);
});
