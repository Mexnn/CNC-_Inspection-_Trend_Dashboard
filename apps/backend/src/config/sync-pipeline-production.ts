import { statSync } from 'node:fs';
import { loadDatabaseConfig } from '../../../../config/database-config.mjs';
import { createReadOnlyClient, probeSql, verifyProbe } from './database-probe.js';
import { factorySyncPendingFile, openSyncCommitJournal, websiteSyncPendingFile } from './latest-sync-commit.js';
import { syncFullFactoryStations } from './latest-station-transfer.js';
import { acquireSyncPipelineLease } from './sync-pipeline-lock.js';
import { maskedSyncError } from './sync-pipeline.js';
import type { SyncStage } from './sync-pipeline-state.js';
import { createRejectionCollector, createSyncRejectionStore } from './sync-rejection-store.js';
import { selectPostgresTransport } from './postgres-connection.js';
import { websiteVerificationIdentitySQL } from './website-connection-verification.js';
import { readWebsiteSyncSchedule } from './website-sync-scheduler.js';
import { loadSyncEvidence } from './sync-evidence.js';
import { canonicalIdentity, syncWebsiteStations } from './website-sync.js';

function stageStatus(report: { status: string; commit: string; readback: string; succeededAt: string | null }): SyncStage['status'] {
  if (report.status === 'COMPLETE' && report.commit === 'CONFIRMED' && report.readback === 'CONFIRMED' && report.succeededAt)
    return 'COMPLETE';
  if (report.status === 'BUSY') return 'BUSY';
  return report.commit === 'UNCONFIRMED' || report.commit === 'CONFIRMED' ? 'UNCONFIRMED' : 'FAILED';
}

function stageMetadata(report: { status: string; commit: string; readback: string; attemptedAt: string;
  succeededAt: string | null; elapsedMs: number; error: string | null }) {
  const status = stageStatus(report);
  return { status, attempt: report.attemptedAt, success: status === 'COMPLETE' ? report.succeededAt : null,
    elapsedMs: report.elapsedMs, error: report.error ? maskedSyncError(report.error) : null };
}

type WebsiteStageReport = Pick<Awaited<ReturnType<typeof syncWebsiteStations>>,
  'status' | 'commit' | 'readback' | 'attemptedAt' | 'succeededAt' | 'elapsedMs' | 'error' | 'source' | 'stations'>;

export function recordWebsiteSyncStage(id: string, report: WebsiteStageReport,
  collector: ReturnType<typeof createRejectionCollector>, store: ReturnType<typeof createSyncRejectionStore>): SyncStage {
  const source = report.source;
  const snapshot = source?.status === 'COMPLETE' && source.identityVerified && source.rollback === 'CONFIRMED' &&
    source.close === 'CONFIRMED' && source.stations.length === 3 && source.stations.every(item => item.endOfStream)
    ? source.snapshot : null;
  const stage: SyncStage = { ...stageMetadata(report), stations: source?.stations.map(totals => {
    const row = report.stations.find(item => item.station === totals.station)!;
    return { station: row.station, scanned: totals.rows, persisted: row.persistedRows,
      insert: row.persistedParity ? row.insert : 0, update: row.persistedParity ? row.update : 0,
      skip: row.persistedParity ? row.skip : 0, excluded: snapshot ? totals.excluded : null,
      deleteIneligible: row.persistedParity ? row.deleteIneligible : 0, held: row.held, reasons: totals.reasons };
  }) ?? [], rejections: 'UNAVAILABLE' };
  if (snapshot && store.save(id, stage, snapshot.sha256, collector.finish())) stage.rejections = 'AVAILABLE';
  return stage;
}

async function recoverPending(target: 'central' | 'website', path: string) {
  try { statSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw Error('SYNC_PENDING_UNAVAILABLE', { cause: error });
  }
  const config = loadDatabaseConfig(target);
  const reference = target === 'website' ? canonicalIdentity(config) : null;
  const transport = selectPostgresTransport(target, config.host);
  const db = createReadOnlyClient(config, transport);
  try {
    await db.connect();
    if (verifyProbe(await db.query(probeSql), config, transport) !== 'OK') throw Error('SYNC_PENDING_TARGET_INVALID');
    if (reference) {
      const { rows: [identity] } = await db.query(websiteVerificationIdentitySQL);
      if (identity?.owner !== reference.expectedDatabaseOwner || identity.marker !== reference.expectedDatabaseMarker ||
        identity.database !== config.database || identity.sessionLogin !== config.login || identity.currentRole !== config.login)
        throw Error('SYNC_PENDING_TARGET_INVALID');
    }
    await openSyncCommitJournal(config, path).reconcile(db.query.bind(db));
  } finally { await db.end(); }
}

export function prepareProductionSync() {
  const { factory, central, history, plans } = loadSyncEvidence();
  const rejections = createSyncRejectionStore();

  return { acquire: acquireSyncPipelineLease, schedule: readWebsiteSyncSchedule(),
    pruneRejections: rejections.prune,
    async recover() {
      await recoverPending('central', factorySyncPendingFile);
      await recoverPending('website', websiteSyncPendingFile);
    },
    async sync1(): Promise<SyncStage> {
      const report = await syncFullFactoryStations(factory, central, history, { entryPoint: 'factory-sync-scheduler' });
      return { ...stageMetadata(report), stations: report.stations.map(row => ({
        station: row.station, scanned: Number(row.sourceRowsRead), persisted: row.persistedRows,
        insert: row.persistedActions?.inserted ?? 0, update: row.persistedActions?.updated ?? 0,
        skip: row.persistedActions?.skipped ?? 0, excluded: null, deleteIneligible: 0,
        held: row.conflicts ?? 0, reasons: {},
      })) };
    },
    async sync2(id: string): Promise<SyncStage> {
      const collector = createRejectionCollector();
      const report = await syncWebsiteStations({ entryPoint: 'website-sync-scheduler', requireExisting: true, collectRejection: collector.add, plans });
      return recordWebsiteSyncStage(id, report, collector, rejections);
    },
  };
}
