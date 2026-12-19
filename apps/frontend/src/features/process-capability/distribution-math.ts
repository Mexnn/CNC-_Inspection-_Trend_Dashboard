import type { DistributionVehicle, MeasurementSample } from './distribution-types';

const cohortLimit = 30;
export const minimumDistributionVehicles = 3;
type Category = 'belowMin' | 'minSide' | 'middle' | 'maxSide' | 'aboveMax';
type Direction = 'min' | 'middle' | 'max' | 'tie';
type Decimal = { coefficient: bigint; scale: number; text: string };
type Bounds = { min: Decimal; max: Decimal };

/** Fixed visual window: the existing guide-to-frame padding (38/378). */
export const densityMargin = 19 / 189;
type DensityPoint = { x: number; y: number };
type DistributionPlot = { outsideLeft: number; outsideRight: number } & (
  { kind: 'density'; points: DensityPoint[] }
  | { kind: 'point'; position: number }
  | { kind: 'unavailable' }
);


export type DistributionAnalysis = {
  selected: number;
  valid: number;
  counts: Record<Category, number> & { unavailable: number };
  quality: { ok: number; ng: number; unknown: number };
  contradictions: number;
  direction: { min: number; middle: number; max: number; leader: Direction } | null;
  complete: boolean;
  issue: 'cohort' | 'mixed' | 'empty' | 'insufficient' | null;
  specification: { min: string; max: string } | null;
  plot: DistributionPlot | null;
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


/** Divide exact decimals without converting the full nominal or big coefficients to Number. */
function decimalRatio(numerator: { coefficient: bigint; scale: number }, denominator: { coefficient: bigint; scale: number }) {
  if (numerator.coefficient === 0n) return 0;
  const negative = numerator.coefficient < 0n;
  const a = (negative ? -numerator.coefficient : numerator.coefficient).toString();
  const b = denominator.coefficient.toString();
  const mantissa = (digits: string) => Number(digits.slice(0, 16)) / 10 ** (Math.min(16, digits.length) - 1);
  return (negative ? -1 : 1) * Number(`${mantissa(a) / mantissa(b)}e${a.length - b.length - numerator.scale + denominator.scale}`);
}

function makeDensityPlot(bounds: Bounds, actuals: readonly Decimal[]): DistributionPlot {
  const width = exactDifference(bounds.max, bounds.min);
  const offsets = actuals.map(actual => exactDifference(actual, bounds.min));
  // Compare against the same exact rational padding used by the fixed SVG frame.
  const outside = { outsideLeft: 0, outsideRight: 0 };
  for (const offset of offsets) {
    const scale = Math.max(offset.scale, width.scale);
    const x = offset.coefficient * 10n ** BigInt(scale - offset.scale);
    const w = width.coefficient * 10n ** BigInt(scale - width.scale);
    if (189n * x < -19n * w) outside.outsideLeft++;
    else if (189n * x > 208n * w) outside.outsideRight++;
  }
  const unavailable = { ...outside, kind: 'unavailable' as const };
  const sorted = [...actuals].sort((a, b) => {
    const delta = exactDifference(a, b).coefficient;
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  });
  const low = sorted[0], high = sorted[sorted.length - 1];
  const actualRange = exactDifference(high, low);
  const lowPosition = decimalRatio(exactDifference(low, bounds.min), width);
  if (actualRange.coefficient === 0n) return Number.isFinite(lowPosition)
    ? { ...outside, kind: 'point', position: lowPosition } : unavailable;
  const spread = decimalRatio(actualRange, width);
  if (!Number.isFinite(lowPosition) || !Number.isFinite(spread) || !(spread > 0)) return unavailable;
  if (lowPosition + spread === lowPosition) return unavailable;

  // Same previously approved Gaussian KDE, in observation-range units for numerical stability.
  // The actual per-vehicle classification is independent of this visual calculation.
  const normalized = actuals.map(actual => decimalRatio(exactDifference(actual, low), actualRange));
  const mean = normalized.reduce((sum, value) => sum + value, 0) / normalized.length;
  const sd = Math.sqrt(normalized.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (normalized.length - 1));
  const bandwidth = 1.06 * sd * normalized.length ** (-1 / 5);
  if (!Number.isFinite(bandwidth) || !(bandwidth > 0)) return unavailable;
  const density = (position: number) => normalized.reduce((sum, value) => {
    const distance = (position - value) / bandwidth;
    return sum + Math.exp(-0.5 * distance ** 2);
  }, 0) / normalized.length;

  const start = -densityMargin, end = 1 + densityMargin;
  const visible = Array.from({ length: 241 }, (_, i) => start + (end - start) * i / 240);
  const globalPositions = Array.from({ length: 161 }, (_, i) => i / 160);
  // Include local sampling around observations, even if the fixed spec frame is very wide.
  for (const value of normalized) {
    for (let i = -16; i <= 16; i++) {
      const position = value + bandwidth * i / 4;
      globalPositions.push(position);
      const x = lowPosition + spread * position;
      if (x >= start && x <= end) visible.push(x);
    }
  }
  const raw = [...new Set(visible)].sort((a, b) => a - b).map(x => ({ x, y: density((x - lowPosition) / spread) }));
  // Normalize to the whole distribution's peak, not merely the visible tails.
  const peak = Math.max(...globalPositions.map(density), ...raw.map(point => point.y));
  if (!Number.isFinite(peak) || !(peak > 0)) return unavailable;
  return { ...outside, kind: 'density', points: raw.map(({ x, y }) => ({ x, y: y / peak })) };
}

export function analyzeDistribution(
  samples: readonly MeasurementSample[],
  cohort: readonly DistributionVehicle[],
  unlimited = false,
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
    specification: null,
    plot: null,
  };
  if ((!unlimited && cohort.length > cohortLimit) || serials.size !== cohort.length || ids.size !== cohort.length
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
  if (result.valid < minimumDistributionVehicles) return { ...result, issue: 'insufficient' };
  result.complete = result.valid === selected;
  const directional = {
    min: result.counts.belowMin + result.counts.minSide,
    middle: result.counts.middle,
    max: result.counts.maxSide + result.counts.aboveMax,
  };
  const largest = Math.max(directional.min, directional.middle, directional.max);
  const leaders = (['min', 'middle', 'max'] as const).filter(side => directional[side] === largest);
  result.direction = { ...directional, leader: leaders.length === 1 ? leaders[0] : 'tie' };
  result.specification = { min: bounds.min.text, max: bounds.max.text };
  result.plot = makeDensityPlot(bounds, valid.map(({ actual }) => actual));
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
