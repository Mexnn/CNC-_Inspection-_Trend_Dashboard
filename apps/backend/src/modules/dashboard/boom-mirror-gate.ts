import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { ReadDatabase } from './contracts.js';
import { boomMirrorMatchesSchema } from './boom-mirror-preview.js';
import { registry } from './point-registry.js';

export type BoomEndpoint = { host:string; port:number; database:string };
export type BoomDestination = BoomEndpoint & { username:string; owner:string; marker:string };
type Endpoint = BoomEndpoint;
type Destination = BoomDestination;
type Identity = Destination & {
  read_only:string; isolation:string; timeout_ms:number; privileged:boolean;
};
export const boomModels = ['13T','20T','25T','35T'] as const;
type Model = typeof boomModels[number];
type ModelEvidence = Readonly<{ count:number; digest:string }>;
export type BoomMirrorGroup = ModelEvidence & {model:string};
export type BoomModelEvidence = Record<Model,ModelEvidence>;
export const emptyBoomDigest = createHash('sha256').digest('hex');
const emptyModel = { count:0, digest:emptyBoomDigest };
const allowedModels = new Set<string>(boomModels);

export function validBoomModelEvidence(value: ModelEvidence | undefined): boolean {
  return !!value && Number.isSafeInteger(value.count) && value.count >= 0 &&
    typeof value.digest === 'string' && /^[a-f0-9]{64}$/.test(value.digest) &&
    (value.count === 0) === (value.digest === emptyBoomDigest);
}

export function completeBoomMirrorEvidence(rows: readonly BoomMirrorGroup[]): BoomModelEvidence | null {
  const byModel = new Map<string,ModelEvidence>();
  for (const {model,count,digest} of rows) {
    const evidence = {count,digest};
    if (!allowedModels.has(model) || byModel.has(model) || count === 0 || !validBoomModelEvidence(evidence)) return null;
    byModel.set(model,evidence);
  }
  // GROUP BY omits empty Models. Supply the canonical proof only for absent groups.
  return Object.fromEntries(boomModels.map(model => [model,byModel.get(model) ?? emptyModel])) as BoomModelEvidence;
}

export type BoomMirrorCandidate = {
  // Pins come from independent Website and Factory configuration, never from the probe.
  destination: Destination;
  factory: Endpoint;
  // Independent Factory-origin evidence for the exact expected Mirror rows.
  approvedSnapshot: Readonly<BoomModelEvidence>;
  readTransaction<T>(read: (db: ReadDatabase) => Promise<T>, signal?:AbortSignal): Promise<T>;
};

const identitySql = `SELECT inet_server_addr()::text AS host, inet_server_port() AS port,
  current_database() AS database, current_user AS username,
  pg_get_userbyid(datdba) AS owner, shobj_description(oid,'pg_database') AS marker,
  current_setting('transaction_read_only') AS read_only,
  current_setting('transaction_isolation') AS isolation,
  (SELECT setting::integer FROM pg_catalog.pg_settings WHERE name='statement_timeout') AS timeout_ms,
  (SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
   FROM pg_catalog.pg_roles WHERE rolname=current_user) AS privileged
  FROM pg_catalog.pg_database WHERE datname=current_database()`;

const schemaSql = `SELECT a.attname AS name, pg_catalog.format_type(a.atttypid,a.atttypmod) AS type
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
  WHERE c.oid=pg_catalog.to_regclass($1) AND c.relkind='r' AND NOT c.relrowsecurity
    AND pg_catalog.has_schema_privilege(n.oid,'USAGE')
    AND pg_catalog.has_table_privilege(c.oid,'SELECT')
    AND NOT pg_catalog.has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
    AND NOT pg_catalog.has_any_column_privilege(c.oid,'INSERT,UPDATE')
    AND a.attnum>0 AND NOT a.attisdropped AND a.attnotnull
    AND (SELECT count(DISTINCT k.attname) FROM pg_catalog.pg_index i
         JOIN pg_catalog.pg_attribute k ON k.attrelid=c.oid AND k.attnum=i.indkey[0]
         WHERE i.indrelid=c.oid AND i.indisunique AND i.indisvalid
           AND i.indnkeyatts=1 AND i.indpred IS NULL AND k.attname IN ('lineage_id','rep_top_id'))=2`;

// Tie approval to the rows actually served, including specifications and lineage.
// Sorting by the unique lineage ID makes the digest independent of physical row order.
const snapshotSql = `SELECT model, count(*)::int AS count,
    encode(sha256(convert_to(string_agg(encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),
      'hex'),'' ORDER BY lineage_id),'UTF8')),'hex') AS digest
  FROM ${registry.boom.table} r GROUP BY model`;

function sameEndpoint(actual: Endpoint, expected: Endpoint): boolean {
  return actual.host?.replace(/\/(32|128)$/,'') === expected.host &&
    actual.port === expected.port && actual.database === expected.database;
}

function isPinnedEndpoint(endpoint: Endpoint | undefined): endpoint is Endpoint {
  return Boolean(endpoint && isIP(endpoint.host) && Number.isInteger(endpoint.port) &&
    endpoint.port >= 1 && endpoint.port <= 65535 && endpoint.database);
}

export async function readReadyBoomMirror<T>(
  candidate: BoomMirrorCandidate | undefined,
  read: (db: ReadDatabase) => Promise<T>,
  signal?:AbortSignal,
): Promise<T | null> {
  if (signal?.aborted || !candidate?.approvedSnapshot) return null;
  const { destination, factory, approvedSnapshot } = candidate;
  if (Object.keys(approvedSnapshot).length !== boomModels.length ||
      !boomModels.every(model => Object.hasOwn(approvedSnapshot,model) && validBoomModelEvidence(approvedSnapshot[model]))) return null;
  if (!isPinnedEndpoint(destination) || !destination.marker || !destination.owner || !destination.username ||
      !isPinnedEndpoint(factory) || sameEndpoint(destination,factory) ||
      typeof candidate.readTransaction !== 'function') return null;

  try {
    const result=await candidate.readTransaction(async db => {
      if(signal?.aborted)return null;
      const [identity] = await db.query<Identity>(identitySql,[]);
      if (signal?.aborted || !identity || !sameEndpoint(identity,destination) || sameEndpoint(identity,factory) ||
          identity.username !== destination.username || identity.owner !== destination.owner ||
          identity.marker !== destination.marker || identity.privileged !== false ||
          identity.read_only !== 'on' || identity.isolation !== 'repeatable read' ||
          !(identity.timeout_ms > 0 && identity.timeout_ms <= 6500)) return null;

      const columns = await db.query<{name:string;type:string}>(schemaSql,[registry.boom.table]);
      if (signal?.aborted || !boomMirrorMatchesSchema(new Map(columns.map(({name,type})=>[name,type])))) return null;

      const snapshots = await db.query<BoomMirrorGroup>(snapshotSql,[]);
      const observed = completeBoomMirrorEvidence(snapshots);
      if (signal?.aborted || !observed) return null;
      for (const model of boomModels) {
        const actual = observed[model];
        const expected = approvedSnapshot[model];
        if (actual.count !== expected.count || actual.digest !== expected.digest) return null;
      }

      return read({
        choiceStorage:'versioned-boom-mirror',
        query:db.query.bind(db),
        queryLive:db.queryLive?.bind(db),
      });
    },signal);
    return signal?.aborted ? null : result;
  } catch {
    // A failed probe or read never publishes BOOM or exposes connection details.
    return null;
  }
}
