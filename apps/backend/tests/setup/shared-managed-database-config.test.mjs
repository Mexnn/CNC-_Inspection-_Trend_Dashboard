import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {URL} from 'node:url';
import {isManagedConfiguration,readRuntimeEnv,composeWebsiteUrl} from '../../../../config/central-config.mjs';
import {parseDatabaseConfig} from '../../../../config/database-config.mjs';

test('managed config accepts Central fields but does not bypass Website private state or mix targets',t=>{
  const dir=mkdtempSync(join(tmpdir(),'sec528-managed-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'.env');
  const website={WEBSITE_DB_HOST:'127.0.0.1',WEBSITE_DB_PORT:'61241',WEBSITE_DB_NAME:'website_synthetic',
    WEBSITE_DB_USER:'shared_synthetic',WEBSITE_DB_PASSWORD:'synthetic # website'};
  const central={CENTRAL_DB_HOST:'127.0.0.1',CENTRAL_DB_PORT:'61241',CENTRAL_DB_NAME:'central_synthetic',
    CENTRAL_DB_USER:'shared_synthetic',CENTRAL_DB_PASSWORD:'synthetic # central'};
  const text='# CNC Phase 00\n'+Object.entries({...website,...central,FACTORY_SYNC_ENABLED:'false'})
    .map(([k,v])=>k+'='+JSON.stringify(v)).join('\n');
  writeFileSync(file,text);
  assert.equal(isManagedConfiguration(file),true);
  assert.equal(parseDatabaseConfig(text,'central').database,central.CENTRAL_DB_NAME);
  assert.equal(new URL(composeWebsiteUrl({...website,...central})).pathname,'/website_synthetic');
  assert.throws(()=>readRuntimeEnv(file,{}),/state/i);
  writeFileSync(file,text+'\nCENTRAL_DB_PORT=61242');
  assert.throws(()=>isManagedConfiguration(file),/Duplicate/);
  writeFileSync(file,text.replace('CENTRAL_DB_HOST=','export CENTRAL_DB_HOST='));
  assert.throws(()=>isManagedConfiguration(file),/Unexpected|invalid/);
  writeFileSync(file,text+'\nDATABASE_URL=postgresql://synthetic.invalid');
  assert.throws(()=>isManagedConfiguration(file),/Unexpected|invalid/);
});
