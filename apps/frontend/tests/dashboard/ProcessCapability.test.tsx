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
    expect(html).toContain('Check Sheet ล่าสุดของ Part No. ที่เลือก');
    expect(html).toContain('<label for="pc-part">Part No.</label>');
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
    const large = rows(['100000000.0000000001', '100000000.0000000002', '100000000.0000000001'], '100000000', '100000000.0000000003');
    expect(analyze(large).counts).toMatchObject({ minSide: 0, middle: 2, maxSide: 1 });
    expect(analyze(large).specification).toEqual({ min: '100000000', max: '100000000.0000000003' });
  });

  it('counts each of thirty distinct vehicles and publishes a unique leader below sixteen', () => {
    const data = rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(8, 8)]);
    const result = analyzeDistribution([...data].reverse(), vehicles);
    expect(result.selected).toBe(30);
    expect(result.valid).toBe(30);
    expect(result.complete).toBe(true);
    expect(result.direction).toEqual({ min: 12, middle: 10, max: 8, leader: 'min' });
    const html = render(data);
    expect(html).toContain('เอนเอียงทาง MIN');
    expect(html).not.toContain('MIN 12/30 · กลาง 10/30 · MAX 8/30 คัน');
  });

  it.each([[12, 12, 6], [15, 0, 15], [10, 10, 10]])('keeps largest-count ties neutral (%i/%i/%i)', (low, middle, high) => {
    const data = rows([...repeat(low, 0), ...repeat(middle, 4), ...repeat(high, 9)]);
    expect(analyze(data).direction?.leader).toBe('tie');
    const html = render(data);
    expect(html).toContain('ไม่พบฝั่งเด่นชัด');
    expect(html).toContain('class="pc-spec-line"');
    expect(html).not.toContain('class="pc-direction-wave"');
    expect(html).toContain('ไม่พบฝั่งเด่นชัด จึงไม่แสดงรูปคลื่น');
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
    expect(result.counts).toMatchObject({ belowMin: 1, aboveMax: 1 });
    expect([...html.matchAll(/data-category="([^"]+)"><dt>[^<]+<\/dt><dd data-count="(\d+)"/g)]
      .map(match => match.slice(1))).toEqual([['minSide', '14'], ['middle', '0'], ['maxSide', '14']]);
    expect(html).toContain('14 คัน <span>(46.7%)</span>');
    expect(html).toContain('สัดส่วนที่แสดงอาจรวมไม่ถึง 100%');
    expect(html).not.toMatch(/-15\.000|20\.000/);
    expect(html).not.toContain('class="pc-direction-wave"');
    expect(html).toContain('<p class="pc-quality">ผลตรวจจาก Check Sheet</p>');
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
    expect(html).toContain('รถที่เลือก 30/30 คัน · ข้อมูลที่ใช้ได้ 29/30 คัน · ข้อมูลไม่ครบ');
    expect(html).toContain('ผลเบื้องต้น');
    const unknownNotice = change.outcome === null ? ' · ยืนยันผลตรวจไม่ได้ 1' : '';
    expect(html).toContain(`<p class="pc-quality">ผลตรวจจาก Check Sheet${unknownNotice} · ใช้วิเคราะห์ไม่ได้ 1 คัน</p>`);
    expect(html).toContain('class="pc-direction-wave"');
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
    expect(html).toContain('ข้อมูลที่ใช้ได้ 30/30 คัน');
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

  it('shows a symbolic mountain for three or more matching constant measurements', () => {
    for (const n of [3, 9, 30]) {
      const data = rows(repeat(n, 5));
      expect(analyze(data)).toMatchObject({ valid: n, complete: true, issue: null, direction: { leader: 'middle' } });
      expect(render(data)).toContain('class="pc-direction-wave"');
      expect(render(data)).not.toContain('class="pc-density-point"');
    }
    expect(analyze([])).toMatchObject({ issue: 'empty', selected: 0, complete: false, specification: null });
    expect(render([])).not.toContain('class="pc-direction-wave"');
  });

  it.each([1, 2])('withholds the plot when only %i of the latest 30 vehicles are usable', usable => {
    const data = rows(repeat(30, 5)).map((sample, index) => index < usable ? sample : { ...sample, actual: null });
    expect(analyze(data)).toMatchObject({
      selected: 30, valid: usable, issue: 'insufficient', direction: null, plot: null,
      counts: { unavailable: 30 - usable },
    });
    const html = render(data);
    expect(html).toContain('ต้องมีข้อมูลที่ใช้ได้อย่างน้อย 3 คันเพื่อสร้างกราฟ');
    expect(html).not.toContain('class="pc-direction-chart"');
    expect(html).not.toContain('class="pc-zone-counts"');
  });

  it('plots three usable vehicles within the latest 30 without waiting for the others', () => {
    const data = rows(repeat(30, 5)).map((sample, index) => index < 3 ? sample : { ...sample, actual: null });
    expect(analyze(data)).toMatchObject({
      selected: 30, valid: 3, complete: false, issue: null,
      counts: { middle: 3, unavailable: 27 }, direction: { leader: 'middle' },
    });
    expect(render(data)).toContain('class="pc-direction-wave"');
  });

  it('keeps guides and mountain geometry fixed across directions, extreme actuals and specs', () => {
    const charts = [
      rows([...repeat(15, 1), ...repeat(15, 2)]), rows([...repeat(15, 4), ...repeat(15, 5)]), rows([...repeat(15, 7), ...repeat(15, 8)]),
      rows([...repeat(12, -1e308), ...repeat(10, 4), ...repeat(8, 1e308)]),
      rows([...repeat(15, 231), ...repeat(15, 232)], '230', '239'),
    ].map(render);
    const guides = charts.map(html => [...html.matchAll(/class="pc-spec-line"[^>]*x1="([^"]+)"[^>]*x2="([^"]+)"/g)]);
    const [min, max] = guides[0].map(match => Number(match[1]));
    expect([min, max]).toEqual([70, 370]);
    expect(charts.every(html => html.includes('viewBox="0 0 440 196"') && html.includes('x1="8" x2="432" y1="158"'))).toBe(true);
    for (const pair of guides) expect(pair.map(match => match.slice(1))).toEqual([[String(min), String(min)], [String(max), String(max)]]);
    const waves = charts.map(html => html.match(/class="pc-direction-wave" d="([^"]+)" transform="translate\(([^ )]+) 0\)"/));
    expect(waves.every(wave => wave && wave[1] === waves[0]![1])).toBe(true);
    expect(waves[0]?.[1]).toBe('M-112 158 C-83 158 -69 150 -51 123 C-33 96 -22 44 0 44 C22 44 33 96 51 123 C69 150 83 158 112 158');
    [1, 3, 5, 1, 1].forEach((sixth, index) => {
      expect(Number(waves[index]?.[2])).toBeCloseTo(min + (max - min) * sixth / 6);
    });
    expect(charts.map(html => html.match(/data-direction="([^"]+)"/)?.[1])).toEqual(['min', 'middle', 'max', 'min', 'min']);
    expect(charts[0]).toContain('(ค่อนไปทางต่ำกว่ามาตรฐาน)');
    expect(charts[1]).toContain('(อยู่ใกล้ช่วงกลางของมาตรฐาน)');
    expect(charts[2]).toContain('(ค่อนไปทางสูงกว่ามาตรฐาน)');
    for (const chart of charts) expect(chart).not.toContain('แสดงแนวโน้ม ไม่ใช่การตัดสิน OK/NG');
    expect(charts[4]).toContain('>239.000</text>');
  });

  it('shows only two spec numbers aligned under their guides with an accessible symbolic chart', () => {
    const html = render(rows([...repeat(12, 1), ...repeat(10, 4), ...repeat(7, 8), 9.1]));
    expect(html).toMatch(/role="img" aria-label="กราฟแสดงทิศทางการกระจาย \(เชิงสัญลักษณ์\) X, MIN 0\.000, MAX 9\.000 mm, N 30"/);
    const guides = [...html.matchAll(/class="pc-spec-line" data-ref="([^"]+)" x1="([^"]+)"/g)];
    expect(guides.map(match => match[1])).toEqual(['MIN', 'MAX']);
    const numbers = [...html.matchAll(/<text[^>]*x="([^"]+)"[^>]*>(-?\d+\.\d+)<\/text>/g)];
    expect(numbers.map(match => match.slice(1))).toEqual([[guides[0][2], '0.000'], [guides[1][2], '9.000']]);
    expect(html).toContain('12 คัน <span>(40%)</span>');
    expect(html).not.toContain('class="pc-scale-note"');
    expect(html).not.toMatch(/<rect|clipPath|\bmean\b|target|normal fit|histogram|ความหนาแน่น|แนะนำ/i);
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

  it('preserves underlying tied distribution math but shows no misleading symbolic wave', () => {
    const result = analyze(rows([...repeat(15, 1), ...repeat(15, 8)]));
    expect(result.direction?.leader).toBe('tie');
    const plot = result.plot;
    if (plot?.kind !== 'density') throw new Error('Expected density');
    const mid = plot.points.reduce((best, point) => Math.abs(point.x - 0.5) < Math.abs(best.x - 0.5) ? point : best);
    expect(mid.y).toBeLessThan(0.8);
    expect(render(rows([...repeat(15, 1), ...repeat(15, 8)]))).not.toContain('class="pc-direction-wave"');
  });

  it('does not scale a far-away tail into a fake peak and counts all offscreen actuals', () => {
    const result = analyze(rows([...repeat(15, 100), ...repeat(15, 101)]));
    expect(result.direction?.leader).toBe('max');
    expect(result.quality.ng).toBe(30);
    const plot = result.plot;
    if (plot?.kind !== 'density') throw new Error('Expected density');
    expect(plot.outsideRight).toBe(30);
    expect(Math.max(...plot.points.map(point => point.y))).toBeLessThan(0.001);
    const html = render(rows(repeat(30, 100)));
    expect(html).toContain('class="pc-direction-wave"');
    expect(html).not.toContain('สูงกว่า MAX (NG)');
    expect(html).toContain('สัดส่วนภายในช่วงมาตรฐาน · จากรถที่ใช้วิเคราะห์ 30 คัน');
    expect(html).toContain('สัดส่วนที่แสดงอาจรวมไม่ถึง 100%');
    expect(html).toContain('<p class="pc-quality">ผลตรวจจาก Check Sheet</p>');
  });

  it('keeps exact narrow differences despite large shared nominals', () => {
    const result = analyze(rows(['100000000.0000000001', '100000000.0000000002', '100000000.0000000001'], '100000000', '100000000.0000000003'));
    expect(result.plot?.kind).toBe('density');
    expect(result.counts).toMatchObject({ middle: 2, maxSide: 1 });
  });


  it('uses exactly the same mountain for different Actuals with the same direction', () => {
    const wave = (values: number[]) => render(rows(values)).match(/class="pc-direction-wave"[^>]+/)?.[0];
    const left = wave([...repeat(15, 0.2), ...repeat(15, 0.4)]);
    const nearBoundary = wave([...repeat(15, 2.5), ...repeat(15, 2.7)]);
    expect(left).toBeDefined();
    expect(nearBoundary).toEqual(left);
  });

  it('shows a complete result when the six latest vehicles all have usable data', () => {
    const data = rows([1, 2, 4, 4.5, 5, 8]);
    const result = analyze(data);
    expect(result.selected).toBe(6);
    expect(result.valid).toBe(6);
    expect(result.direction).toEqual({ min: 2, middle: 3, max: 1, leader: 'middle' });
    const html = render(data);
    expect(html).toContain('รถที่เลือก 6/30 คัน · ข้อมูลที่ใช้ได้ 6/30 คัน');
    expect(html).not.toContain('ข้อมูลไม่ครบ');
    expect(html).not.toContain('ผลเบื้องต้น');
    expect(html).not.toContain('MIN 2/6 · กลาง 3/6 · MAX 1/6 คัน');
    expect(html).toContain('class="pc-direction-wave"');
    expect(html).toContain('transform="translate(220 0)"');
    expect(html).toContain('data-direction="middle"');
  });

  it('rounds displayed values to three places from the exact source decimals', () => {
    expect(formatMeasurement('49.9995000000')).toBe('50.000');
    expect(formatMeasurement('-1.2345')).toBe('-1.235');
    expect(formatMeasurement('-4.99e-4')).toBe('0.000');
    expect(formatMeasurement('100000000.0014999999')).toBe('100000000.001');
    expect(formatMeasurement(5)).toBe('5.000');
    const html = render(rows(repeat(3, 0.9876543), '0.123456789', '1.987654321'));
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
