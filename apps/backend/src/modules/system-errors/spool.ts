import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { SafeIncident } from './logger.js';

type Pending = { id: string; occurredAt: string; incident: SafeIncident };
const maxPending = 2000;
const validName = /^[0-9a-f-]{36}\.pending\.json$/;
const alarm = (code: string) => process.stderr.write(JSON.stringify({event:code})+'\n');

/** Crash-aware, bounded, sanitized on-disk outbox. At-least-once replay, not a database. */
export function createIncidentSpool(directory = process.env.CNC_ERROR_SPOOL_DIRECTORY || join(homedir(), '.cnc-dashboard-error-spool')) {
  if (!isAbsolute(directory)) throw new Error('Error spool path must be absolute');

  async function ensure() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe error spool directory');
  }
  function ensureSync() {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe error spool directory');
  }
  async function enqueue(incident: SafeIncident): Promise<boolean> {
    try {
      await ensure();
      if ((await readdir(directory)).filter(name=>name.endsWith('.json')).length >= maxPending) {
        alarm('SYSTEM_ERROR_SPOOL_FULL');
        return false;
      }
      const id = randomUUID();
      const record: Pending = { id, occurredAt: new Date().toISOString(), incident };
      const temporary = join(directory, id + '.writing');
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      await rename(temporary, join(directory, id + '.pending.json'));
      return true;
    } catch {
      alarm('SYSTEM_ERROR_SPOOL_WRITE_FAILED');
      return false;
    }
  }
  function enqueueFatalSync(incident: SafeIncident): boolean {
    try {
      ensureSync();
      if (readdirSync(directory).filter(name=>name.endsWith('.json')).length >= maxPending) {
        alarm('SYSTEM_ERROR_SPOOL_FULL');
        return false;
      }
      const id = randomUUID();
      writeFileSync(join(directory,id+'.pending.json'),
        JSON.stringify({id,occurredAt:new Date().toISOString(),incident} satisfies Pending),
        {flag:'wx',mode:0o600});
      return true;
    } catch {
      alarm('SYSTEM_ERROR_SPOOL_WRITE_FAILED');
      return false;
    }
  }
  async function replay(persist: (entry: Pending) => Promise<void>) {
    try { await ensure(); } catch { alarm('SYSTEM_ERROR_SPOOL_UNAVAILABLE'); return 0; }
    let saved = 0;
    const files = await readdir(directory);
    for (const name of files.filter(n=>n.includes('.processing-') && n.endsWith('.json'))) {
      const path = join(directory,name);
      try {
        const info = await stat(path);
        if (Date.now() - info.mtimeMs > 600_000) {
          const restored = name.replace(/\.processing-[^.]+\.json$/,'.pending.json');
          if (validName.test(restored)) await rename(path,join(directory,restored));
        }
      } catch { /* Another process may be claiming/releasing the same file. */ }
    }
    const pending = (await readdir(directory)).filter(name=>validName.test(name)).sort().slice(0,100);
    for (const name of pending) {
      const original = join(directory,name);
      const claimed = join(directory,name.replace('.pending.json', '.processing-'+process.pid+'.json'));
      try { await rename(original,claimed); }
      catch { continue; }
      let record:Pending;
      try {
        const content:unknown=JSON.parse(await readFile(claimed,'utf8'));
        if (!content || typeof content!=='object' || !('incident' in content) || !('occurredAt' in content))
          throw new Error('Invalid incident envelope');
        record=content as Pending;
        if(typeof record.id!=='string' || !/^[0-9a-f-]{36}$/.test(record.id) ||
           typeof record.occurredAt!=='string' || !Number.isFinite(Date.parse(record.occurredAt)) ||
           !record.incident || typeof record.incident!=='object')throw new Error('Invalid incident fields');
      } catch {
        // Corrupt outbox entries are quarantined; they must not block valid pending records.
        try { await rename(claimed,join(directory,name.replace('.pending.json','.rejected'))); }
        catch { alarm('SYSTEM_ERROR_SPOOL_RELEASE_FAILED'); }
        alarm('SYSTEM_ERROR_SPOOL_INVALID_ENTRY');
        continue;
      }
      try{
        await persist(record);
        await unlink(claimed);
        saved++;
      }catch{
        try { await rename(claimed,original); } catch { alarm('SYSTEM_ERROR_SPOOL_RELEASE_FAILED'); }
        break; // DB unavailable: do not hammer it.
      }
    }
    return saved;
  }
  return { directory, enqueue, enqueueFatalSync, replay };
}
export type IncidentSpool = ReturnType<typeof createIncidentSpool>;
