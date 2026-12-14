import { normalizeSnapshot, stations, type Form, type Snapshot } from '../../src/modules/form-monitor/metadata.js';

const mappedColumns = () => new Set(['rep_top_id', 'cluster_1_0_t']);
export const mapped = { CENTER: mappedColumns(), ARM: mappedColumns(), BOOM: mappedColumns() };
export function form(station: Form['station'], root: number): Form {
  return {
    station, root, id: root, revision: 1, name: station, deleted: '0', publication: '2',
    catalog: { kind: 'r', persistence: 'p', inherited: false, incarnation: String(root) },
    columns: [{ name: 'rep_top_id', position: 1, type: 'integer', nullable: false },
      { name: 'cluster_1_0_t', position: 2, type: 'text', nullable: true }],
    keys: [{ name: 'report_' + root + '_pkey', primary: true, unique: true, valid: true,
      partial: false, expression: false, columns: ['rep_top_id'] }],
    sheets: [{ sheet: 1, definition: root }],
    definitions: [{ sheet: 1, definition: root, cluster: 0, label: 'Reference', type: 'Text', address: 'A1' }],
  };
}
export function snapshot(forms = stations.map((station, index) => form(station, index + 1)),
  observedAt = '2026-12-14T07:00:00.000Z'): Snapshot {
  return normalizeSnapshot({ identity: 'a'.repeat(64), observedAt, forms });
}
