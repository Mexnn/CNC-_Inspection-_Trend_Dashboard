import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectTrendChart } from '../../src/features/live/DefectTrendChart';

it('renders clearly labelled horizontal and vertical axes', () => {
  const html = renderToStaticMarkup(<DefectTrendChart section="center" vehicles={[]} onSelect={() => {}} />);
  expect(html).toContain('live-trend-y-axis');
  expect(html).toContain('แกน Y · สถานะ');
  expect(html).toContain('แกน X · เบอร์รถ (Serial)');
});
