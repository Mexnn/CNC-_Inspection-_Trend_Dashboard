import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SyncSnapshot } from '../../managed-sync-worker.js';
import { actorText, pageSize, sources, type Actor, type Category, type Coverage, type Event, type EventDetail,
  type EventPage, type Filters, type Outcome, type Source } from './contract.js';
import { bangkokEnd, bangkokStart, databaseId, namedActor, type createLogDatabase, type DatabaseSource, type Position } from './database.js';

const lifetime = 15 * 60_000;
const maxSnapshots = 32;
const unfinishedLimit = 100;
const databaseSources = ['activity', 'import', 'error'] as const;
const suppliedCategories = {
  activity: ['auth', 'users'], import: ['imports'], error: ['errors'],
} satisfies Record<DatabaseSource, Category[]>;
const system: Actor = { kind: 'system', id: null, displayName: null };
const runOutcomes: Record<SyncSnapshot['history']['runs'][number]['outcome'], Outcome> = {
  RUNNING: 'progress', COMPLETE: 'success', FAILED: 'failure', PARTIAL: 'partial', BUSY: 'stopped', INTERRUPTED: 'stopped',
};
const baseCoverage: Coverage[] = [
  { category: 'auth', state: 'partial', reason: 'การเข้าสู่ระบบที่ไม่สำเร็จบางกรณีอาจไม่มีบันทึกหรือข้อมูลผู้ดำเนินการ' },
  { category: 'system', state: 'partial', reason: 'ยังไม่มีบันทึกการเริ่มและหยุดบริการแบบถาวรที่ใช้แสดงย้อนหลังได้' },
  { category: 'sync', state: 'partial', reason: 'แสดงประวัติที่ยังเก็บอยู่ใน Sync Worker รอบและการตั้งค่าที่หมุนออกแล้วอาจไม่พร้อมให้ดู' },
  { category: 'errors', state: 'partial', reason: 'แสดงเหตุการณ์ที่บันทึกแล้ว สถานะการแก้ไขย้อนหลังอาจไม่มีข้อมูล' },
];
type Entry = { position: Position; detail: EventDetail };
type Snapshot = {
  owner: string; expiresAt: number; at: string; filters: Filters;
  watermarks: Partial<Record<DatabaseSource, string>>;
  fixed: Entry[]; coverage: Coverage[];
};
type Cursor = { snapshot: string; position: Position };
const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const settingPattern = /^[\da-f]{64}\.[0-9]{1,3}$/;
const fixedTimestamp = (value: string) => value.replace(/(?:\.(\d+))?Z$/, (_, fraction?: string) => '.' + (fraction ?? '').padEnd(6, '0') + 'Z');
const opaque = (value: string) => Buffer.from(value).toString('base64url');

function entry(detail: EventDetail): Entry {
  const key = detail.id.slice(detail.source.length + 1);
  return { detail: { ...detail, id: opaque(detail.id) }, position: { at: fixedTimestamp(detail.occurredAt), source: detail.source, key } };
}
function compare(a: Position, b: Position) {
  if (a.at !== b.at) return a.at > b.at ? -1 : 1;
  const rank = sources.indexOf(b.source) - sources.indexOf(a.source);
  if (rank) return rank;
  const aKey = databaseId(a.key) ? a.key.padStart(19, '0') : a.key;
  const bKey = databaseId(b.key) ? b.key.padStart(19, '0') : b.key;
  return aKey === bKey ? 0 : aKey > bKey ? -1 : 1;
}
function summary({ id, occurredAt, source, category, actionCode, labelTh, actor, outcome }: EventDetail): Event {
  return { id, occurredAt, source, category, actionCode, labelTh, actor, outcome };
}
function matches(detail: EventDetail, filters: Filters) {
  const time = Date.parse(detail.occurredAt);
  return (!filters.outcome || detail.outcome === filters.outcome)
    && (!filters.from || time >= Date.parse(bangkokStart(filters.from)))
    && (!filters.to || time < Date.parse(bangkokEnd(filters.to)))
    && (!filters.actor || actorText(detail.actor).toLowerCase().includes(filters.actor.toLowerCase()));
}

async function syncEntries(
  db: ReturnType<typeof createLogDatabase>, snapshot: SyncSnapshot | null, coverage: Coverage[],
) {
  if (!snapshot || ['SYNC_STATE_INVALID', 'SYNC_STATE_ABSENT'].includes(snapshot.status.diagnostic ?? '')) {
    coverage.push({ category: 'sync', state: 'unavailable', reason: 'ไม่สามารถอ่านประวัติจาก Sync Worker ได้' });
    return [];
  }
  if (snapshot.status.effective === 'UNAVAILABLE') {
    coverage.push({ category: 'sync', state: 'partial', reason: 'แสดงประวัติซิงค์ล่าสุดที่อ่านได้ก่อนการเชื่อมต่อขัดข้อง' });
  }
  const { runs, audit } = snapshot.history;
  const ids = [...new Set([...runs.filter(run => run.trigger === 'MANUAL'), ...audit]
    .map(item => item.actor).filter((id): id is string => Boolean(id && databaseId(id))))];
  const names = await db.actorNames(ids).catch(() => {
    coverage.push({ category: 'sync', state: 'partial', reason: 'ไม่สามารถอ่านชื่อผู้ดำเนินการซิงค์ได้' });
    return new Map<string, string>();
  });
  const result = new Map<string, EventDetail>();
  for (const run of runs) {
    const id = run.id.toLowerCase();
    if (result.has(id)) continue;
    const actor = run.trigger === 'AUTO' ? system : namedActor(run.actor, run.actor && names.get(run.actor));
    const direct = run.direct !== undefined;
    const fields = [{ label: 'เวลาเริ่ม', value: run.startedAt }];
    if (run.endedAt) fields.push(
      { label: 'เวลาสิ้นสุด', value: run.endedAt },
      { label: 'ระยะเวลา (วินาที)', value: String(Math.max(0, Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000) },
    );
    fields.push({ label: 'ต้นทาง → ปลายทาง', value: direct ? 'ฐานข้อมูลโรงงาน → ฐานข้อมูลเว็บไซต์ (Direct)'
      : 'ฐานข้อมูลโรงงาน → ฐานข้อมูลกลาง → ฐานข้อมูลเว็บไซต์ (Sync 1 / Sync 2)' });
    if (run.trigger === 'MANUAL') fields.push({ label: 'ผู้ริเริ่ม', value: actorText(actor) },
      { label: 'ผู้ประมวลผล', value: 'System / Sync Worker' });
    if (run.error) fields.push({ label: 'รหัสผลการซิงค์', value: run.error });
    const stages = [['Direct', run.direct], ['Sync 1', run.sync1], ['Sync 2', run.sync2]] as const;
    const stations = stages.flatMap(([stage, status]) => status?.stations.map(
      ({ station, scanned, persisted, held, insert, update, skip }) =>
        ({ stage, station, scanned, persisted, held, inserted: insert, updated: update, skipped: skip })) ?? []);
    for (const [stage, status] of stages) {
      if (status?.error && status.error !== run.error) fields.push({ label: 'รหัสผล ' + stage, value: status.error });
    }
    result.set(id, {
      id: 'run:' + id, reference: id, occurredAt: run.endedAt ?? run.startedAt, source: 'run', category: 'sync',
      actionCode: run.trigger, labelTh: run.trigger === 'AUTO' ? 'ซิงค์ข้อมูลอัตโนมัติ' : 'สั่งซิงค์ข้อมูลทันที',
      actor, outcome: run.error === 'SYNC_RUN_RECOVERY_PENDING' ? 'unknown' : runOutcomes[run.outcome], fields, stations,
    });
  }
  const occurrences = new Map<string, number>();
  const settings = [...audit].reverse().map(change => {
    const hash = createHash('sha256').update(JSON.stringify([change.at, change.actor, change.automatic])).digest('hex');
    const occurrence = (occurrences.get(hash) ?? 0) + 1;
    occurrences.set(hash, occurrence);
    const label = change.automatic ? 'เปิดการซิงค์อัตโนมัติ' : 'ปิดการซิงค์อัตโนมัติ';
    return {
      id: 'setting:' + hash + '.' + occurrence, reference: null, occurredAt: change.at,
      source: 'setting', category: 'sync', actionCode: change.automatic ? 'AUTO_ENABLED' : 'AUTO_DISABLED', labelTh: label,
      actor: namedActor(change.actor, names.get(change.actor)), outcome: 'success',
      fields: [{ label: 'สถานะอัตโนมัติที่ยืนยัน', value: change.automatic ? 'เปิดอยู่' : 'ปิดอยู่' }],
    } satisfies EventDetail;
  });
  return [...result.values(), ...settings];
}

export class SnapshotExpired extends Error {}

export function createSystemLogRepository(db: ReturnType<typeof createLogDatabase>, readSync: () => SyncSnapshot | null) {
  const snapshots = new Map<string, Snapshot>();
  const secret = randomBytes(32);
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest();

  function decodeCursor(value: string): Cursor {
    const [body, signature] = value.split('.');
    const supplied = Buffer.from(signature ?? '', 'base64url');
    const expected = sign(body);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new SnapshotExpired();
    return JSON.parse(Buffer.from(body, 'base64url').toString()) as Cursor;
  }
  function getSnapshot(id: string, owner: string) {
    const snapshot = snapshots.get(id);
    if (!snapshot || snapshot.owner !== owner || snapshot.expiresAt <= Date.now()) throw new SnapshotExpired();
    return snapshot;
  }
  async function begin(owner: string, filters: Filters) {
    const at = new Date().toISOString();
    const coverage = baseCoverage.filter(item => !filters.category || item.category === filters.category);
    const selected = databaseSources.filter(source =>
      !filters.category || (suppliedCategories[source] as Category[]).includes(filters.category));
    const marks = await Promise.allSettled(selected.map(source => db.watermark(source)));
    const watermarks: Snapshot['watermarks'] = {};
    const missing = (source: DatabaseSource) => {
      delete watermarks[source];
      for (const category of suppliedCategories[source]) {
        if (!filters.category || category === filters.category) {
          coverage.push({ category, state: 'unavailable', reason: 'ไม่สามารถอ่านแหล่งบันทึกนี้ได้' });
        }
      }
    };
    selected.forEach((source, index) => {
      const mark = marks[index];
      if (mark.status === 'fulfilled') watermarks[source] = mark.value;
      else missing(source);
    });
    const [sync, unfinished] = await Promise.all([
      !filters.category || filters.category === 'sync' ? syncEntries(db, readSync(), coverage) : [],
      watermarks.import === undefined ? [] : db.read('import', filters, {
        through: watermarks.import, asOf: at, imports: 'unfinished', limit: unfinishedLimit + 1,
      }).catch(() => { missing('import'); return []; }),
    ]);
    if (unfinished.length > unfinishedLimit) {
      coverage.push({ category: 'imports', state: 'partial', reason: 'แสดงเฉพาะรายการนำเข้าที่ยังไม่สิ้นสุด 100 รายการล่าสุด' });
    }
    const fixed = [...sync.filter(detail => matches(detail, filters)), ...unfinished.slice(0, unfinishedLimit)].map(entry);
    return { snapshot: { owner, expiresAt: Date.now() + lifetime, at, filters, coverage, fixed, watermarks }, missing };
  }

  return {
    async list(owner: string, filters: Filters, cursor?: string): Promise<EventPage> {
      const continuation = cursor ? decodeCursor(cursor) : undefined;
      const initial = continuation ? undefined : await begin(owner, filters);
      const id = continuation?.snapshot ?? randomUUID();
      const snapshot = initial?.snapshot ?? getSnapshot(id, owner);
      const before = continuation?.position;
      const streams = databaseSources.filter(source => snapshot.watermarks[source] !== undefined);
      const reads = await Promise.allSettled(streams.map(source => db.read(source, snapshot.filters, {
        through: snapshot.watermarks[source], asOf: snapshot.at, before, imports: source === 'import' ? 'finished' : undefined,
      })));
      const fixed = snapshot.fixed.filter(item => !before || compare(item.position, before) > 0);
      const rows = [...fixed];
      for (const [index, read] of reads.entries()) {
        if (read.status === 'fulfilled') rows.push(...read.value.map(entry));
        else if (initial) initial.missing(streams[index]);
        else throw read.reason; // Keep the cursor intact when a previously available stream cannot be read.
      }
      rows.sort((a, b) => compare(a.position, b.position));
      const last = rows[pageSize - 1];
      let nextCursor = null;
      if (rows.length > pageSize && last) {
        const body = opaque(JSON.stringify({ snapshot: id, position: last.position }));
        nextCursor = body + '.' + sign(body).toString('base64url');
      }
      if (initial) {
        for (const [key, value] of snapshots) if (value.expiresAt <= Date.now()) snapshots.delete(key);
        if (snapshots.size >= maxSnapshots) snapshots.delete(snapshots.keys().next().value!);
        snapshots.set(id, snapshot);
      }
      return { items: rows.slice(0, pageSize).map(item => summary(item.detail)), nextCursor, snapshot: id, coverage: snapshot.coverage };
    },
    async detail(owner: string, id: string, snapshotId?: string) {
      const raw = Buffer.from(id, 'base64url').toString();
      const [source, key] = raw.split(':') as [Source, string | undefined];
      if (!key || raw !== source + ':' + key || opaque(raw) !== id) return null;
      const snapshot = snapshotId ? getSnapshot(snapshotId, owner) : undefined;
      if ((source === 'run' && uuidPattern.test(key)) || (source === 'setting' && settingPattern.test(key))) {
        if (snapshot) return snapshot.fixed.find(item => item.detail.id === id)?.detail ?? null;
        const events = await syncEntries(db, readSync(), []);
        const detail = events.find(event => event.id === raw);
        return detail ? entry(detail).detail : null;
      }
      if (!databaseSources.some(value => value === source) || !databaseId(key)) return null;
      const fixed = snapshot?.fixed.find(item => item.detail.id === id);
      if (fixed) return fixed.detail;
      const [detail] = await db.read(source as DatabaseSource, {}, { id: key, limit: 1 });
      return detail ? entry(detail).detail : null;
    },
  };
}
