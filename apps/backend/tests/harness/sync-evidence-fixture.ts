import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileDirectSyncEvidence } from '../../src/config/sync-evidence.js';
import { websiteProvenance } from '../../src/config/website-sync-contract.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';

const stations = [
  { section: 'center', station: 'CENTER', formId: 1649, formRevision: 11, count: 78 },
  { section: 'arm', station: 'ARM', formId: 1733, formRevision: 21, count: 161 },
  { section: 'boom', station: 'BOOM', formId: 1729, formRevision: 22, count: 86 },
] as const;

const json = (value: unknown) => Buffer.from(JSON.stringify(value) + '\n');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function field(column: string) {
  const match = /^cluster_1_(\d+)_([tnd])$/.exec(column);
  if (!match) throw Error('INVALID_TEST_COLUMN');
  return { sheetNumber: 1, clusterId: Number(match[1]), type: match[2] };
}

function makeFixtureInputs() {
  const receiptStations = stations.map(({ section, station, formId, formRevision, count }) => {
    const selected = [...registry[section].columns, ...websiteProvenance, 'sys_update_term', 'sys_update_user'];
    const names = [...selected, ...Array.from({ length: count - selected.length }, (_, i) => 'fixture_only_' + i)];
    return { station, relation: 'public.report_' + formId, revision: formRevision, status: 'COMPLETE',
      columns: names.map((name, index) => ({
        position: index + 1, name, nullable: name !== 'rep_top_id',
        type: name === 'rep_top_id' || websiteProvenance.some(column => column === name) ? 'integer' :
          name.endsWith('_n') ? 'numeric(19,10)' :
          name.endsWith('_d') || name === 'sys_regist_time' || name === 'sys_update_time' ? 'timestamp without time zone' : 'text',
      })),
      keys: [{ primary: true, unique: true, valid: true, partial: false, expression: false, columns: ['rep_top_id'] }],
      formVerified: true, endOfStream: true, columnsRead: count,
    };
  });
  const factory = { phase: '3A', status: 'COMPLETE', rollback: 'CONFIRMED', close: 'CONFIRMED', sourceWrites: 0, stations: receiptStations };
  const central = { phase: '4', status: 'COMPLETE', commit: 'CONFIRMED', readback: 'CONFIRMED', close: 'CONFIRMED',
    sourceReceiptSha256: sha256(json(factory)), persisted: stations.map(({ section, count }) => ({
      table: 'public.' + section, columnsRead: count, primaryKey: 'rep_top_id', rows: 0,
    })),
  };
  const inventory = { phase: '3B', status: 'COMPLETE', countsComplete: true, logicalCountsComplete: true,
    identityVerified: true, close: 'CONFIRMED', rollback: 'CONFIRMED', sourceWrites: 0,
    snapshot: { sha256: sha256(Buffer.from('synthetic snapshot')) },
    forms: stations.map(({ station, formId }) => ({ station, formId, relation: 'public.report_' + formId, logical: {}, physical: {} })),
  };
  const discovery = { receiptSha256: sha256(json(inventory)), commandExitCode: 0 };
  const mapping = { mapping: { forms: stations.map(({ section, formId, formRevision }) => {
    const { model, serial, points } = registry[section];
    return { station: section, formId, formRevision, status: 'VERIFIED', identity: { model: field(model), serial: field(serial) },
      points: points.map(point => ({ point: point.point_id, status: 'VERIFIED', kind: point.kind, actual: field(point.actual),
        ...(point.kind === 'measurement' ? { std: field(point.std), min: field(point.min), max: field(point.max) } : {}),
      })),
    };
  }) } };
  const latestColumns = { stations: stations.map(({ section, formId, formRevision }) => ({
    station: section, formId, formRevision, columns: registry[section].columns.map(column => ({ column })),
  })) };
  return {
    'factory-latest': factory, 'central-schema': central, 'factory-inventory': inventory,
    'discovery-verification': discovery, 'check-sheet-mapping': mapping, 'latest-columns': latestColumns,
  };
}

export function makeSyncEvidenceFixture() {
  const directory = mkdtempSync(join(realpathSync.native(tmpdir()), 'ireporter-sync-evidence-'));
  const input = makeFixtureInputs();
  const target = 'isolated-synthetic-station-sync';
  function write(version = 1) {
    const entries = Object.entries(input).map(([role, value]) => {
      const bytes = json(value);
      writeFileSync(join(directory, role + '.json'), bytes);
      return { role, sha256: sha256(bytes) };
    });
    const manifest = json({ version, target, entries });
    writeFileSync(join(directory, 'manifest.json'), manifest);
    return {
      enrollment: { directory, manifestSha256: sha256(manifest), target },
      pins: { factory: sha256(json(input['factory-latest'])), central: sha256(json(input['central-schema'])),
        inventory: sha256(json(input['factory-inventory'])), mapping: sha256(json(input['check-sheet-mapping'])),
        columns: sha256(json(input['latest-columns'])) },
    };
  }
  return { directory, input, write, close: () => rmSync(directory, { recursive: true, force: true }) };
}

export function syntheticWebsiteSyncPlan() {
  const fixture = makeSyncEvidenceFixture();
  try {
    const { enrollment, pins } = fixture.write();
    return compileDirectSyncEvidence(enrollment, pins).plans;
  } finally { fixture.close(); }
}
