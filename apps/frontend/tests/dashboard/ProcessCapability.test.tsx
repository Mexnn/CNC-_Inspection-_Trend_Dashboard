import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { analyzeDistribution, formatMeasurement } from '../../src/features/process-capability/distribution-math';
import { smoothDensityPath } from '../../src/features/process-capability/distribution-path';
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
    expect(analyze(large).specification).toEqual({ min: '100000000', max: '100000000.0000000003' });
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
    const html = render(data);
    expect(html).toContain('ไม่พบฝั่งเด่นชัด');
    expect(html).toContain('class="pc-spec-line"');
    expect(html).toContain('class="pc-direction-wave"');
    expect(html).not.toContain('data-direction=');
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

  it('counts both far outliers without changing the MIN/MAX display', () => {
    const data = rows([...repeat(14, 1), ...repeat(14, 8), -15, 20]);
    const result = analyze(data);
    expect(result.direction).toEqual({ min: 15, middle: 0, max: 15, leader: 'tie' });
    expect(result.quality).toEqual({ ok: 28, ng: 2, unknown: 0 });
    const html = render(data);
    expect(html).toContain('ต่ำกว่า MIN (NG)</dt><dd data-count="1">');
    expect(html).toContain('สูงกว่า MAX (NG)</dt><dd data-count="1">');
    expect(html).not.toMatch(/-15\.000|20\.000/);
    expect(html).toContain('data-offscreen-left="1" data-offscreen-right="1"');
    expect(html).toContain('นอกพื้นที่กราฟที่ล็อกไว้: ซ้าย 1 คัน · ขวา 1 คัน');
    expect(html).toContain('class="pc-direction-wave"');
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
    expect(html).toContain('class="pc-density-point"');
    expect(html).not.toContain('data-direction="min"');
  });

  it('marks missing, duplicate and wrong-cohort rows without using substitute vehicles', () => {
    const data = rows(repeat(30, 0));
    const partial = analyzeDistribution([...data.slice(2), data[4]], vehicles);
    expect(partial.counts).toMatchObject({ minSide: 27, unavailable: 3 });
    const duplicates = analyzeDistribution(data, [...vehicles.slice(0, 29), { ...vehicles[29], serial: ' SERIAL-0 ' }]);
    expect(duplicates).toMatchObject({ issue: 'cohort', selected: 29, counts: { unavailable: 29 }, specification: null });
    const wrong = analyzeDistribution([{ ...data[0], reportId: 'foreign-report' }], vehicles);
    expect(wrong).toMatchObject({ issue: 'cohort', selected: 30, counts: { unavailable: 30 }, specification: null });
    expect(analyzeDistribution(data, [...vehicles, { ...vehicles[0], reportId: 'another', serial: 'new' }]).issue).toBe('cohort');
  });

  it('does not pool different bounds or units, including an incompatible spec on a missing actual', () => {
    for (const change of [{ min: '0.0000000001' }, { max: '10' }, { unit: 'cm' }, { min: '1', actual: null, outcome: null }]) {
      const data = rows(repeat(30, 1));
      Object.assign(data[2], change);
      expect(analyze(data)).toMatchObject({ issue: 'mixed', counts: { unavailable: 30 }, specification: null, direction: null });
      expect(render(data)).toContain('MIN/MAX หรือหน่วยต่างกัน');
      expect(render(data)).not.toContain('class="pc-direction-wave"');
    }
  });

  it('plots millimeter measurements when the check sheet omits the unit for all vehicles', () => {
    const data = rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(8, 8)])
      .map(sample => ({ ...sample, unit: null }));
    expect(analyze(data)).toMatchObject({
      valid: 30, complete: true, quality: { ok: 30, ng: 0, unknown: 0 }, specification: { min: '0', max: '9' },
      direction: { min: 12, middle: 10, max: 8, leader: 'min' },
    });
    const html = render(data);
    expect(html).toContain('ใช้วิเคราะห์ 30/30 คัน');
    expect(html).toContain('MAX 9.000 mm');
    expect(html).toContain('class="pc-direction-wave"');
    expect(html).not.toContain('ยืนยันหน่วยวัดจากต้นทางไม่ได้');
  });

  it('combines explicit and omitted millimeters without changing counts or raw inputs', () => {
    const data = rows([-1, 0, 4, 9, 10]);
    const mixedNotation = data.map((sample, index) => index % 2 === 0 ? { ...sample, unit: null } : sample);
    expect(analyze(mixedNotation)).toEqual(analyze(data));
    expect(mixedNotation[0].unit).toBeNull();
    expect(analyze(mixedNotation.map(sample => ({ ...sample, unit: 'cm' })))).toMatchObject({
      valid: 0, specification: null, counts: { unavailable: 5 }, quality: { ok: 3, ng: 2, unknown: 0 },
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

  it('shows a point for single or constant measurements and no wave for empty data', () => {
    for (const n of [1, 9, 30]) {
      const data = rows(repeat(n, 5));
      expect(analyze(data).direction?.leader).toBe('middle');
      expect(render(data)).toContain('class="pc-density-point"');
      expect(render(data)).not.toContain('class="pc-direction-wave"');
    }
    expect(analyze([])).toMatchObject({ issue: 'empty', selected: 0, complete: false, specification: null });
    expect(render([])).not.toContain('class="pc-direction-wave"');
    expect(render(rows([5]))).toContain('รถที่เลือก 1/30 คัน · ใช้วิเคราะห์ 1/30 คัน · ข้อมูลไม่ครบ');
  });

  it('keeps guides fixed while the actual wave changes across directions, extreme actuals and specs', () => {
    const charts = [
      rows([...repeat(15, 1), ...repeat(15, 2)]), rows([...repeat(15, 4), ...repeat(15, 5)]), rows([...repeat(15, 7), ...repeat(15, 8)]),
      rows([...repeat(12, -1e308), ...repeat(10, 4), ...repeat(8, 1e308)]),
      rows([...repeat(15, 231), ...repeat(15, 232)], '230', '239'),
    ].map(render);
    const guides = charts.map(html => [...html.matchAll(/class="pc-spec-line"[^>]*x1="([^"]+)"[^>]*x2="([^"]+)"/g)]);
    const [min, max] = guides[0].map(match => Number(match[1]));
    expect(min).toBeLessThan(max);
    for (const pair of guides) expect(pair.map(match => match.slice(1))).toEqual([[String(min), String(min)], [String(max), String(max)]]);
    const waves = charts.map(html => html.match(/class="pc-direction-wave" d="([^"]+)"/)?.[1]);
    expect(waves.every(Boolean)).toBe(true);
    expect(new Set(waves.slice(0, 4)).size).toBe(4);
    expect(waves.every(wave => wave && !/NaN|Infinity/.test(wave))).toBe(true);
    expect(waves[0]).toEqual(waves[4]);
    expect(charts.map(html => html.match(/data-direction="([^"]+)"/)?.[1])).toEqual(['min', 'middle', 'max', 'min', 'min']);
    expect(charts[4]).toContain('>239.000</text>');
  });

  it('shows only two spec numbers aligned under their guides with an accessible actual-data chart', () => {
    const html = render(rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(7, 8), 9.1]));
    expect(html).toMatch(/role="img" aria-label="ความหนาแน่นเชิงพรรณนาจากค่าตรวจวัดจริง X, MIN 0\.000, MAX 9\.000 mm, N 30"/);
    const guides = [...html.matchAll(/class="pc-spec-line" data-ref="([^"]+)" x1="([^"]+)"/g)];
    expect(guides.map(match => match[1])).toEqual(['MIN', 'MAX']);
    const numbers = [...html.matchAll(/<text[^>]*x="([^"]+)"[^>]*>(-?\d+\.\d+)<\/text>/g)];
    expect(numbers.map(match => match.slice(1))).toEqual([[guides[0][2], '0.000'], [guides[1][2], '9.000']]);
    expect(html).toContain('12 คัน <span>(40%)</span>');
    expect(html).not.toMatch(/<rect|clipPath|mean|target|normal fit|histogram|เชิงสัญลักษณ์|แนะนำ/i);
  });

  it('moves peaks inside the same winning third and adapts width to actual spread', () => {
    const plotOf = (values: number[]) => {
      const plot = analyze(rows(values)).plot;
      if (plot?.kind !== 'density') throw new Error('Expected density');
      return plot.points;
    };
    const left = plotOf([...repeat(15, 0.2), ...repeat(15, 0.4)]);
    const right = plotOf([...repeat(15, 2.5), ...repeat(15, 2.7)]);
    const wide = plotOf([...repeat(15, 0.2), ...repeat(15, 2.7)]);
    const peak = (points: typeof left) => points.reduce((best, point) => point.y > best.y ? point : best);
    const halfWidth = (points: typeof left) => {
      const high = points.filter(point => point.y >= 0.5);
      return high[high.length - 1].x - high[0].x;
    };
    expect(peak(left).x).toBeLessThan(0.1);
    expect(peak(right).x).toBeGreaterThan(0.25);
    expect(halfWidth(wide)).toBeGreaterThan(halfWidth(left) * 5);
  });

  it('keeps tied actual clusters visible with a valley, not a fabricated centered wave', () => {
    const result = analyze(rows([...repeat(15, 1), ...repeat(15, 8)]));
    expect(result.direction?.leader).toBe('tie');
    const plot = result.plot;
    if (plot?.kind !== 'density') throw new Error('Expected density');
    const mid = plot.points.reduce((best, point) => Math.abs(point.x - 0.5) < Math.abs(best.x - 0.5) ? point : best);
    expect(mid.y).toBeLessThan(0.8);
    expect(render(rows([...repeat(15, 1), ...repeat(15, 8)]))).toContain('class="pc-direction-wave"');
  });

  it('does not scale a far-away tail into a fake peak and counts all offscreen actuals', () => {
    const result = analyze(rows([...repeat(15, 100), ...repeat(15, 101)]));
    expect(result.direction?.leader).toBe('max');
    expect(result.quality.ng).toBe(30);
    const plot = result.plot;
    if (plot?.kind !== 'density') throw new Error('Expected density');
    expect(plot.outsideRight).toBe(30);
    expect(Math.max(...plot.points.map(point => point.y))).toBeLessThan(0.001);
    expect(render(rows(repeat(30, 100)))).not.toContain('class="pc-density-point"');
  });

  it('keeps exact narrow differences despite large shared nominals', () => {
    const result = analyze(rows(['100000000.0000000001', '100000000.0000000002'], '100000000', '100000000.0000000003'));
    expect(result.plot?.kind).toBe('density');
    expect(result.counts).toMatchObject({ middle: 1, maxSide: 1 });
  });


  it('renders rounded cubic mountain segments without moving the original plotted samples or adding extrema', () => {
    const points = [{ x: 0, y: 100 }, { x: 12, y: 60 }, { x: 40, y: 20 }, { x: 52, y: 45 }, { x: 90, y: 100 }];
    const path = smoothDensityPath(points);
    expect(path).toMatch(/^M0\.000000 100\.000000 C/);
    const segments = [...path.matchAll(/C([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/g)];
    expect(segments).toHaveLength(points.length - 1);
    segments.forEach((segment, i) => {
      const [x1, y1, x2, y2, x, y] = segment.slice(1).map(Number);
      const a = points[i], b = points[i + 1];
      expect([x, y]).toEqual([b.x, b.y]);
      expect(x1).toBeGreaterThanOrEqual(a.x);
      expect(x2).toBeLessThanOrEqual(b.x);
      expect(x1).toBeLessThanOrEqual(x2);
      for (const control of [y1, y2]) {
        expect(control).toBeGreaterThanOrEqual(Math.min(a.y, b.y));
        expect(control).toBeLessThanOrEqual(Math.max(a.y, b.y));
      }
      if (b.y < a.y) expect(y1).toBeGreaterThanOrEqual(y2);
      else expect(y1).toBeLessThanOrEqual(y2);
    });
    // Both slopes are horizontal at the actual peak.
    expect(Number(segments[1][4])).toBe(20);
    expect(Number(segments[2][2])).toBe(20);
    const html = render(rows([...repeat(15, 2), ...repeat(15, 3)]));
    expect(html.match(/class="pc-direction-wave" d="([^"]+)"/)?.[1]).toContain(' C');
  });

  it('retains subpixel peaks and real multiple valleys instead of replacing them with a fixed bell', () => {
    const points = [{ x: 1, y: 100 }, { x: 1.00000001, y: 30 }, { x: 1.00000002, y: 100 },
      { x: 10, y: 100 }, { x: 20, y: 40 }, { x: 30, y: 100 }];
    const path = smoothDensityPath(points);
    expect(path).toContain('L1.000000 30.000000 L1.000000 100.000000');
    expect(path).toContain('20.000000 40.000000');
    expect(path).not.toMatch(/NaN|Infinity/);
    expect(smoothDensityPath([])).toBe('');
  });

  it('rounds displayed values to three places from the exact source decimals', () => {
    expect(formatMeasurement('49.9995000000')).toBe('50.000');
    expect(formatMeasurement('-1.2345')).toBe('-1.235');
    expect(formatMeasurement('-4.99e-4')).toBe('0.000');
    expect(formatMeasurement('100000000.0014999999')).toBe('100000000.001');
    expect(formatMeasurement(5)).toBe('5.000');
    const html = render(rows(['0.9876543'], '0.123456789', '1.987654321'));
    expect(html).toContain('>0.123</text>');
    expect(html).toContain('>1.988</text>');
    expect(html).not.toMatch(/0\.988|0\.9876543|0\.123456789|1\.987654321/);
  });

  it('keeps exact zone counts when a narrow specification rounds to one display value', () => {
    const data = rows(['1.000010', '1.000021', '1.000033', '1.000045'], '1.000010', '1.000044');
    expect(analyze(data).counts).toMatchObject({ minSide: 2, middle: 0, maxSide: 1, aboveMax: 1 });
    const html = render(data);
    expect(html.match(/>1\.000<\/text>/g)).toHaveLength(2);
    expect(html).toContain('MIN และ MAX ปัดได้ค่าเดียวกันที่ 3 ตำแหน่ง');
  });
});
