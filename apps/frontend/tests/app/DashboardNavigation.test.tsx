import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DashboardNavigation } from '../../src/app/DashboardNavigation';

it('shows the three original dashboard links under an accessible expanded group', () => {
  const html = renderToStaticMarkup(<DashboardNavigation page="live" open onToggle={vi.fn()} onNavigate={vi.fn()} />);
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('Live Defect Monitoring');
  expect(html).toContain('แดชบอร์ดแนวโน้ม');
  expect(html).toContain('Process Capability Analysis');
  expect(html).toContain('aria-current="page"');
});

it('hides dashboard links when the group is collapsed', () => {
  const html = renderToStaticMarkup(<DashboardNavigation page="users" open={false} onToggle={vi.fn()} onNavigate={vi.fn()} />);
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('Live Defect Monitoring');
  expect(html).not.toContain('Process Capability Analysis');
});
