import { Client, type ClientConfig } from 'pg';
import {
  boomClusterIds, boomFormFingerprint, boomFormLimit, boomFormOrigin, coversBoomFormHistory,
  verifiedBoomMapping, type BoomFormField,
} from './boom-mapping.js';
import type { SourceBoomDocument } from './boom-inspection.js';
import { planBoomSync, type BoomRead, type BoomSyncState } from './boom-sync.js';

type Identity = { host:string; port:number; database:string; user:string };
type FactoryConnection = Identity & { password:string; ssl?:ClientConfig['ssl'] };
type CatalogField = BoomFormField & { form:number };
type Form = { form:number; revision:number; deleted:string; publication:string; template:string|null; named_boom:boolean };
type SourceRow = Omit<SourceBoomDocument,'cells'> & { cells:SourceBoomDocument['cells'] | null };

const pageSize = 100;
const maxPages = 50;
export const boomPollIntervalMs = 15_000;

const identitySql = `SELECT inet_server_addr()::text AS host, inet_server_port() AS port,
  current_database() AS database, current_user AS "user",
  current_setting('transaction_read_only') AS read_only`;

const formsSql = `SELECT def_top_id AS form, rev_no AS revision, deleted::text, public_status::text AS publication,
  def_top_name ILIKE '%BOOM%' AS named_boom,
  CASE WHEN octet_length(def_file) BETWEEN 1 AND 1048576 THEN encode(sha256(def_file),'hex') END AS template
  FROM public.def_top WHERE def_top_org=$1
  ORDER BY def_top_id LIMIT ${boomFormLimit + 1}`;
const fieldsSql = `SELECT s.def_top_id AS form,c.cluster_id,c.cluster_type,c.cell_addr,
  md5(c.input_parameter::text) AS params FROM public.def_sheet s
  JOIN public.def_cluster c USING(def_sheet_id)
  WHERE s.def_top_id=ANY($1::int[]) AND s.def_sheet_no=1 AND c.cluster_id=ANY($2::int[])
  ORDER BY s.def_top_id,c.cluster_id LIMIT 6001`;
const sourceCountSql = `SELECT count(*)::int AS total FROM (
  SELECT 1 FROM public.rep_top WHERE def_top_id=ANY($1::integer[]) LIMIT ${pageSize * maxPages}
) scoped_versions`;

// Master report ID and Form lineage come from rep_top. Reading the actual
// report cells works even for Forms without a report_<form> projection.
const documentsSql = `WITH page AS (
    SELECT rep_top_id,rep_top_org,rev_no,def_top_id,edit_refer_status,deleted,
           sys_regist_time,sys_update_time
    FROM public.rep_top
    WHERE def_top_id=ANY($1::integer[]) AND rep_top_id>$2::integer
    ORDER BY rep_top_id LIMIT $3
  )
  SELECT p.rep_top_id::text AS id,p.rep_top_org::text AS original,p.rev_no AS revision,
    p.def_top_id AS form,p.edit_refer_status::text AS status,p.deleted::text,
    to_char(p.sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS "registeredAt",
    to_char(p.sys_update_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS "updatedAt",
    payload.cells
  FROM page p LEFT JOIN LATERAL (
    SELECT CASE WHEN count(*)=count(DISTINCT c.cluster_id)
      THEN jsonb_object_agg(c.cluster_id,CASE WHEN octet_length(c.input_value::text)<=512
        THEN c.input_value::text END) END AS cells
    FROM public.rep_sheet s JOIN public.rep_cluster c USING(rep_sheet_id)
    JOIN public.def_sheet d ON d.def_top_id=p.def_top_id AND d.def_sheet_no=1
    JOIN public.def_cluster definition ON definition.def_sheet_id=d.def_sheet_id
      AND definition.cluster_id=c.cluster_id AND definition.cluster_type=c.cluster_type
    WHERE s.rep_top_id=p.rep_top_id AND s.rep_sheet_no=1 AND c.cluster_id=ANY($4::int[])
    AND p.def_top_id=ANY($5::int[]) AND p.deleted=0
  ) payload ON true ORDER BY p.rep_top_id`;

/** Read-only staging adapter. It is deliberately separate from the Dashboard DB client. */
export async function readBoomFactory(connection: FactoryConnection, expected: Identity): Promise<BoomRead> {
  if (!connection.password || connection.host !== expected.host || connection.port !== expected.port ||
      connection.database !== expected.database || connection.user !== expected.user) {
    return { state:'unavailable' };
  }

  const client = new Client({
    ...connection,
    connectionTimeoutMillis:5_000,
    query_timeout:4_000,
    options:'-c default_transaction_read_only=on -c statement_timeout=3000 -c lock_timeout=500 -c idle_in_transaction_session_timeout=8000',
  });
  // Surface failures as a stale read. Driver errors may contain private metadata.
  let failed = false;
  client.on('error', () => { failed = true; });
  let result: BoomRead = { state:'unavailable' };
  let begun = false;
  const deadline = performance.now() + boomPollIntervalMs;
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    begun = true;
    const identity = (await client.query<Identity & { read_only:string }>(identitySql)).rows[0];
    if (!identity || identity.host?.replace(/\/(32|128)$/,'') !== expected.host || identity.port !== expected.port ||
        identity.database !== expected.database || identity.user !== expected.user || identity.read_only !== 'on') {
      return result;
    }

    const forms = (await client.query<Form>(formsSql,[boomFormOrigin])).rows;
    const ids = forms.map(form => form.form);
    if (!coversBoomFormHistory(ids) || forms.some(form => form.named_boom !== true)) return result;
    const fields = (await client.query<CatalogField>(fieldsSql,[ids,boomClusterIds])).rows;
    if (fields.length > 6000) return result;
    const fieldsByForm = new Map<number,CatalogField[]>();
    for (const field of fields) {
      const formFields = fieldsByForm.get(field.form) ?? [];
      formFields.push(field);
      fieldsByForm.set(field.form,formFields);
    }
    const mappings = new Map<number,string>();
    for (const { form,revision,deleted,publication,template } of forms) {
      if (deleted !== '0' || publication !== '2') continue;
      const fingerprint = boomFormFingerprint(fieldsByForm.get(form) ?? []);
      const mapping = verifiedBoomMapping(form,revision,fingerprint,template);
      if (mapping) mappings.set(form,mapping);
    }

    // The independent count uses the whole Form scope in the same Source snapshot.
    // A short page alone does not prove that the scan returned all versions.
    const [{ total } = { total:-1 }] = (await client.query<{total:number}>(sourceCountSql,[ids])).rows;
    if (!Number.isSafeInteger(total) || total < 0 || total >= pageSize * maxPages) return result;
    const documents: SourceBoomDocument[] = [];
    let after = '0';
    const mappedIds = [...mappings.keys()];
    for (let page = 0; page < maxPages; page++) {
      if (performance.now() >= deadline) return result;
      const { rows } = await client.query<SourceRow>(documentsSql,[ids,after,pageSize,boomClusterIds,mappedIds]);
      for (const row of rows) documents.push({ ...row, cells:row.cells ?? {} });
      if (rows.length < pageSize) {
        if (documents.length === total) {
          result = { state:'read', documents, mappings, coverage:{endOfSource:true,formIds:ids,reportVersions:total} };
        }
        break;
      }
      after = rows[rows.length-1]!.id;
    }
  } catch {
    failed = true;
  } finally {
    try {
      if (begun) await client.query('ROLLBACK');
    } catch {
      failed = true;
    }
    try {
      await client.end();
    } catch {
      failed = true;
    }
  }
  return failed ? { state:'unavailable' } : result;
}

/** A single process stages at most one scan. The caller decides when to publish a plan. */
export function createBoomSyncPreview(read: () => Promise<BoomRead>) {
  let inFlight: Promise<BoomSyncState> | undefined;
  return {
    poll(previous: BoomSyncState): Promise<BoomSyncState> {
      if (inFlight) return inFlight;
      const cycle = Promise.resolve().then(read)
        .then(source => planBoomSync(previous,source), () => planBoomSync(previous,{ state:'unavailable' }));
      inFlight = cycle;
      const clear = () => { inFlight = undefined; };
      void cycle.then(clear,clear);
      return cycle;
    },
  };
}
