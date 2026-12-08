import type { DistributionVehicle, MeasurementSample } from './distribution-types';

const cohortLimit = 30;
type Category = 'belowMin' | 'minSide' | 'middle' | 'maxSide' | 'aboveMax';
type Direction = 'min' | 'middle' | 'max' | 'tie';
type Decimal = { coefficient: bigint; scale: number; text: string };
type Bounds = { min: Decimal; max: Decimal };
type Plot = {
  min: string;
  max: string;
  origin: number;
  width: number;
  domain: [number, number];
} & ({ kind: 'density'; points: { x: number; y: number }[] } | { kind: 'point'; x: number; value: string });

export type DistributionAnalysis = {
  selected: number;
  valid: number;
  counts: Record<Category, number> & { unavailable: number };
  quality: { ok: number; ng: number; unknown: number };
  contradictions: number;
  direction: { min: number; middle: number; max: number; leader: Direction } | null;
  complete: boolean;
  issue: 'cohort' | 'mixed' | 'empty' | 'plot' | null;
  plot: Plot | null;
};

function decimal(raw: string | null): Decimal | null {
  const value = raw?.trim();
  const match = value?.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match || !value || !(match[2] || match[3]) || !Number.isFinite(Number(value))) return null;
  const fraction = match[3] ?? '';
  const digits = (match[2] + fraction).replace(/^0+/, '');
  if (!digits) return { coefficient: 0n, scale: 0, text: '0' };
  const significant = digits.replace(/0+$/, '');
  const scale = fraction.length - Number(match[4] ?? 0) - (digits.length - significant.length);
  // PostgreSQL numeric supports at most 16383 fractional digits.
  if (!Number.isInteger(scale) || scale > 16383 || scale < -308) return null;
  return { coefficient: BigInt(match[1] + significant), scale, text: value };
}

/** Round the display label to millimeters with three decimal places. */
export function formatMeasurement(value: string | number): string {
  const parsed = decimal(String(value));
  if (!parsed) return '—';
  const { coefficient, scale } = parsed;
  const negative = coefficient < 0n;
  const magnitude = negative ? -coefficient : coefficient;
  const shift = scale - 3;
  const factor = 10n ** BigInt(Math.abs(shift));
  const thousandths = shift > 0 ? (magnitude + factor / 2n) / factor : magnitude * factor;
  const sign = negative && thousandths !== 0n ? '-' : '';
  return `${sign}${thousandths / 1000n}.${String(thousandths % 1000n).padStart(3, '0')}`;
}

function exactDifference(left: Decimal, right: Decimal) {
  const scale = Math.max(left.scale, right.scale);
  const coefficient = left.coefficient * 10n ** BigInt(scale - left.scale)
    - right.coefficient * 10n ** BigInt(scale - right.scale);
  return { coefficient, scale };
}

function plotOffset(value: Decimal, origin: Decimal) {
  const { coefficient, scale } = exactDifference(value, origin);
  return Number(`${coefficient}e${-scale}`);
}

function classify(actual: Decimal, { min, max }: Bounds): Category {
  const scale = Math.max(actual.scale, min.scale, max.scale);
  const scaled = (value: Decimal) => value.coefficient * 10n ** BigInt(scale - value.scale);
  const offset = scaled(actual) - scaled(min);
  const width = scaled(max) - scaled(min);
  if (offset < 0n) return 'belowMin';
  if (offset > width) return 'aboveMax';
  if (3n * offset < width) return 'minSide';
  if (3n * offset < 2n * width) return 'middle';
  return 'maxSide';
}

function makePlot(bounds: Bounds, actuals: readonly Decimal[]): Plot | null {
  // Use offsets from the exact MIN on a linear axis. This keeps narrow
  // differences visible even when the source values share a large nominal.
  const width = plotOffset(bounds.max, bounds.min);
  const origin = Number(bounds.min.text);
  const values = actuals.map(actual => plotOffset(actual, bounds.min));
  const low = Math.min(...values);
  const high = Math.max(...values);
  const margin = width * 19 / 169;
  const spec = { min: bounds.min.text, max: bounds.max.text, origin, width };
  if (!(width > 0) || ![width, low, high].every(Number.isFinite)) return null;

  const domain: [number, number] = [Math.min(-margin, low), Math.max(width + margin, high)];
  if (low === high) {
    if (actuals.some(value => exactDifference(value, actuals[0]).coefficient !== 0n)) return null;
    return { ...spec, domain, kind: 'point', x: low, value: actuals[0].text };
  }

  // Work in observation-range units to keep variance and bandwidth stable.
  const spread = high - low;
  const normalized = values.map(value => (value - low) / spread);
  const mean = normalized.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.sqrt(normalized.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
  const bandwidth = 1.06 * sd * values.length ** (-1 / 5);
  const support = 4 * bandwidth * spread;
  domain[0] = Math.min(domain[0], low - support);
  domain[1] = Math.max(domain[1], high + support);
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || !(support > 0)) return null;

  const positions = Array.from({ length: 161 }, (_, i) => domain[0] + span * (i / 160));
  // Include a local grid around each observation so very narrow peaks
  // remain visible even when the unchanged spec interval is much wider.
  for (const value of values) {
    for (let i = -8; i <= 8; i++) positions.push(value + support * i / 8);
  }
  const points = [...new Set(positions)].sort((a, b) => a - b).map(x => {
    const position = (x - low) / spread;
    // A factor constant across x is omitted. The display scales to the
    // peak and labels the result as descriptive density.
    const y = normalized.reduce((sum, value) => {
      const distance = (position - value) / bandwidth;
      return sum + Math.exp(-0.5 * distance ** 2);
    }, 0) / values.length;
    return { x, y };
  });
  return { ...spec, domain, kind: 'density', points };
}

export function analyzeDistribution(
  samples: readonly MeasurementSample[],
  cohort: readonly DistributionVehicle[],
): DistributionAnalysis {
  // Match the cohort's PostgreSQL BTRIM, which trims ordinary spaces.
  const normalizedSerials = cohort.map(vehicle => vehicle.serial.replace(/^ +| +$/g, ''));
  const serials = new Set(normalizedSerials.filter(Boolean));
  const selected = serials.size + normalizedSerials.filter(serial => !serial).length;
  const ids = new Set(cohort.map(vehicle => vehicle.reportId));
  const result: DistributionAnalysis = {
    selected,
    valid: 0,
    counts: { belowMin: 0, minSide: 0, middle: 0, maxSide: 0, aboveMax: 0, unavailable: selected },
    quality: { ok: 0, ng: 0, unknown: selected },
    contradictions: 0,
    direction: null,
    complete: false,
    issue: null,
    plot: null,
  };
  if (cohort.length > cohortLimit || serials.size !== cohort.length || ids.size !== cohort.length
    || cohort.some(vehicle => !vehicle.reportId.trim()) || samples.some(sample => !ids.has(sample.reportId))) {
    return { ...result, issue: 'cohort' };
  }

  const byId = new Map<string, MeasurementSample[]>();
  for (const sample of samples) {
    const matches = byId.get(sample.reportId) ?? [];
    matches.push(sample);
    byId.set(sample.reportId, matches);
  }

  let bounds: Bounds | undefined;
  let mixed = false;
  const units = new Set<string>();
  const valid: { actual: Decimal; category: Category }[] = [];
  for (const { reportId } of cohort) {
    const matches = byId.get(reportId);
    if (matches?.length !== 1) continue;
    const { actual, min, max, unit, outcome } = matches[0];
    // All mapped PCA measurements are in millimeters. Some source sheets
    // omit the unit, which the Website API represents as an explicit null.
    const measurementUnit = unit === null ? 'mm' : unit;
    if (outcome === 0) result.quality.ok++;
    if (outcome === -1 || outcome === 1) result.quality.ng++;
    if (measurementUnit) units.add(measurementUnit);
    const lower = decimal(min);
    const upper = decimal(max);
    const value = decimal(actual);
    if (!lower || !upper) continue;
    const width = exactDifference(upper, lower).coefficient;
    if (width < 0n) continue;
    if (width > 0n) {
      if (!bounds) bounds = { min: lower, max: upper };
      else if (exactDifference(bounds.min, lower).coefficient !== 0n
        || exactDifference(bounds.max, upper).coefficient !== 0n) mixed = true;
    }
    // Check the SQL outcome independently, including on an equal-bound
    // specification that cannot be divided into thirds.
    if (value && (outcome === -1 || outcome === 0 || outcome === 1)) {
      const expected = exactDifference(value, lower).coefficient < 0n ? -1
        : exactDifference(value, upper).coefficient > 0n ? 1 : 0;
      if (expected !== outcome) {
        result.contradictions++;
        continue;
      }
    }
    if (width === 0n) continue;
    if (!value || measurementUnit !== 'mm' || (outcome !== -1 && outcome !== 0 && outcome !== 1)) continue;
    valid.push({ actual: value, category: classify(value, { min: lower, max: upper }) });
  }

  result.quality.unknown = selected - result.quality.ok - result.quality.ng;
  if (mixed || units.size > 1) return { ...result, issue: 'mixed' };
  if (!bounds || valid.length === 0) return { ...result, issue: 'empty' };

  for (const { category } of valid) result.counts[category]++;
  result.valid = valid.length;
  result.counts.unavailable = selected - result.valid;
  result.complete = result.valid === cohortLimit;
  const directional = {
    min: result.counts.belowMin + result.counts.minSide,
    middle: result.counts.middle,
    max: result.counts.maxSide + result.counts.aboveMax,
  };
  const largest = Math.max(directional.min, directional.middle, directional.max);
  const leaders = (['min', 'middle', 'max'] as const).filter(side => directional[side] === largest);
  result.direction = { ...directional, leader: leaders.length === 1 ? leaders[0] : 'tie' };
  result.plot = makePlot(bounds, valid.map(({ actual }) => actual));
  if (!result.plot) result.issue = 'plot';
  return result;
}

// Retained Check Sheet interpretation for the Trend Dashboard.
export type StdInterpretation={derived:string;nominal:string;discrepancy:boolean;evidence:string};

function numberFromSource(raw:string|null):number|null{
 if(raw===null)return null;
 const decimal=raw.trim();
 if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(decimal))return null;
 const numeric=Number(decimal);
 return Number.isFinite(numeric)?numeric:null;
}

// Owner-confirmed Check Sheet notation: nominal (lower_offset,upper_offset).
// Trust the nominal only when both offsets reproduce the independent Source MIN/MAX.
// This is a displayed STD reference, NOT the sample statistical standard deviation.
export function standardNominal(raw:string|null,min:number,max:number):number|null{
 const plain=numberFromSource(raw);
 if(plain!==null)return plain;
 if(raw===null)return null;
 const decimal=String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
 const match=raw.trim().match(new RegExp(`^(?:Ø\\s*)?(${decimal})\\s*(?:mm\\.?\\s*)?\\(\\s*(${decimal})\\s*,\\s*(${decimal})\\s*\\)$`,'iu'));
 if(!match)return null;
 const nominal=Number(match[1]),offsetA=Number(match[2]),offsetB=Number(match[3]);
 if(![nominal,offsetA,offsetB,min,max].every(Number.isFinite))return null;
 // Some ARM Check Sheets list the upper offset before the lower offset.
 const lower=Math.min(offsetA,offsetB),upper=Math.max(offsetA,offsetB);
 const expectedMin=nominal+lower,expectedMax=nominal+upper;
 const tolerance=1e-8;
 if(Math.abs(expectedMin-min)>tolerance||Math.abs(expectedMax-max)>tolerance)return null;
 return nominal;
}

export function verifiedStdInterpretation(raw:string|null,interpretation:StdInterpretation|undefined,min:number,max:number):number|null{
 if(!interpretation||typeof interpretation.derived!=='string'||typeof interpretation.nominal!=='string'||
    typeof interpretation.evidence!=='string'||!interpretation.evidence.trim()||typeof interpretation.discrepancy!=='boolean')return null;
 const nominal=numberFromSource(interpretation.nominal);
 const derived=standardNominal(interpretation.derived,min,max);
 if(nominal===null||derived===null||nominal!==derived)return null;
 const rawNominal=raw===null?null:standardNominal(raw,min,max);
 const expectedDiscrepancy=rawNominal===null||rawNominal!==nominal;
 return interpretation.discrepancy===expectedDiscrepancy?nominal:null;
}
