import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { rejectedDocument, syncStation, type RejectedDocument, type RejectionPage } from './sync-rejection-contract.js';
import type { SyncStage } from './sync-pipeline-state.js';

const directory = fileURLToPath(new URL('../../../../.secrets/sync-rejections', import.meta.url));
const maxBytes = 4 * 1024 * 1024;
const maxDocuments = 20_000;
const pageSize = 20;
const runId = z.uuid().regex(/^[a-f0-9-]+$/);
const snapshotHash = z.string().regex(/^[a-f0-9]{64}$/);
const stored = z.object({ version: z.literal(1), runId, attempt: z.iso.datetime(), snapshotHash,
  items: z.array(rejectedDocument).max(maxDocuments) });
export const rejectionQuery = z.strictObject({
  page: z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number).pipe(z.number().max(maxDocuments / pageSize)).optional(),
  station: syncStation.optional(),
  search: z.string().regex(/^-?[0-9]{1,10}$/).optional(),
});
type Query = z.infer<typeof rejectionQuery>;

function matchesStage(items: RejectedDocument[], stage: SyncStage) {
  const counts = { CENTER: 0, ARM: 0, BOOM: 0 };
  const ids = new Set<string>();
  for (const item of items) {
    const key = `${item.station}:${item.rep_top_id}`;
    if (ids.has(key)) return false;
    ids.add(key);
    counts[item.station]++;
  }
  return syncStation.options.every(station => stage.stations.find(row => row.station === station)?.excluded === counts[station]);
}

export function createRejectionCollector() {
  const items: RejectedDocument[] = [];
  let bytes = 0, available = true;
  return {
    add(item: RejectedDocument) {
      if (!available) return;
      const parsed = rejectedDocument.safeParse(item);
      if (parsed.success) bytes += Buffer.byteLength(JSON.stringify(parsed.data)) + 1;
      if (!parsed.success || bytes > maxBytes - 512 || items.length >= maxDocuments) {
        available = false;
        items.length = 0;
        return;
      }
      items.push(parsed.data);
    },
    finish: () => available ? items : null,
  };
}

export function createSyncRejectionStore(folder = directory) {
  function checkDirectory() {
    if (!lstatSync(folder).isDirectory()) throw Error('SYNC_DETAIL_PATH_INVALID');
  }
  return {
    save(id: string, stage: SyncStage, hash: string, items: RejectedDocument[] | null) {
      if (!items || !runId.safeParse(id).success || !snapshotHash.safeParse(hash).success || !matchesStage(items, stage)) return false;
      let temporary: string | undefined;
      try {
        const content = JSON.stringify({ version: 1, runId: id, attempt: stage.attempt, snapshotHash: hash, items } satisfies z.infer<typeof stored>);
        if (items.length > maxDocuments || Buffer.byteLength(content) > maxBytes) return false;
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        checkDirectory();
        const candidate = join(folder, `${id}.${randomUUID()}.tmp`);
        const fd = openSync(candidate, 'wx', 0o600);
        temporary = candidate;
        try { writeFileSync(fd, content); fsyncSync(fd); }
        finally { closeSync(fd); }
        // Publish atomically without replacing an earlier snapshot for the same run.
        linkSync(temporary, join(folder, `${id}.json`));
        return true;
      } catch { return false; }
      finally { if (temporary) { try { unlinkSync(temporary); } catch { /* Pruned by the owner next time. */ } } }
    },
    prune(keep: readonly string[]) {
      const retained = new Set(keep);
      try {
        checkDirectory();
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          const [id, suffix, extension, extra] = entry.name.split('.');
          if (!entry.isFile() || !runId.safeParse(id).success) continue;
          const ownedTemporary = extension === 'tmp' && extra === undefined && runId.safeParse(suffix).success;
          if (ownedTemporary || entry.name === `${id}.json` && !retained.has(id))
            unlinkSync(join(folder, entry.name));
        }
      } catch { /* Detail retention runs again on the next accepted run or restart. */ }
    },
    async page(id: string, stage: SyncStage | null, query: Query): Promise<RejectionPage> {
      const page = query.page ?? 1;
      const empty = (availability: RejectionPage['availability']): RejectionPage => ({ availability, page, pageSize, total: null, items: [] });
      if (!runId.safeParse(id).success || !stage || stage.rejections === 'UNAVAILABLE') return empty('UNAVAILABLE');
      if (!stage.rejections) return empty('NOT_RECORDED');
      try {
        checkDirectory();
        const file = join(folder, `${id}.json`);
        const entry = lstatSync(file);
        if (!entry.isFile() || entry.size > maxBytes) return empty('UNAVAILABLE');
        const fd = await open(file, 'r');
        const content = Buffer.alloc(entry.size + 1);
        let read = 0;
        try {
          const actual = await fd.stat();
          if (entry.ino !== actual.ino || entry.dev !== actual.dev || entry.size !== actual.size) return empty('UNAVAILABLE');
          while (read < content.length) {
            const { bytesRead } = await fd.read(content, read, content.length - read, read);
            if (!bytesRead) break;
            read += bytesRead;
          }
        } finally { await fd.close(); }
        if (read !== entry.size) return empty('UNAVAILABLE');
        const data = stored.parse(JSON.parse(content.toString('utf8', 0, read)));
        if (data.runId !== id || data.attempt !== stage.attempt || !matchesStage(data.items, stage)) return empty('UNAVAILABLE');
        const matches = data.items.filter(item => (!query.station || item.station === query.station) &&
          (!query.search || String(item.rep_top_id).includes(query.search)));
        return { availability: 'AVAILABLE', page, pageSize, total: matches.length, items: matches.slice((page - 1) * pageSize, page * pageSize) };
      } catch { return empty('UNAVAILABLE'); }
    },
  };
}
