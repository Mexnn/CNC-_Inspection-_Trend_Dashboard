import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyzeDistribution, formatMeasurement } from '../../src/features/process-capability/distribution-math';
import type { MeasurementSample } from '../../src/features/process-capability/distribution-types';
import { DistributionCurve } from '../../src/features/process-capability/DistributionCurve';
import { DistributionPage } from '../../src/features/process-capability/DistributionPage';

const vehicles = Array.from({ length: 30 }, (_, i) => ({
  reportId: String(100 + i), serial: `SERIAL-${i}`, registeredAt: `2026-12-07T00:00:${String(i).padStart(2, '0')}`,
}));
const repeat = (n: number, value: number) => Array<number>(n).fill(value);
function rows(values: (number | string)[], min = '0', max = '9'): MeasurementSample[] {
  return values.map((actual, i) => ({
    reportId: vehicles[i].reportId, actual: String(actual), min, max, std: null, unit: 'mm',
    outcome: Number(actual) < Number(min) ? -1 : Number(actual) > Number(max) ? 1 : 0,
  }));
}
const analyze = (samples: MeasurementSample[]) => analyzeDistribution(samples, vehicles.slice(0, samples.length));
const render = (samples: MeasurementSample[]) => renderToStaticMarkup(
  <DistributionCurve label="X" samples={samples} cohort={vehicles.slice(0, samples.length)}/>,
);

describe('Process Capability — rolling cohort and three equal zones', () => {
  it('keeps the three labeled station selectors and rolling scope', () => {
    const html = renderToStaticMarkup(<DistributionPage onSessionExpired={() => {}}/>);
    expect(html).toContain('รถสูงสุด 30 คันล่าสุดตามเวลาลงทะเบียน');
    expect(html).not.toMatch(/วันก่อนหน้า|info-strip|STD Nominal|Mean|Normal PDF/);
    for (const station of ['CENTER', 'ARM', 'BOOM']) expect(html).toContain(`>${station}</option>`);
    for (const field of ['Section', 'Model', 'จุดตรวจ Measurement']) expect(html).toContain(`aria-label="${field}"`);
  });

  it('classifies exact edges, negative and zero inputs independently of STD', () => {
    const data = rows(['-3.0000000001', -3, '-1.0000000001', -1, 0, '0.9999999999', 1, 3, '3.0000000001'], '-3', '3');
    data[2].std = 'uninterpretable check-sheet nominal';
    data[3].std = '271 (0,1)';
    const result = analyze(data);
    expect(result.counts).toEqual({ belowMin: 1, minSide: 2, middle: 3, maxSide: 2, aboveMax: 1, unavailable: 0 });
    expect(result.quality).toEqual({ ok: 7, ng: 2, unknown: 0 });
    expect(result.contradictions).toBe(0);
  });

  it('compares recurring thirds before rounding and accepts equivalent decimal representations', () => {
    const data = rows(['0.333333333333333333333', '0.333333333333333333334',
      '0.666666666666666666666', '0.666666666666666666667'], '0', '1');
    data[1].min = '-0.000';
    data[2].max = '1.00000';
    data[3].max = '1e0';
    expect(analyze(data).counts).toMatchObject({ minSide: 1, middle: 2, maxSide: 1, unavailable: 0 });
    const large = rows(['100000000.0000000001', '100000000.0000000002'], '100000000', '100000000.0000000003');
    expect(analyze(large).counts).toMatchObject({ minSide: 0, middle: 1, maxSide: 1 });
    expect(analyze(large).plot?.kind).toBe('density');
  });

  it('counts each of thirty distinct vehicles and publishes a unique leader below sixteen', () => {
    const data = rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(8, 8)]);
    const result = analyzeDistribution([...data].reverse(), vehicles);
    expect(result.selected).toBe(30);
    expect(result.valid).toBe(30);
    expect(result.complete).toBe(true);
    expect(result.direction).toEqual({ min: 12, middle: 10, max: 8, leader: 'min' });
    expect(render(data)).toContain('เอนเอียงทาง MIN');
    expect(render(data)).toContain('MIN 12/30 · กลาง 10/30 · MAX 8/30 คัน');
  });

  it.each([[12, 12, 6], [15, 0, 15], [10, 10, 10]])('keeps largest-count ties neutral (%i/%i/%i)', (low, middle, high) => {
    const data = rows([...repeat(low, 0), ...repeat(middle, 4), ...repeat(high, 9)]);
    expect(analyze(data).direction?.leader).toBe('tie');
    expect(render(data)).toContain('ไม่พบฝั่งเด่นชัด');
  });

  it.each([
    [4, 'middle', 'กระจายอยู่ช่วงกลาง'],
    [8, 'max', 'เอนเอียงทาง MAX'],
  ] as const)('labels the unique leader for repeated Actual %i', (value, leader, label) => {
    const data = rows(repeat(30, value));
    expect(analyze(data).direction?.leader).toBe(leader);
    expect(render(data)).toContain(label);
  });

  it.each([
    [-3, { belowMin: 2, min: 11, max: 9, aboveMax: 0 }],
    [12, { belowMin: 0, min: 9, max: 11, aboveMax: 2 }],
  ] as const)('includes directional NG on one side for Actual %i, preserving SQL quality', (outside, expected) => {
    const result = analyze(rows([...repeat(9, 1), ...repeat(10, 4), ...repeat(9, 8), outside, outside]));
    expect(result.direction).toMatchObject({ min: expected.min, middle: 10, max: expected.max });
    expect(result.counts).toMatchObject({ belowMin: expected.belowMin, aboveMax: expected.aboveMax, minSide: 9, maxSide: 9 });
    expect(result.quality).toEqual({ ok: 28, ng: 2, unknown: 0 });
    expect(Object.values(result.counts).reduce((total, count) => total + count, 0)).toBe(30);
  });

  it('puts both real outliers on the linear domain beyond MIN/MAX and keeps them out of in-spec counts', () => {
    const data = rows([...repeat(14, 1), ...repeat(14, 8), -15, 20]);
    const result = analyze(data);
    const plot = result.plot;
    expect(result.direction).toEqual({ min: 15, middle: 0, max: 15, leader: 'tie' });
    expect(result.quality).toEqual({ ok: 28, ng: 2, unknown: 0 });
    expect(plot?.kind).toBe('density');
    if (plot?.kind !== 'density') throw Error('Expected a density curve');
    expect(plot.domain[0]).toBeLessThan(-15);
    expect(plot.domain[1]).toBeGreaterThan(20);
    for (const x of [-15, 20]) expect(plot.points.some(p => p.x === x && p.y > 0)).toBe(true);
    expect(render(data)).toContain('ต่ำกว่า MIN (NG)');
    expect(render(data)).toContain('สูงกว่า MAX (NG)');
  });

  const invalidInputs = [{ actual: null }, { actual: 'NaN' }, { actual: 'Infinity' }, { actual: 'oops' }, { actual: '' },
    { min: 'Infinity' }, { min: null }, { max: '0' }, { max: '-1' }, { unit: undefined }, { outcome: null }];
  it.each(invalidInputs)('shows a provisional coherent subset for unavailable input %j', change => {
    const data = rows(repeat(30, 0));
    Object.assign(data[0], change);
    const result = analyze(data);
    expect(result.valid).toBe(29);
    expect(result.counts.unavailable).toBe(1);
    expect(result.complete).toBe(false);
    const html = render(data);
    expect(html).toContain('รถที่เลือก 30/30 คัน · ใช้วิเคราะห์ 29/30 คัน · ข้อมูลไม่ครบ');
    expect(html).toContain('ผลเบื้องต้น');
    expect(html).not.toContain('data-direction="min"');
  });

  it('marks missing, duplicate and wrong-cohort rows without using substitute vehicles', () => {
    const data = rows(repeat(30, 0));
    const partial = analyzeDistribution([...data.slice(2), data[4]], vehicles);
    expect(partial.counts).toMatchObject({ minSide: 27, unavailable: 3 });
    const duplicates = analyzeDistribution(data, [...vehicles.slice(0, 29), { ...vehicles[29], serial: ' SERIAL-0 ' }]);
    expect(duplicates).toMatchObject({ issue: 'cohort', selected: 29, counts: { unavailable: 29 }, plot: null });
    const wrong = analyzeDistribution([{ ...data[0], reportId: 'foreign-report' }], vehicles);
    expect(wrong).toMatchObject({ issue: 'cohort', selected: 30, counts: { unavailable: 30 }, plot: null });
    expect(analyzeDistribution(data, [...vehicles, { ...vehicles[0], reportId: 'another', serial: 'new' }]).issue).toBe('cohort');
  });

  it('does not pool different bounds or units, including an incompatible spec on a missing actual', () => {
    for (const change of [{ min: '0.0000000001' }, { max: '10' }, { unit: 'cm' }, { min: '1', actual: null, outcome: null }]) {
      const data = rows(repeat(30, 1));
      Object.assign(data[2], change);
      expect(analyze(data)).toMatchObject({ issue: 'mixed', counts: { unavailable: 30 }, plot: null, direction: null });
      expect(render(data)).toContain('MIN/MAX หรือหน่วยต่างกัน');
    }
  });

  it('plots millimeter measurements when the check sheet omits the unit for all vehicles', () => {
    const data = rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(8, 8)])
      .map(sample => ({ ...sample, unit: null }));
    expect(analyze(data)).toMatchObject({
      valid: 30, complete: true, quality: { ok: 30, ng: 0, unknown: 0 }, plot: { kind: 'density' },
      direction: { min: 12, middle: 10, max: 8, leader: 'min' },
    });
    const html = render(data);
    expect(html).toContain('ใช้วิเคราะห์ 30/30 คัน');
    expect(html).toContain('MAX 9.000 mm');
    expect(html).toContain('class="pc-density-path"');
    expect(html).not.toContain('ยืนยันหน่วยวัดจากต้นทางไม่ได้');
  });

  it('combines explicit and omitted millimeters without changing counts or raw inputs', () => {
    const data = rows([-1, 0, 4, 9, 10]);
    const mixedNotation = data.map((sample, index) => index % 2 === 0 ? { ...sample, unit: null } : sample);
    expect(analyze(mixedNotation)).toEqual(analyze(data));
    expect(mixedNotation[0].unit).toBeNull();
    expect(analyze(mixedNotation.map(sample => ({ ...sample, unit: 'cm' })))).toMatchObject({
      valid: 0, plot: null, counts: { unavailable: 5 }, quality: { ok: 3, ng: 2, unknown: 0 },
    });
  });

  it('retains SQL quality on conflicts and equal bounds without inventing a zone', () => {
    const data = rows([1, -1, 0, 2, 3]);
    data[0].outcome = 1;
    data[1].outcome = 0;
    data[2].max = '0';
    const result = analyze(data);
    expect(result.contradictions).toBe(2);
    expect(result.quality).toEqual({ ok: 4, ng: 1, unknown: 0 });
    expect(result.counts).toMatchObject({ minSide: 1, middle: 1, unavailable: 3 });
    expect(render(data)).toContain('Actual เทียบ MIN/MAX ขัดกับผลตรวจจาก SQL 2 คัน');
  });

  it('shows a single or constant measurement as a point, and empty data as unavailable', () => {
    for (const n of [1, 9, 30]) {
      const data = rows(repeat(n, 5));
      expect(analyze(data).plot).toMatchObject({ kind: 'point', value: '5' });
      expect(render(data)).toContain('class="pc-density-point"');
      expect(render(data)).not.toContain('class="pc-density-path"');
    }
    expect(analyze([])).toMatchObject({ issue: 'empty', selected: 0, complete: false });
    expect(render(rows([5]))).toContain('รถที่เลือก 1/30 คัน · ใช้วิเคราะห์ 1/30 คัน · ข้อมูลไม่ครบ');
  });

  it('preserves narrow peaks on the base spec domain with no artificial floor', () => {
    const narrow = analyze(rows(['1', '1.00001', '1.00002'])).plot;
    expect(narrow?.domain).toEqual([-9 * 19 / 169, 9 + 9 * 19 / 169]);
    if (narrow?.kind !== 'density') throw Error('Expected a density curve');
    const visible = narrow.points.filter(point => point.y > .02);
    expect(visible.length).toBeGreaterThan(5);
    expect(visible.at(-1)!.x - visible[0].x).toBeLessThan(.00015);
  });

  it('renders a deterministic multimodal estimate with a valley between equal groups', () => {
    const data = rows([...repeat(15, 2), ...repeat(15, 8)], '0', '10');
    const plot = analyze(data).plot;
    if (plot?.kind !== 'density') throw Error('Expected a density curve');
    const nearest = (position: number) => plot.points.reduce((best, point) =>
      Math.abs(point.x - position) < Math.abs(best.x - position) ? point : best).y;
    expect(nearest(2)).toBeGreaterThan(nearest(5));
    expect(nearest(8)).toBeGreaterThan(nearest(5));
    expect(analyze([...data].reverse()).plot).toEqual(plot);
    expect(plot.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it('shows only two spec guides, an accessible density curve and compact zone values', () => {
    const html = render(rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(7, 8), 9.1]));
    expect(html).toMatch(/role="img" aria-label="ความหนาแน่นเชิงพรรณนา X, MIN 0\.000, MAX 9\.000 mm, N 30"/);
    expect([...html.matchAll(/class="pc-spec-line" data-ref="([^"]+)"/g)].map(m => m[1])).toEqual(['MIN', 'MAX']);
    expect(html).toContain('class="pc-density-path"');
    expect(html).toContain('class="pc-density-area"');
    expect(html).toContain('12 คัน <span>(40%)</span>');
    expect(html).not.toMatch(/<rect|clipPath|mean|target|normal fit|histogram|แนะนำ/i);
  });

  it('rounds displayed values to three places from the exact source decimals', () => {
    expect(formatMeasurement('49.9995000000')).toBe('50.000');
    expect(formatMeasurement('-1.2345')).toBe('-1.235');
    expect(formatMeasurement('-4.99e-4')).toBe('0.000');
    expect(formatMeasurement('100000000.0014999999')).toBe('100000000.001');
    expect(formatMeasurement(5)).toBe('5.000');
    const html = render(rows(['0.9876543'], '0.123456789', '1.987654321'));
    expect(html).toContain('ค่าที่วัดได้ 0.988 mm');
    expect(html).toContain('MIN 0.123 mm');
    expect(html).toContain('MAX 1.988 mm');
    expect(html).not.toMatch(/0\.9876543|0\.123456789|1\.987654321|pc-density-area/);
  });

  it('keeps exact zone counts when a narrow specification rounds to one display value', () => {
    const data = rows(['1.000010', '1.000021', '1.000033', '1.000045'], '1.000010', '1.000044');
    expect(analyze(data).counts).toMatchObject({ minSide: 2, middle: 0, maxSide: 1, aboveMax: 1 });
    const html = render(data);
    expect(html).toContain('MIN 1.000 mm');
    expect(html).toContain('MAX 1.000 mm');
    expect(html).toContain('MIN และ MAX ปัดได้ค่าเดียวกันที่ 3 ตำแหน่ง');
    expect(html.match(/class="pc-axis-tick"/g)).toHaveLength(1);
  });
});
