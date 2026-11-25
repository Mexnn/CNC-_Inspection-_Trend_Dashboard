import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { z } from 'zod';

const originals = { center: 893, arm: 1394, boom: 1389 };
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const evidence = z.string().trim().min(1).max(1024);
const id = z.int().min(1).max(2147483647);
const field = z.strictObject({ sheetNumber: id, clusterId: z.int().min(0).max(2147483647), fieldType: evidence });
const point = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,42}$/),
  kind: z.enum(['measurement', 'choice']),
  bindings: z.strictObject({ actual: field, std: field.optional(), min: field.optional(), max: field.optional() }),
  evidence,
});
const stationSchema = z.strictObject({
  originalFormId: id, formId: id, formRevision: id, publication: z.literal('2'), deleted: z.literal(false),
  definitionFingerprint: z.string().regex(/^definition-v1:[a-f0-9]{64}$/),
  schemaVersion: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  evidence, points: z.array(point).min(1).max(250),
});
const manifestSchema = z.strictObject({
  scope: z.enum(['sec325-station-reviewed', 'sec325-station-fixture']),
  sourceDigest: sha256,
  stations: z.strictObject({ center: stationSchema, arm: stationSchema, boom: stationSchema }),
});
const valueKeys = { actual: 'actual', std: 'std', min: 'minimum', max: 'maximum' };
const invalidManifest = () => Error('WEBSITE_MIGRATION_STATION_MANIFEST');
const digest = text => createHash('sha256').update(text).digest('hex');
const jsonSql = value => `convert_from(decode('${Buffer.from(JSON.stringify(value)).toString('hex')}','hex'),'UTF8')::jsonb`;

function pointColumns(station) {
  const columns = new Map();
  for (const item of station.points) {
    const choice = item.kind === 'choice';
    const roles = Object.keys(valueKeys).filter(role => item.bindings[role]);
    if (choice && roles.length !== 1) throw invalidManifest();
    for (const role of roles) {
      const name = `${item.id}_${choice ? 'choice' : role}`;
      if (columns.has(name)) throw invalidManifest();
      columns.set(name, {
        type: choice ? 'smallint' : 'numeric',
        key: choice ? 'outcome' : valueKeys[role],
        point: item.id,
      });
    }
  }
  return columns;
}

function generatedColumn(name, { type, key, point: pointId }) {
  return `"${name}" ${type} GENERATED ALWAYS AS ((point_values->'${pointId}'->>'${key}')::${type}) STORED`;
}

export function parseStationManifest(value) {
  const result = manifestSchema.safeParse(value);
  if (!result.success) throw invalidManifest();
  for (const [station, original] of Object.entries(originals)) {
    const entry = result.data.stations[station];
    if (entry.originalFormId !== original || (entry.formRevision === 1) !== (entry.formId === original) ||
        new Set(entry.points.map(item => item.id)).size !== entry.points.length || pointColumns(entry).size > 1000)
      throw invalidManifest();
  }
  return result.data;
}

const tableSql = (station, schema) => {
  const table = `factory_v2.${station}_inspection`;
  const columns = [...pointColumns(schema)].map(([name, column]) => '  ' + generatedColumn(name, column));
  return `CREATE TABLE ${table} (
  source_id bigint NOT NULL,
  station factory_v2.station_code NOT NULL CHECK (station='${station}'),
  original_form_id bigint NOT NULL CHECK (original_form_id=${schema.originalFormId}),
  form_id bigint NOT NULL,
  form_revision integer NOT NULL,
  original_id bigint NOT NULL,
  report_id bigint NOT NULL,
  report_revision integer NOT NULL,
  model text,
  serial text,
  registered_local timestamp,
  updated_local timestamp,
  source_status text NOT NULL CHECK (source_status='4'),
  outcome smallint CHECK (outcome IN (0,1)),
  mapping_version text,
  schema_version text NOT NULL,
  raw_id bigint NOT NULL,
  processing_id bigint NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  point_values jsonb NOT NULL CHECK (jsonb_typeof(point_values)='object'),
${columns.join(',\n')},
  PRIMARY KEY (source_id, original_id),
  FOREIGN KEY (source_id, station, original_id) REFERENCES factory_v2.document_lineage,
  FOREIGN KEY (processing_id, raw_id) REFERENCES factory_v2.processing_result(processing_id, raw_id),
  FOREIGN KEY (processing_id, source_id, station) REFERENCES factory_v2.processing_result(processing_id, source_id, station),
  FOREIGN KEY (raw_id, source_id, station, original_id) REFERENCES factory_v2.raw_observation(raw_id, source_id, station, original_id)
);
CREATE INDEX ON ${table} (source_id, registered_local DESC, report_id DESC);
CREATE INDEX ON ${table} (source_id, model, registered_local DESC, report_id DESC);
GRANT SELECT (source_id, station, report_id, registered_local, model, serial, outcome, point_values)
  ON ${table} TO phase03_api;
GRANT SELECT ON ${table} TO phase03_reader;
`;
};

const base = () => readFileSync(new URL('./station-serving.sql', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function installRelease(station, manifest) {
  const entry = manifest.stations[station];
  const release = jsonSql(entry);
  return `INSERT INTO factory_v2.station_schema_release
  (station, source_key, fixture_only, schema_version, form_id, form_revision, definition_fingerprint, manifest_sha256, manifest)
VALUES ('${station}','${manifest.sourceDigest}',${manifest.scope === 'sec325-station-fixture'},'${entry.schemaVersion}',
  ${entry.formId},${entry.formRevision},'${entry.definitionFingerprint}','${digest(JSON.stringify(entry))}',${release});`;
}

export function renderStationServing(value) {
  const manifest = parseStationManifest(value);
  return Object.entries(manifest.stations).map(([station, schema]) => tableSql(station, schema)).join('\n') +
    base() + Object.keys(originals).map(station => installRelease(station, manifest)).join('\n') + '\n';
}

export function describeStationColumns(manifest) {
  return Object.fromEntries(Object.entries(manifest.stations).map(([station, schema]) => [
    station, Object.fromEntries([...pointColumns(schema)].map(([name, column]) => [name, column.type])),
  ]));
}

export function planStationEvolution(before, after, station) {
  const previous = parseStationManifest(before);
  const replacement = parseStationManifest(after);
  const old = previous.stations[station];
  const next = replacement.stations[station];
  const unsupported = () => Error('WEBSITE_MIGRATION_STATION_ADDITIVE_ONLY');
  if (!Object.hasOwn(originals, station) || previous.scope !== replacement.scope ||
      previous.sourceDigest !== replacement.sourceDigest || next.schemaVersion === old.schemaVersion ||
      next.formRevision < old.formRevision || Object.keys(originals).some(key => key !== station &&
        digest(JSON.stringify(previous.stations[key])) !== digest(JSON.stringify(replacement.stations[key]))))
    throw unsupported();
  const oldColumns = pointColumns(old);
  const newColumns = pointColumns(next);
  if ([...oldColumns].some(([name, column]) => JSON.stringify(column) !== JSON.stringify(newColumns.get(name))))
    throw unsupported();
  const additions = [...newColumns].filter(([name]) => !oldColumns.has(name));
  const table = `factory_v2.${station}_inspection`;
  const oldSha = digest(JSON.stringify(old));
  const nextSha = digest(JSON.stringify(next));
  const pin = `station='${station}' AND source_key='${previous.sourceDigest}' AND manifest_sha256='${oldSha}' AND fixture_only=${previous.scope === 'sec325-station-fixture'}`;
  const body = `SET LOCAL ROLE phase03_migrator;
DO $station_evolution$
BEGIN
  PERFORM 1 FROM factory_v2.station_schema_release WHERE ${pin} FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WEBSITE_MIGRATION_STATION_RELEASE_CHANGED'; END IF;
END
$station_evolution$;
${additions.map(([name, column]) => `ALTER TABLE ${table} ADD COLUMN ${generatedColumn(name, column)};`).join('\n')}
UPDATE factory_v2.station_schema_release
  SET schema_version='${next.schemaVersion}',form_id=${next.formId},form_revision=${next.formRevision},
    definition_fingerprint='${next.definitionFingerprint}',manifest_sha256='${nextSha}',manifest=${jsonSql(next)}
  WHERE ${pin};
`;
  return { station, version: next.schemaVersion, sha256: digest(body), body,
    addedColumns: Object.fromEntries(additions.map(([name, column]) => [name, column.type])) };
}
