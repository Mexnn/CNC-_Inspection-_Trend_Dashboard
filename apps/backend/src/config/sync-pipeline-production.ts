import { statSync } from 'node:fs';
import { loadDatabaseConfig } from '../../../../config/database-config.mjs';
import { createReadOnlyClient, probeSql, verifyProbe } from './database-probe.js';
import { openSyncCommitJournal, websiteSyncPendingFile } from './latest-sync-commit.js';
import { readLatestSyncInterval } from './sync-schedule.js';
import { acquireSyncPipelineLease } from './sync-pipeline-lock.js';
import { maskedSyncError } from './sync-pipeline.js';
import type { SyncStage } from './sync-pipeline-state.js';
import { selectPostgresTransport } from './postgres-connection.js';
import { websiteVerificationIdentitySQL } from './website-connection-verification.js';
import { loadDirectSyncEvidence } from './sync-evidence.js';
import { fullWebsitePlan } from './website-sync-contract.js';
import { readFactoryForWebsite } from './website-sync-source.js';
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

function recordWebsiteSyncStage(report: WebsiteStageReport): SyncStage {
  const source = report.source;
  const snapshot = source?.status === 'COMPLETE' && source.identityVerified && source.rollback === 'CONFIRMED' &&
    source.close === 'CONFIRMED' && source.stations.length === 3 && source.stations.every(item => item.endOfStream)
    ? source.snapshot : null;
  return { ...stageMetadata(report), stations: source?.stations.map(totals => {
    const row = report.stations.find(item => item.station === totals.station)!;
    return { station: row.station, scanned: totals.rows, persisted: row.persistedRows,
      insert: row.persistedParity ? row.insert : 0, update: row.persistedParity ? row.update : 0,
      skip: row.persistedParity ? row.skip : 0, excluded: snapshot ? totals.excluded : null,
      deleteIneligible: row.persistedParity ? row.deleteIneligible : 0, held: row.held, reasons: totals.reasons };
  }) ?? [] };
}

async function recoverPending(path: string) {
  try { statSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw Error('SYNC_PENDING_UNAVAILABLE', { cause: error });
  }
  const config = loadDatabaseConfig('website');
  const reference = canonicalIdentity(config);
  const transport = selectPostgresTransport('website', config.host);
  const db = createReadOnlyClient(config, transport);
  try {
    await db.connect();
    if (verifyProbe(await db.query(probeSql), config, transport) !== 'OK') throw Error('SYNC_PENDING_TARGET_INVALID');
    const { rows: [identity] } = await db.query(websiteVerificationIdentitySQL);
    if (identity?.owner !== reference.expectedDatabaseOwner || identity.marker !== reference.expectedDatabaseMarker ||
      identity.database !== config.database || identity.sessionLogin !== config.login || identity.currentRole !== config.login)
      throw Error('SYNC_PENDING_TARGET_INVALID');
    await openSyncCommitJournal(config, path).reconcile(db.query.bind(db));
  } finally { await db.end(); }
}

type SourceRead = Awaited<ReturnType<typeof readFactoryForWebsite>>;

export function prepareProductionSync(observeSource?: (read: SourceRead) => void) {
  const { source, history, plans } = loadDirectSyncEvidence();
  const factory = loadDatabaseConfig('factory');
  const website = loadDatabaseConfig('website');
  if(factory.host===website.host&&factory.port===website.port&&factory.database===website.database)
    throw Error('DIRECT_TARGETS_NOT_DISTINCT');
  return { acquire: acquireSyncPipelineLease, schedule: {intervalMs:readLatestSyncInterval()},
    async recover() {
      await recoverPending(websiteSyncPendingFile);
    },
    async direct(runId: string): Promise<SyncStage> {
      const report = await syncWebsiteStations({ runId, entryPoint: 'direct-sync', requireExisting: true, plans:plans.map(fullWebsitePlan),
        readSource:async selected=>{
          const read = await readFactoryForWebsite(factory,source,history,selected);
          observeSource?.(read);
          return read;
        } });
      return recordWebsiteSyncStage(report);
    },
  };
}
