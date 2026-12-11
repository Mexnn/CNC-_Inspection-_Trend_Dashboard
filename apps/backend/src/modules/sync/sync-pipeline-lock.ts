import { loadDatabaseConfig } from '../../../../../config/database-config.mjs';
import { createReadOnlyClient, probeSql, verifyProbe } from '../../config/database-probe.js';
import { selectPostgresTransport } from '../../config/postgres-connection.js';
import { websiteVerificationIdentitySQL } from '../../config/website-connection-verification.js';
import { canonicalIdentity } from '../../config/website-sync.js';

export interface SyncPipelineLease {
  verify(): Promise<void>;
  close(): Promise<void>;
}

/** Shared through the enrolled Website database by the worker and maintenance CLI. */
async function acquire(key: number, load: typeof loadDatabaseConfig, onLost?: () => void): Promise<SyncPipelineLease> {
  const config = load('website');
  if (config.target !== 'website') throw Error('SYNC_PIPELINE_TARGET_INVALID');
  const reference = canonicalIdentity(config);
  const transport = selectPostgresTransport('website', config.host);
  const client = createReadOnlyClient(config, transport);
  let alive = true, held = false;
  const lost = () => {
    if (!alive) return;
    alive = false;
    if (held) onLost?.();
  };
  client.once('error', lost);
  client.once('end', lost);
  async function verify() {
    if (!alive || verifyProbe(await client.query(probeSql), config, transport) !== 'OK')
      throw Error('SYNC_PIPELINE_CONNECTION_LOST');
  }
  try {
    await client.connect();
    await verify();
    const {rows:[identity]}=await client.query(websiteVerificationIdentitySQL);
    if(identity?.owner!==reference.expectedDatabaseOwner||identity.marker!==reference.expectedDatabaseMarker)
      throw Error('SYNC_PIPELINE_TARGET_INVALID');
    const { rows: [row] } = await client.query('SELECT pg_catalog.pg_try_advisory_lock($1::integer,$2::integer) AS acquired',
      [0x49525054, key]);
    if (row?.acquired !== true) throw Error('SYNC_PIPELINE_BUSY');
    held = true;
    return { verify, close: () => { held = false; return client.end(); } };
  } catch (error) {
    await client.end().catch(() => undefined);
    if (error instanceof Error && error.message === 'SYNC_PIPELINE_BUSY') throw error;
    throw Error('SYNC_PIPELINE_LOCK_UNAVAILABLE', { cause: error });
  }
}

export function acquireSyncPipelineLease(load = loadDatabaseConfig) {
  return acquire(8, load);
}

/** The managed process is the only writer of the durable Admin state. */
export function acquireSyncWorkerOwnership(onLost: () => void, load = loadDatabaseConfig) {
  return acquire(9, load, onLost);
}
