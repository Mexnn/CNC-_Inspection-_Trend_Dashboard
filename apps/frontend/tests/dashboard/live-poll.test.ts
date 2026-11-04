import { expect, it } from 'vitest';
import { fetchLiveWithinDeadline, inspectionFreshness, LiveRequestTimeoutError } from '../../src/features/live/live-poll';
import type { LiveSnapshot } from '../../src/features/live/live-types';

const snapshot = (section: 'center'|'arm'): LiveSnapshot => ({
  section, count: 0, ok_count: 0, ng_count: 0, unknown_count: 0,
  latest_registered_at_local: null, vehicles: [], top_defects: [],
});

it('lets CENTER complete independently while ARM has a stalled request', async () => {
  const upstream = new AbortController();
  let armAborted = false;
  const center = fetchLiveWithinDeadline('center', upstream.signal, 50, async () => snapshot('center'));
  const arm = fetchLiveWithinDeadline('arm', upstream.signal, 12, (_section, signal) => {
    signal.addEventListener('abort', () => { armAborted = true; }, { once: true });
    return new Promise<LiveSnapshot>(() => {});
  });
  expect((await center).section).toBe('center');
  await expect(arm).rejects.toBeInstanceOf(LiveRequestTimeoutError);
  expect(armAborted).toBe(true);
});

it('does not mark a normal successful request as a timeout', async () => {
  const upstream = new AbortController();
  const value = await fetchLiveWithinDeadline('arm', upstream.signal, 100, async () => snapshot('arm'));
  expect(value.section).toBe('arm');
});

it('aborts an in-flight request on page lifecycle cancellation', async () => {
  const upstream = new AbortController();
  let aborted = false;
  const pending = fetchLiveWithinDeadline('center', upstream.signal, 500, (_section, signal) => {
    signal.addEventListener('abort', () => { aborted = true; }, { once:true });
    return new Promise<LiveSnapshot>(() => {});
  });
  upstream.abort();
  await expect(pending).rejects.toMatchObject({name:'AbortError'});
  expect(aborted).toBe(true);
});

it('keeps the factory stale-data policy inactive until a threshold is approved', () => {
  expect(inspectionFreshness(1000, 1000 + 86_400_000, null)).toBe('unconfigured');
  expect(inspectionFreshness(null, 1000, 30)).toBe('no-data');
  expect(inspectionFreshness(1000, 1000 + 29 * 60_000, 30)).toBe('fresh');
  expect(inspectionFreshness(1000, 1000 + 30 * 60_000, 30)).toBe('stale');
  expect(inspectionFreshness(2000, 1000, 30)).toBe('clock-skew');
});
