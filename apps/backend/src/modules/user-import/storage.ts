import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { ImportValidationResult } from './contracts.js';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const codeRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
const contained = (parent: string, child: string) => { const path = relative(parent, child); return path === '' || (!path.startsWith('..') && !isAbsolute(path)); };
export interface ImportStorage {
  write(id: string, bytes: Buffer, snapshot: ImportValidationResult): Promise<string>;
  read(id: string, fileHash: string): Promise<ImportValidationResult>;
  remove(id: string): Promise<void>;
  list?(): Promise<{ id: string; modifiedAt: Date }[]>;
}

/** Shared API/worker hook. No sweeper or idle scheduler is started here. */
export async function createImportStorage(directory = join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'cnc-dashboard', 'private-user-imports')): Promise<ImportStorage> {
  let root = resolve(directory);
  if (contained(codeRoot, root) || contained(root, codeRoot)) throw new Error('Import storage must be outside the code tree');
  await mkdir(root, { recursive: true, mode: 0o700 });
  if ((await lstat(root)).isSymbolicLink()) throw new Error('Unsafe import storage root');
  // Windows may supply an 8.3 TEMP path; compare canonical paths after resolving it.
  root = await realpath(root);
  if (contained(await realpath(codeRoot), root) || contained(root, await realpath(codeRoot))) throw new Error('Unsafe import storage root');
  if (process.platform === 'win32') {
    // Replace the directory ACL with the current account only. Children inherit it.
    const script = "$ErrorActionPreference='Stop';$p=$env:CNC_IMPORT_ACL_PATH;$a=New-Object System.Security.AccessControl.DirectorySecurity;$a.SetAccessRuleProtection($true,$false);$s=[System.Security.Principal.WindowsIdentity]::GetCurrent().User;$r=New-Object System.Security.AccessControl.FileSystemAccessRule($s,'FullControl','ContainerInherit,ObjectInherit','None','Allow');$a.AddAccessRule($r);$d=New-Object System.IO.DirectoryInfo($p);$d.SetAccessControl($a)";
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...process.env, CNC_IMPORT_ACL_PATH: root } });
  } else await chmod(root, 0o700);
  const batchPath = (id: string) => {
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw new Error('Invalid storage identity');
    const path = resolve(root, id);
    if (!contained(root, path)) throw new Error('Unsafe storage path');
    return path;
  };
  const assertDirectory = async (path: string) => {
    if ((await lstat(root)).isSymbolicLink() || (await realpath(root)).toLowerCase() !== root.toLowerCase()) throw new Error('Unsafe storage root');
    if ((await lstat(path)).isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Unsafe batch directory');
  };
  const safeRead = async (directory: string, name: string) => {
    const path = join(directory, name), stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Unsafe import file');
    return readFile(path);
  };
  const atomic = async (directory: string, name: string, bytes: Buffer | string) => {
    const temporary = join(directory, randomUUID() + '.tmp');
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(temporary, join(directory, name));
  };
  return {
    async write(id, bytes, snapshot) {
      const directory = batchPath(id);
      await mkdir(directory, { mode: 0o700 }); // Exclusive: never overwrite an existing snapshot.
      try {
        await assertDirectory(directory);
        const nonce = randomUUID(), file = nonce + '.xlsx', rows = nonce + '.snapshot.json';
        const encoded = JSON.stringify(snapshot), fileHash = digest(bytes);
        await atomic(directory, file, bytes);
        await atomic(directory, rows, encoded);
        await atomic(directory, 'manifest.json', JSON.stringify({ version: 1, batch_id: id, file, rows, file_hash: fileHash, snapshot_hash: digest(encoded) }));
        if (process.platform !== 'win32') { const handle = await open(directory, 'r'); try { await handle.sync(); } finally { await handle.close(); } }
        return fileHash;
      } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
    },
    async read(id, fileHash) {
      const directory = batchPath(id);
      await assertDirectory(directory);
      const manifest = JSON.parse((await safeRead(directory, 'manifest.json')).toString('utf8')) as Record<string, unknown>;
      if (manifest.version !== 1 || manifest.batch_id !== id || typeof manifest.file !== 'string' || typeof manifest.rows !== 'string' || !/^[a-f0-9-]{36}\.xlsx$/.test(manifest.file) || !/^[a-f0-9-]{36}\.snapshot\.json$/.test(manifest.rows) || manifest.file_hash !== fileHash) throw new Error('Invalid import manifest');
      const [bytes, encoded] = await Promise.all([safeRead(directory, manifest.file), safeRead(directory, manifest.rows)]);
      if (digest(bytes) !== fileHash || digest(encoded) !== manifest.snapshot_hash) throw new Error('Import integrity check failed');
      return JSON.parse(encoded.toString('utf8')) as ImportValidationResult;
    },
    async remove(id) {
      const directory = batchPath(id);
      try { await assertDirectory(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
      await rm(directory, { recursive: true, force: true });
    },
    async list() {
      await assertDirectory(root);
      const result: { id: string; modifiedAt: Date }[] = [];
      for (const entry of await readdir(root, { withFileTypes: true })) {
        if (!/^[1-9][0-9]{0,18}$/.test(entry.name) || BigInt(entry.name) > 9223372036854775807n || !entry.isDirectory() || entry.isSymbolicLink()) continue;
        const directory = batchPath(entry.name);
        await assertDirectory(directory);
        result.push({ id: entry.name, modifiedAt: (await lstat(directory)).mtime });
      }
      return result;
    },
  };
}
