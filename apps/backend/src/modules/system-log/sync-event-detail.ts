import { actorText, type Actor, type EventDetail, type Outcome } from './contract.js';
import type { SyncRun, SyncStage } from '../sync/sync-pipeline-state.js';

export const systemActor: Actor = { kind: 'system', id: null, displayName: null };
export const runOutcomes: Record<SyncRun['outcome'], Outcome> = {
  RUNNING: 'progress', COMPLETE: 'success', FAILED: 'failure', PARTIAL: 'partial', BUSY: 'stopped', INTERRUPTED: 'stopped',
};
type Stage = { error: string | null; scope?: SyncStage['scope']; stations: {
  station: string; deleteIneligible?: number; scanned: number; persisted: number | null; held: number; insert: number; update: number; skip: number;
}[] };
type Run = Pick<SyncRun, 'trigger' | 'startedAt' | 'endedAt' | 'outcome' | 'error'> & {
  direct?: Stage | null; sync1: Stage | null; sync2: Stage | null;
};
export function projectRun(run: Run, id: string, actor: Actor, source: 'run' | 'archive', rowKey = id): EventDetail {
  const fields = [{ label: 'เวลาเริ่ม', value: run.startedAt }];
  if (run.endedAt) fields.push(
    { label: 'เวลาสิ้นสุด', value: run.endedAt },
    { label: 'ระยะเวลา (วินาที)', value: String(Math.max(0, Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000) },
  );
  fields.push({ label: 'ต้นทาง → ปลายทาง', value: run.direct !== undefined
    ? 'ฐานข้อมูลโรงงาน → ฐานข้อมูลเว็บไซต์ (Direct)' : 'ฐานข้อมูลโรงงาน → ฐานข้อมูลกลาง → ฐานข้อมูลเว็บไซต์ (Sync 1 / Sync 2)' });
  if (run.trigger === 'MANUAL') fields.push({ label: 'ผู้ริเริ่ม', value: actorText(actor) },
    { label: 'ผู้ประมวลผล', value: 'System / Sync Worker' });
  if (run.error) fields.push({ label: 'รหัสผลการซิงค์', value: run.error });
  for (const row of run.direct?.stations ?? []) {
    if (row.deleteIneligible) fields.push({ label: 'ถอนสำเนาบนเว็บไซต์ ' + row.station, value: String(row.deleteIneligible) });
  }
  const scope = run.direct?.scope;
  if (scope?.issue) {
    fields.push({ label: 'ตารางต้นทางที่ต้องตรวจสอบ', value: scope.issue.relation });
    if (scope.issue.columns?.length)
      fields.push({ label: 'คอลัมน์ต้นทางที่ต้องตรวจสอบ', value: scope.issue.columns.join(', ') });
  }
  if (scope?.truncated) fields.push({ label: 'ขอบเขตรายละเอียด Direct Sync', value: 'มีรายการเพิ่มเติมเกินขีดจำกัดของประวัติรอบซิงค์' });
  const stages = [['Direct', run.direct], ['Sync 1', run.sync1], ['Sync 2', run.sync2]] as const;
  const stations = stages.flatMap(([stage, status]) => status?.stations.map(
    ({ station, scanned, persisted, held, insert, update, skip }) =>
      ({ stage, station, scanned, persisted, held, inserted: insert, updated: update, skipped: skip })) ?? []);
  for (const [stage, status] of stages) {
    if (status?.error && status.error !== run.error) fields.push({ label: 'รหัสผล ' + stage, value: status.error });
  }
  return {
    id: source + ':' + rowKey, reference: id, occurredAt: run.endedAt ?? run.startedAt, source, category: 'sync',
    actionCode: run.trigger, labelTh: run.trigger === 'AUTO' ? 'ซิงค์ข้อมูลอัตโนมัติ' : 'สั่งซิงค์ข้อมูลทันที',
    actor, outcome: run.error === 'SYNC_RUN_RECOVERY_PENDING' ? 'unknown' : runOutcomes[run.outcome], fields, stations,
  };
}

export function projectSetting(automatic: boolean, at: string, key: string, actor: Actor,
  source: 'setting' | 'archive', reference: string | null): EventDetail {
  return {
    id: source + ':' + key, reference, occurredAt: at, source, category: 'sync',
    actionCode: automatic ? 'AUTO_ENABLED' : 'AUTO_DISABLED',
    labelTh: automatic ? 'เปิดการซิงค์อัตโนมัติ' : 'ปิดการซิงค์อัตโนมัติ',
    actor, outcome: 'success',
    fields: [{ label: 'สถานะอัตโนมัติที่ยืนยัน', value: automatic ? 'เปิดอยู่' : 'ปิดอยู่' }],
  };
}
