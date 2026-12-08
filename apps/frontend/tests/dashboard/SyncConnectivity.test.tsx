// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '../../src/lib/account-service';
import { SyncConnectivityPanel } from '../../src/features/sync-management/SyncConnectivityPanel';
import type { ConnectivitySnapshot } from '../../src/features/sync-management/sync-management-service';
import { formatSyncDuration, formatSyncTime } from '../../src/features/sync-management/sync-management-time';

const checkedAt = '2026-12-07T17:04:58.123Z';
const ok = { status: 'CONNECTED', reason: null, checkedAt, freshForMs: 120_000,
  lastConfirmed: { status: 'CONNECTED', checkedAt } } as const;
const allConnected: ConnectivitySnapshot = { targets: { factory: ok, central: ok, website: ok }, refreshAfterMs: 60_000 };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(load: (signal: AbortSignal) => Promise<ConnectivitySnapshot>) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onExpired = vi.fn();
  await act(async () => root.render(<SyncConnectivityPanel load={load} onExpired={onExpired} />));
  return { host, onExpired, tones: () => Array.from(host.querySelectorAll<HTMLElement>('[data-tone]'), badge => badge.dataset.tone),
    async dispose() { await act(async () => root.unmount()); host.remove(); } };
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

test('keeps each link independent, reuses Central in both links, and reflects recovery', async () => {
  const disconnected = { ...ok, status: 'DISCONNECTED', reason: 'ACCESS_DENIED',
    lastConfirmed: { status: 'DISCONNECTED', checkedAt } } as const;
  const snapshot = (target: keyof ConnectivitySnapshot['targets']): ConnectivitySnapshot =>
    ({ ...allConnected, targets: { ...allConnected.targets, [target]: disconnected } });
  const load = vi.fn().mockResolvedValueOnce(snapshot('factory')).mockResolvedValueOnce(snapshot('central'))
    .mockResolvedValueOnce(snapshot('website')).mockResolvedValue(allConnected);
  const page = await mount(load);
  try {
    expect(page.tones()).toEqual(['failure', 'success']);
    expect(page.host.textContent).toContain('ฐานโรงงาน · ตรวจสอบล่าสุด');
    expect(page.host.textContent).toContain('ฐานข้อมูลปฏิเสธสิทธิ์');
    expect(page.host.textContent).toContain('00:04');
    await advance(59_999);
    expect(load).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(page.tones()).toEqual(['failure', 'failure']);
    await advance(60_000);
    expect(page.tones()).toEqual(['success', 'failure']);
    await advance(60_000);
    expect(page.tones()).toEqual(['success', 'success']);
    expect(load).toHaveBeenCalledTimes(4);
  } finally { await page.dispose(); }
});

test('pauses hidden pages, checks on return when due, and treats stale data as previous results', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  let resolveRefresh!: (snapshot: ConnectivitySnapshot) => void;
  const firstRefresh = new Promise<ConnectivitySnapshot>(resolve => { resolveRefresh = resolve; });
  const load = vi.fn<(signal: AbortSignal) => Promise<ConnectivitySnapshot>>()
    .mockResolvedValueOnce(allConnected).mockReturnValueOnce(firstRefresh).mockResolvedValue(allConnected);
  const page = await mount(load);
  async function setVisible(value: 'visible' | 'hidden') {
    visibility.mockReturnValue(value);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  }
  try {
    await advance(120_000);
    expect(load).not.toHaveBeenCalled();
    await setVisible('visible');
    expect(load).toHaveBeenCalledTimes(1);
    await setVisible('hidden');
    await advance(30_000);
    await setVisible('visible');
    expect(load).toHaveBeenCalledTimes(1);
    await setVisible('hidden');
    await advance(90_000);
    await setVisible('visible');
    expect(load).toHaveBeenCalledTimes(2);
    expect(page.tones()).toEqual(['progress', 'progress']);
    expect(page.host.textContent).toContain('ผลที่ยืนยันก่อนหน้า');
    expect(page.host.textContent).toContain('ผลตรวจสอบหมดอายุ');
    const request = load.mock.calls[1][0];
    await setVisible('hidden');
    expect(request.aborted).toBe(true);
    await act(async () => { resolveRefresh(allConnected); });
    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(2);
    await setVisible('visible');
    expect(page.tones()).toEqual(['success', 'success']);
    expect(load).toHaveBeenCalledTimes(3);
  } finally { await page.dispose(); }
  await advance(60_000);
  expect(load).toHaveBeenCalledTimes(3);
});

test('clears green on unavailable monitor and stops polling when the session expires', async () => {
  const load = vi.fn().mockResolvedValueOnce(allConnected)
    .mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE')).mockRejectedValueOnce(new ApiError(401, 'UNAUTHENTICATED'));
  const page = await mount(load);
  try {
    expect(page.tones()).toEqual(['success', 'success']);
    await advance(60_000);
    expect(page.tones()).toEqual(['warning', 'warning']);
    expect(page.host.textContent).toContain('ผลที่ยืนยันก่อนหน้า');
    await advance(60_000);
    expect(page.onExpired).toHaveBeenCalledTimes(1);
    await advance(120_000);
    expect(load).toHaveBeenCalledTimes(3);
  } finally { await page.dispose(); }
});

test('formats Bangkok calendar dates with HH:mm and floors completed duration minutes', () => {
  const text = formatSyncTime(checkedAt);
  expect(text).toContain('8 ธ.ค. 2569');
  expect(text).toContain('00:04');
  expect(text).not.toContain(':58');
  expect(formatSyncTime(null)).toBe('—');
  expect(formatSyncTime('invalid')).toBe('—');
  expect([null, -1, 0, 59_999, 60_000, 3_599_999, 3_600_000, 3_660_000].map(formatSyncDuration)).toEqual([
    '—', '—', 'น้อยกว่า 1 นาที', 'น้อยกว่า 1 นาที', '1 นาที', '59 นาที', '1 ชั่วโมง 0 นาที', '1 ชั่วโมง 1 นาที',
  ]);
});
