import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { createApp } from '../../src/app.js';

it('built Website serves only explicit public artifacts and keeps API errors JSON', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cnc-built-web-'));
  mkdirSync(join(root,'assets'));
  writeFileSync(join(root,'index.html'), '<!doctype html><title>Fixture</title>');
  writeFileSync(join(root,'favicon.ico'), 'icon');
  writeFileSync(join(root,'assets','index-12345678.js'), 'export const fixture = true;');
  for (const name of ['.env','password.txt','assets/index-12345678.js.map']) writeFileSync(join(root,name),'PRIVATE_CANARY');
  const server = createApp([], {builtWebRoot:root}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+(server.address() as AddressInfo).port;
  try {
    assert.match(await (await fetch(base+'/')).text(), /Fixture/);
    const asset = await fetch(base+'/assets/index-12345678.js');
    assert.equal(asset.status,200);
    assert.match(asset.headers.get('cache-control')??'',/immutable/);
    assert.equal((await fetch(base+'/favicon.ico',{method:'HEAD'})).status,200);
    for (const path of ['/.env','/%2eenv','/password.txt','/assets/index-12345678.js.map','/assets/missing-12345678.js','/api/v1/missing','/missing']) {
      for (const method of ['GET','HEAD']) {
        const response=await fetch(base+path,{method});
        assert.equal(response.status,404,path);
        assert.doesNotMatch(await response.text(),/PRIVATE_CANARY/);
      }
    }
    assert.equal((await fetch(base+'/health/live')).status,200);
    assert.equal((await fetch(base+'/',{method:'POST'})).status,404);
    const missing=await fetch(base+'/api/v1/missing');
    assert.equal((await missing.json()).error.code,'NOT_FOUND');
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    rmSync(root,{recursive:true,force:true});
  }
});
