import { boomFields, boomMapping } from './boom-mapping.js';

export type SourceBoomDocument = {
  id: string;
  original: string;
  revision: number;
  form: number;
  registeredAt: string | null;
  updatedAt: string | null;
  status: string | null;
  deleted: string | null;
  cells: Readonly<Record<number, string | null>>;
};
export type BoomMirrorRow = {
  rep_top_id: string;
  lineage_id: string;
  revision: number;
  source_form_id: number;
  source_mapping: string;
  model: string;
  serial: string;
  inspection_date: string;
  sys_regist_time: string;
  sys_update_time: string;
  values: Record<string, string | 0 | 1>;
};
type IneligibleReason = 'unmapped-form' | 'missing-data' | 'invalid-status' | 'invalid-spec' | 'spec-conflict';
export type BoomEligibility = { state:'eligible'; row:BoomMirrorRow } |
  { state:'deleted' } | { state:'ineligible'; reason:IneligibleReason; pointId?:string };

const models = new Set(['13T', '20T', '25T', '35T']);
const decimal = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
const decimalPattern = new RegExp(`^${decimal}$`);
const specPattern = new RegExp(
  `^(?:Ø\\s*)?(${decimal})\\s*(?:mm\\.?\\s*)?\\(\\s*(${decimal})\\s*,\\s*(${decimal})\\s*\\)$`, 'iu',
);

// The report projection uses numeric(19,10). Compare in exact decimal units
// and reject excess scale rather than rounding source values into eligibility.
const scale = 10;
const one = 10n ** BigInt(scale);
function units(text: string): bigint | null {
  if (text.length > 24 || !decimalPattern.test(text)) return null;
  const [whole = '', fraction = ''] = text.replace(/^[+-]/,'').split('.');
  if (fraction.length > scale || whole.replace(/^0+/,'').length > 9) return null;
  const value = BigInt(whole + fraction.padEnd(scale,'0'));
  return text.startsWith('-') ? -value : value;
}
function validDate(value: string): boolean {
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
function inspectionDate(raw: string): string | null {
  const match = /^(\d{4})[/-](\d{2})[/-](\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const gregorian = year >= 2443 && year <= 2743 ? year - 543 : year;
  if (gregorian < 1900 || gregorian > 2200) return null;
  const date = `${gregorian}-${match[2]}-${match[3]}`;
  return validDate(date) ? date : null;
}
function isTimestamp(value: string | null): value is string {
  return value !== null && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}$/.test(value)
    && validDate(value.slice(0,10));
}

export function normalizeBoomInspection(document: SourceBoomDocument, mappings: ReadonlyMap<number,string>): BoomEligibility {
  if (document.deleted === '1') return { state:'deleted' };
  if (document.deleted !== '0' || (document.status !== '1' && document.status !== '4')) {
    return { state:'ineligible', reason:'invalid-status' };
  }
  const mapping = mappings.get(document.form);
  if (!mapping) return { state:'ineligible', reason:'unmapped-form' };
  const cell = (index: number) => document.cells[index]?.trim() ?? '';
  const model = cell(boomFields.model);
  const serial = cell(boomFields.serial);
  const date = inspectionDate(cell(boomFields.date));
  if (!models.has(model) || !serial || serial.length > 300 || !date ||
      !isTimestamp(document.registeredAt) || !isTimestamp(document.updatedAt)) {
    return { state:'ineligible', reason:'missing-data' };
  }
  const values: BoomMirrorRow['values'] = {};
  for (const point of boomMapping) {
    const actual = cell(point.actual);
    if (point.kind === 'choice') {
      const choice = units(actual);
      if (choice !== one && choice !== 2n * one) {
        return { state:'ineligible', reason:'missing-data' };
      }
      values[point.id + '_actual'] = choice === one ? 1 : 0;
      continue;
    }

    const std = cell(point.std), min = cell(point.min), max = cell(point.max);
    if (!actual || !std || !min || !max) return { state:'ineligible', reason:'missing-data' };
    const spec = specPattern.exec(std);
    const low = units(min), high = units(max);
    if (units(actual) === null || !spec || low === null || high === null || low > high) {
      return { state:'ineligible', reason:'invalid-spec', pointId:point.id };
    }
    const nominal = units(spec[1]!), a = units(spec[2]!), b = units(spec[3]!);
    if (nominal === null || a === null || b === null) return { state:'ineligible', reason:'invalid-spec', pointId:point.id };
    const [lower,upper] = a <= b ? [a,b] : [b,a];
    if (nominal + lower !== low || nominal + upper !== high) {
      return { state:'ineligible', reason:'spec-conflict', pointId:point.id };
    }
    Object.assign(values, {
      [point.id + '_actual']:actual, [point.id + '_std']:std,
      [point.id + '_min']:min, [point.id + '_max']:max,
    });
  }

  return { state:'eligible', row:{
    rep_top_id:document.id, lineage_id:document.original, revision:document.revision,
    source_form_id:document.form, source_mapping:'choice-v2:'+mapping,
    model, serial, inspection_date:date, sys_regist_time:document.registeredAt,
    sys_update_time:document.updatedAt, values,
  }};
}
