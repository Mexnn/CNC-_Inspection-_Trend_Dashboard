// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LoginPage } from '../../src/features/auth/LoginPage';
import { UserManagement } from '../../src/features/users/UserManagement';

it('renders employee ID login and the approved headline', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error={null} onLogin={() => {}} />);
  expect(html).toContain('ตรวจสอบแนวโน้ม หาความผิดพลาดในไลน์ CNC');
  expect(html).toContain('รหัสพนักงาน');
  expect(html).toContain('inputMode="text"');
  expect(html).toContain('pattern="(?:admin|[0-9]+)"');
});

function withLoginForm(run: (form: HTMLFormElement, login: ReturnType<typeof vi.fn>, fill: (id: string, password: string) => void) => void, busy = false) {
  const actEnv = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prior = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const login = vi.fn();
  try {
    act(() => root.render(<LoginPage busy={busy} error={null} onLogin={login} />));
    const form = host.querySelector('form')!;
    const fill = (id: string, password: string) => {
      act(() => {
        for (const [name, value] of [['employee_id', id], ['password', password]]) {
          const input = form.elements.namedItem(name!) as HTMLInputElement;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    };
    run(form, login, fill);
  } finally {
    act(() => root.unmount());
    host.remove();
    actEnv.IS_REACT_ACT_ENVIRONMENT = prior;
  }
}

// requestSubmit models implicit form submission (Enter); it is not a real browser keypress.
it.each(['admin', '00001'].flatMap(id => ['button', 'implicit-submit'].map(method => [id, method] as const)))(
  'submits %s as text exactly once via %s', (id, method) => {
    withLoginForm((form, login, fill) => {
      fill(id, 'stub-password');
      const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      act(() => { if (method === 'button') button.click(); else form.requestSubmit(); });
      expect(login).toHaveBeenCalledTimes(1);
      expect(login).toHaveBeenCalledWith(id, 'stub-password');
    });
  });

it.each([['', 'stub-password'], ['12a', 'stub-password'], ['ADMIN', 'stub-password'], ['admin', '']])(
  'rejects invalid form input (%s)', (id, password) => {
    withLoginForm((form, login, fill) => {
      fill(id, password);
      act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
      act(() => form.requestSubmit());
      // The handler must independently reject invalid input even if native validation is bypassed.
      act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      expect(login).not.toHaveBeenCalled();
    });
  });

it('rejects repeat submit while login is busy', () => {
  withLoginForm((form, login, fill) => {
    fill('admin', 'stub-password');
    act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(login).not.toHaveBeenCalled();
  }, true);
});

it('shows leading zeros and the real user fields in management', () => {
  const html = renderToStaticMarkup(<UserManagement users={[{user_id:'1', employee_id:'00001', full_name:'Viewer Test', role:'viewer', is_active:true, last_login:null}]} loading={false} error={null} onRefresh={() => {}} onAdd={() => {}} onEdit={() => {}} onImport={() => {}} />);
  expect(html).toContain('00001');
  expect(html).toContain('Viewer Test');
  expect(html).toContain('เพิ่มผู้ใช้หลายคน');
});

it('disables submitting while the server-specified rate limit cooldown counts down', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error="คำขอเข้าสู่ระบบมากเกินไป" retryUntil={Date.now() + 125_000} onLogin={() => {}} />);
  expect(html).toContain('ลองเข้าสู่ระบบได้อีกครั้งใน');
  expect(html).toContain('disabled=""');
});

it('does not disable other employee IDs on a client when one account has a server cooldown', () => {
  const html = renderToStaticMarkup(<LoginPage busy={false} error="บัญชีนี้พักชั่วคราว"
    retryUntil={Date.now() + 300_000} retryEmployeeId="00001" errorEmployeeId="00001" onLogin={() => {}} />);
  expect(html).not.toContain('ลองเข้าสู่ระบบได้อีกครั้งใน');
  expect(html).not.toContain('disabled=""');
  expect(html).not.toContain('บัญชีนี้พักชั่วคราว');
});
