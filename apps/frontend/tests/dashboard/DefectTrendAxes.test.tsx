import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectTrendChart } from '../../src/features/live/DefectTrendChart';
import type { LiveVehicle } from '../../src/features/live/live-types';

it('shows NG above OK with status dots and a full Serial aligned below each marker', () => {
  const rows: LiveVehicle[] = (['ok', 'ng'] as const).map((status, index) => ({
    rep_top_id: String(index), serial: 'SERIAL-' + index, model: 'Model A', status,
    registered_at_local: '2026-12-10T09:00:00', defects: [], invalid_bounds: false,
  }));
  const html = renderToStaticMarkup(<DefectTrendChart section="center" vehicles={rows} onSelect={() => {}} />);
  expect(html.indexOf('live-trend-lane is-ng')).toBeLessThan(html.indexOf('live-trend-lane is-ok'));
  expect(html).toMatch(/class="live-trend-point is-ng" style="grid-column:3;grid-row:1"[^>]*><span class="live-trend-symbol is-ng" aria-hidden="true"><\/span>/);
  expect(html).toMatch(/class="live-trend-point is-ok" style="grid-column:2;grid-row:2"[^>]*><span class="live-trend-symbol is-ok" aria-hidden="true"><\/span>/);
  expect(html).toContain('grid-column:3;grid-row:3" title="SERIAL-1">SERIAL-1');
  expect(html).toContain('grid-column:2;grid-row:3" title="SERIAL-0">SERIAL-0');
  expect(html).toContain('OK = ปกติ');
  expect(html).toContain('NG = พบ Defect');
  expect(html).toContain('เบอร์รถ (Serial) · เก่า → ใหม่ · กดสัญลักษณ์เพื่อดูรายละเอียด');
  expect(html).not.toMatch(/<svg|live-trend-edge|แกน [XY]|[01] (ปกติ|พบ Defect)/);
});
