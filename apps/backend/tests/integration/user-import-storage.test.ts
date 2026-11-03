import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createImportStorage } from '../../src/modules/user-import/storage.js';
import { validateImportRows } from '../../src/modules/user-import/validation.js';

test('private immutable snapshot verifies XLSX and snapshot hashes and cleans only its batch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cnc-import-storage-'));
  const store = await createImportStorage(root);
  const bytes = Buffer.from('bounded workbook bytes');
  const snapshot = validateImportRows([{ excel_row_number: 2, employee_id: '001', full_name: 'ทดสอบ' }], new Set());
  try {
    await assert.rejects(createImportStorage(fileURLToPath(new URL('../../src', import.meta.url))));
    if (process.platform === 'win32') {
      const script = "$ErrorActionPreference='Stop';$d=New-Object System.IO.DirectoryInfo($env:CNC_IMPORT_ACL_PATH);$a=$d.GetAccessControl();$s=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value;if(-not $a.AreAccessRulesProtected){exit 1};foreach($r in $a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -ne $s){exit 1}}";
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...process.env, CNC_IMPORT_ACL_PATH: root } });
    }
    const digest = await store.write('1', bytes, snapshot);
    assert.deepEqual(await store.read('1', digest), snapshot);
    const restarted = await createImportStorage(root);
    assert.deepEqual(await restarted.read('1', digest), snapshot);
    await assert.rejects(store.write('1', bytes, snapshot));
    await assert.rejects(store.read('../1', digest));
    await assert.rejects(store.read('1', '0'.repeat(64)));
    const files = await readdir(join(root, '1'));
    const path = join(root, '1', files.find(file => file.endsWith('.snapshot.json'))!);
    await writeFile(path, (await readFile(path, 'utf8')).replace('ทดสอบ', 'changed'));
    await assert.rejects(store.read('1', digest));
    await store.remove('1');
    await store.remove('1');
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects substituted batch directories and never follows directory junctions or symlinks', async (t) => {
 const scratch=await mkdtemp(join(tmpdir(),'cnc-storage-adversarial-'));
 const root=join(scratch,'store');
 const external=join(scratch,'external');
 try {
  const {mkdir, lstat}=await import('node:fs/promises');
  await mkdir(external);
  const storage=await createImportStorage(root);
  await writeFile(join(external,'important.txt'),'do not delete this');
  try {await symlink(external,join(root,'1'),process.platform==='win32'?'junction':'dir');}
  catch(error) {
   if (['EPERM','EACCES','ENOTSUP'].includes((error as NodeJS.ErrnoException).code??'')){t.skip('OS denied creation of test-only symlink');return;}
   throw error;
  }
  assert.equal((await lstat(join(root,'1'))).isSymbolicLink(),true);
  await assert.rejects(storage.read('1','0'.repeat(64)),/Unsafe batch directory/);
  await assert.rejects(storage.remove('1'),/Unsafe batch directory/);
  assert.equal((await readFile(join(external,'important.txt'),'utf8')),'do not delete this');
 } finally {await rm(scratch,{recursive:true,force:true});}
});
