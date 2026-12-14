import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DatabaseConfig } from '../../../../config/database-config.mjs';
import { createReadOnlyClient, probeSql, verifyProbe } from './database-probe.js';
import { historicalColumnsSql, historicalKeysSql, historicalRelationsSql, isHistoricalFamilyName } from './factory-historical-inventory.js';
import { factoryLatestTargets } from './factory-latest-read.js';
import { type loadDirectSyncEvidence } from './sync-evidence.js';
import { selectPostgresTransport } from './postgres-connection.js';
import { type Form, type Snapshot, formLimit, metadataLimit, normalizeSnapshot } from '../modules/form-monitor/metadata.js';

type Inventory = ReturnType<typeof loadDirectSyncEvidence>['history'];
type Row = Record<string, unknown>;
type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>;

const formsWhere = 'FROM public.def_top WHERE def_top_id=ANY($1::integer[]) OR def_top_org=ANY($2::integer[])';
export const observedFormsSql = `SELECT def_top_id AS id, def_top_org AS original, rev_no AS revision,
  left(def_top_name,513) AS name, public_status::text AS publication, deleted::text ${formsWhere} LIMIT ${formLimit + 1}`;
export const formDefinitionsSql = `SELECT s.def_top_id AS form,s.def_sheet_no AS sheet,s.def_sheet_id AS definition,
  c.cluster_id AS cluster,left(c.cluster_type::text,513) AS type,left(c.cluster_name,513) AS label,
  left(c.cell_addr,513) AS address FROM public.def_sheet s
  LEFT JOIN public.def_cluster c USING(def_sheet_id) WHERE s.def_top_id=ANY($1::integer[])`;

const bounded = (sql: string) => sql + ' LIMIT ' + (metadataLimit + 1);
export const observedRelationsSql = bounded(historicalRelationsSql);
export const observedColumnsSql = bounded(historicalColumnsSql);
export const observedKeysSql = bounded(historicalKeysSql);
export const formScope = (inventory: Inventory) => [inventory.forms.map(form => form.formId), factoryLatestTargets.map(target => target.root)];
export function scopeIdentity(config: DatabaseConfig, address: unknown, oid: unknown) {
  if (typeof address !== 'string' || typeof oid !== 'string' || !/^\d+$/.test(oid))
    throw Error('FORM_MONITOR_IDENTITY_UNCONFIRMED');
  return createHash('sha256')
    .update(JSON.stringify([config.target, config.host, config.port, config.database, config.login, address, oid])).digest('hex');
}
export const databaseOidSql = '(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()) AS "databaseOid"';

export function inventoryBaseline(inventory: Inventory, current: Snapshot): Snapshot {
  return normalizeSnapshot({ ...current, forms: inventory.forms.map(form => ({
    id: form.formId, root: factoryLatestTargets.find(target => target.station === form.station)!.root,
    station: form.station, revision: form.revision, name: null, publication: form.publication, deleted: form.deleted,
    catalog: form.catalog ? { ...form.catalog, incarnation: undefined } : null, columns: form.columns, keys: form.keys,
    sheets: null, definitions: null,
  })) });
}

function group(rows: Row[], field: string) {
  const groups = new Map<unknown, Row[]>();
  for (const row of rows) {
    const key = row[field];
    const items = groups.get(key) ?? [];
    items.push(row);
    groups.set(key, items);
  }
  return groups;
}

async function closeMetadataSession(session: ReturnType<typeof createReadOnlyClient>, began: boolean) {
  try {
    if (began && (await session.query('ROLLBACK')).command !== 'ROLLBACK') throw Error('FORM_MONITOR_ROLLBACK_UNCONFIRMED');
  } finally {
    await endMetadataSession(session);
  }
}

async function endMetadataSession(session: ReturnType<typeof createReadOnlyClient>) {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([session.end(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('FORM_MONITOR_CLOSE_UNCONFIRMED')), 2500);
    })]);
  } catch (error) {
    session.connection.stream.destroy();
    throw error;
  } finally { clearTimeout(timer); }
}

export async function assembleFormMetadata(sql: Query, inventory: Inventory, identity: string, observedAt: string,
  forms: Row[], relations: Row[], columns: Row[], keys: Row[]): Promise<Snapshot> {
  if (forms.length > formLimit || [relations, columns, keys].some(rows => rows.length > metadataLimit))
    throw Error('FORM_MONITOR_QUERY_LIMIT');
  const enrolled = new Map(inventory.forms.map(form => [form.formId, form]));
  if ([...enrolled.keys()].some(id => !forms.some(form => form.id === id))) throw Error('FORM_MONITOR_FORM_MISSING');
  const definitions = (await sql(bounded(formDefinitionsSql), [forms.map(form => form.id)])).rows;
  if (definitions.length > metadataLimit) throw Error('FORM_MONITOR_QUERY_LIMIT');
  const byForm = group(definitions, 'form');
  const byRelation = group(relations, 'table');
  const byColumn = group(columns, 'table');
  const byKey = group(keys, 'table');
  const scoped = forms.map(row => {
    const family = factoryLatestTargets.filter(target => row.id === target.root || row.original === target.root);
    const target = family[0];
    const known = enrolled.get(row.id as number);
    if (family.length !== 1 || (known ? known.station !== target.station || known.revision !== row.revision
      : !isHistoricalFamilyName(target.station, row.name))) throw Error('FORM_MONITOR_FAMILY_UNCONFIRMED');
    const table = 'report_' + row.id;
    const catalog = byRelation.get(table) ?? [];
    if (catalog.length > 1) throw Error('FORM_MONITOR_RELATION_AMBIGUOUS');
    const entries = byForm.get(row.id) ?? [];
    const sheets = [...new Map(entries.map(entry => [entry.definition, { definition: entry.definition, sheet: entry.sheet }])).values()];
    if (row.publication === '2' && row.deleted === '0' && !sheets.length && !known)
      throw Error('FORM_MONITOR_DEFINITIONS_UNCONFIRMED');
    if (!entries.length) {
      // Some historical definitions are no longer present. Their field meanings cannot be compared.
      return { ...row, station: target.station, root: target.root, catalog: catalog[0] ?? null,
        columns: byColumn.get(table) ?? [], keys: byKey.get(table) ?? [], sheets: null, definitions: null } as Form;
    }
    return { ...row, station: target.station, root: target.root, catalog: catalog[0] ?? null,
      columns: byColumn.get(table) ?? [], keys: byKey.get(table) ?? [], sheets,
      definitions: entries.filter(entry => entry.cluster !== null) } as Form;
  });
  return normalizeSnapshot({ identity, observedAt, forms: scoped });
}

export async function readFactoryFormMetadata(config: DatabaseConfig, inventory: Inventory) {
  if (config.target !== 'factory') throw Error('FORM_MONITOR_TARGET_INVALID');
  const transport = selectPostgresTransport('factory', config.host);
  const session = createReadOnlyClient(config, transport);
  const start = performance.now();
  let began = false;
  const sql: Query = (text, params) => {
    if (performance.now() - start >= 25_000) throw Error('FORM_MONITOR_WORK_BUDGET');
    return session.query(text, params);
  };
  try {
    await session.connect();
    const begin = await session.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    began = begin.command === 'BEGIN';
    const probe = await session.query(probeSql);
    if (!began || verifyProbe(probe, config, transport) !== 'OK')
      throw Error('FORM_MONITOR_IDENTITY_UNCONFIRMED');
    await sql('SET LOCAL search_path = pg_catalog');
    await sql('SET LOCAL row_security = off');
    await sql("SET LOCAL statement_timeout = '2500ms'");
    await sql("SET LOCAL lock_timeout = '500ms'");
    await sql("SET LOCAL work_mem = '4MB'");
    const { rows: [boundary] } = await sql(`SELECT transaction_timestamp() AS at,
      current_setting('transaction_isolation') AS isolation, ${databaseOidSql}`);
    if (boundary?.isolation !== 'repeatable read' || !(boundary.at instanceof Date))
      throw Error('FORM_MONITOR_SNAPSHOT_UNCONFIRMED');
    const { rows: forms } = await sql(observedFormsSql, formScope(inventory));
    if (forms.length > formLimit) throw Error('FORM_MONITOR_QUERY_LIMIT');
    const tables = [forms.map(row => 'report_' + row.id)];
    const relations = await sql(observedRelationsSql, tables);
    const columns = await sql(observedColumnsSql, tables);
    const keys = await sql(observedKeysSql, tables);
    const snapshot = await assembleFormMetadata(sql, inventory, scopeIdentity(config, probe.rows[0].address, boundary.databaseOid), boundary.at.toISOString(),
      forms, relations.rows, columns.rows, keys.rows);
    if (performance.now() - start >= 25_000) throw Error('FORM_MONITOR_WORK_BUDGET');
    return snapshot;
  } finally { await closeMetadataSession(session, began); }
}
