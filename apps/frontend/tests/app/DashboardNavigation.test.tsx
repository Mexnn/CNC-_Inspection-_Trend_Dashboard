import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DashboardNavigation } from '../../src/app/DashboardNavigation';

it('shows the three original dashboard links under an accessible expanded group', () => {
  const html = renderToStaticMarkup(<DashboardNavigation page="live" open onToggle={vi.fn()} onNavigate={vi.fn()} />);
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('ติดตาม Defect ล่าสุด');
  expect(html).toContain('วิเคราะห์ผลการตรวจ');
  expect(html).toContain('วิเคราะห์แนวโน้ม');
  expect(html).toContain('aria-current="page"');
});

it('hides dashboard links when the group is collapsed', () => {
  const html = renderToStaticMarkup(<DashboardNavigation page="users" open={false} onToggle={vi.fn()} onNavigate={vi.fn()} />);
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('ติดตาม Defect ล่าสุด');
  expect(html).not.toContain('วิเคราะห์แนวโน้ม');
});
