// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Event, EventPage } from '../../../backend/src/modules/system-log/contract';
import { SystemLogPage } from '../../src/features/system-log/SystemLogPage';
import { systemLogService } from '../../src/features/system-log/system-log-service';
import { ApiError } from '../../src/lib/account-service';
import { ReportError } from '../../src/features/system-errors/system-error-service';

const host = document.createElement('div');
const event: Event = {
  id: 'event', occurredAt: '2026-12-09T17:00:01.123456Z', category: 'auth', source: 'activity',
  actor: { kind: 'unknown', id: null, displayName: null }, outcome: 'failure',
  actionCode: 'LOGIN_FAILED', labelTh: 'เข้าสู่ระบบไม่สำเร็จ',
};
const first: EventPage = {
  items: Array.from({ length: 15 }, (_, i) => ({ ...event, id: 'event' + i })), snapshot: 'first',
  nextCursor: 'cursor', coverage: [{ category: 'auth', state: 'partial', reason: 'ข้อมูลผู้ดำเนินการบางรายการขาดหาย' }],
};
const button = (label: string) => [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === label)!;
const onExpired = vi.fn();
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.appendChild(host);
  root = createRoot(host);
  vi.useFakeTimers();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const mount = () => act(async () => root.render(<SystemLogPage onExpired={onExpired} />));

it('shows the seven tabs, ICT, unknown actor, partial coverage, and uses a snapshot for next and previous', async () => {
  const list = vi.spyOn(systemLogService, 'list').mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...first, items: [{ ...event, labelTh: 'เหตุการณ์หน้า 2' }], nextCursor: null })
    .mockResolvedValue({ ...first, items: [], nextCursor: null });
  await mount();
  expect(host.textContent).toContain('กำลังโหลดประวัติเหตุการณ์');
  await flush();
  expect([...host.querySelectorAll('.system-log-tabs button')].map(el => el.textContent)).toEqual([
    'ทั้งหมด', 'เข้าสู่ระบบ', 'จัดการผู้ใช้', 'นำเข้าผู้ใช้', 'ซิงค์ข้อมูล', 'ระบบ', 'ข้อผิดพลาด',
  ]);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(15);
  expect(host.textContent).toContain('10/12/202600:00:01');
  expect(host.textContent).toContain('ไม่ทราบ');
  expect(host.textContent).toContain('ข้อมูลบางส่วน');
  await act(async () => button('ถัดไป').click());
  await flush();
  expect(list).toHaveBeenLastCalledWith({}, 'cursor', expect.any(AbortSignal));
  expect(host.textContent).toContain('แสดง 16–16 รายการ');
  await act(async () => button('ก่อนหน้า').click());
  expect(list).toHaveBeenCalledTimes(2);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(15);
  await act(async () => button('ข้อผิดพลาด').click());
  await flush();
  expect(list).toHaveBeenLastCalledWith({ category: 'errors' }, null, expect.any(AbortSignal));
  expect(host.textContent).toContain('ระดับความรุนแรง');
  expect(host.textContent).toContain('แหล่งที่มา');
  expect(host.textContent).toContain('รหัสเหตุการณ์');
  expect(host.textContent).toContain('ไม่พบเหตุการณ์ตามเงื่อนไข');
});

it('aborts stale requests and distinguishes an unavailable source from a full request error', async () => {
  let oldSignal!: AbortSignal;
  const list = vi.spyOn(systemLogService, 'list').mockImplementationOnce((_filters, _cursor, signal) => {
    oldSignal = signal;
    return new Promise(() => undefined);
  }).mockResolvedValueOnce({ ...first, items: [], nextCursor: null,
    coverage: [{ category: 'sync', state: 'unavailable', reason: 'ไม่สามารถอ่านประวัติซิงค์' }] })
    .mockRejectedValueOnce(new ReportError(503, 'SYSTEM_LOG_UNAVAILABLE'))
    .mockRejectedValueOnce(new ApiError(401, 'UNAUTHENTICATED'));
  await mount();
  await flush();
  await act(async () => button('ซิงค์ข้อมูล').click());
  await flush();
  expect(oldSignal.aborted).toBe(true);
  expect(host.textContent).toContain('ไม่พบรายการจากแหล่งที่อ่านได้');
  await act(async () => button('รีเฟรช').click());
  await flush();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('ไม่สามารถอ่านประวัติเหตุการณ์');
  await act(async () => button('รีเฟรช').click());
  await flush();
  expect(list).toHaveBeenCalledTimes(4);
  expect(onExpired).toHaveBeenCalledOnce();
});
