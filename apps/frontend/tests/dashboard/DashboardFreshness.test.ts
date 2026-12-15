import { afterEach, expect, it, vi } from 'vitest';
import { startDashboardFreshnessPolling } from '../../src/features/dashboard/freshness-poll';
import type { DashboardFreshness } from '../../src/features/dashboard/dashboard-types';

const confirmed=(version:string):DashboardFreshness=>({status:'confirmed',version,last_confirmed_at:'2026-12-07T04:00:00.000Z'});
afterEach(()=>vi.useRealTimers());

it('publishes one refresh per new confirmed generation and keeps polling lightweight',async()=>{
 vi.useFakeTimers();
 const read=vi.fn<()=>Promise<DashboardFreshness>>()
  .mockResolvedValueOnce(confirmed('one')).mockResolvedValueOnce(confirmed('one'))
  .mockResolvedValueOnce({status:'stale',version:null,last_confirmed_at:null})
  .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(confirmed('two')).mockResolvedValue(confirmed('two'));
 const publish=vi.fn();
 const poll=startDashboardFreshnessPolling({read,publish,visible:()=>true,sessionExpired:()=>false,intervalMs:100});
 await vi.advanceTimersByTimeAsync(300);
 expect(publish.mock.calls.map(([value])=>value.generation)).toEqual([0,0,0,0]);
 expect(publish.mock.lastCall?.[0]).toMatchObject({status:'stale',lastConfirmedAt:'2026-12-07T04:00:00.000Z'});
 await vi.advanceTimersByTimeAsync(199);
 expect(read).toHaveBeenCalledTimes(4);
 await vi.advanceTimersByTimeAsync(1);
 expect(publish.mock.lastCall?.[0]).toMatchObject({status:'confirmed',generation:1});
 await vi.advanceTimersByTimeAsync(100);
 expect(publish.mock.lastCall?.[0].generation).toBe(1);
 poll.stop();
});

it('discards a timed-out or hidden response and polls only one active request while visible',async()=>{
 vi.useFakeTimers();
 const reads:Array<{signal:AbortSignal;resolve:(value:DashboardFreshness)=>void}>=[];
 const read=vi.fn((signal:AbortSignal)=>new Promise<DashboardFreshness>(resolve=>reads.push({signal,resolve})));
 const publish=vi.fn();
 let visible=true;
 const poll=startDashboardFreshnessPolling({read,publish,visible:()=>visible,sessionExpired:()=>false,intervalMs:100,deadlineMs:50});
 await vi.advanceTimersByTimeAsync(10);
 poll.visibilityChanged();
 expect(read).toHaveBeenCalledTimes(1);
 await vi.advanceTimersByTimeAsync(40);
 expect(reads[0].signal.aborted).toBe(true);
 expect(publish.mock.lastCall?.[0].status).toBe('unavailable');
 reads[0].resolve(confirmed('late'));
 visible=false;poll.visibilityChanged();
 await vi.advanceTimersByTimeAsync(500);
 expect(read).toHaveBeenCalledTimes(1);
 visible=true;poll.visibilityChanged();
 await vi.advanceTimersByTimeAsync(0);
 expect(read).toHaveBeenCalledTimes(2);
 reads[1].resolve(confirmed('current'));
 await vi.advanceTimersByTimeAsync(0);
 expect(publish.mock.lastCall?.[0]).toMatchObject({status:'confirmed',generation:1});
 poll.stop();
});

it('refreshes once per partial data change and again on full publication',async()=>{
 vi.useFakeTimers();
 const partial={version:'two',last_confirmed_at:confirmed('one').last_confirmed_at,status:'partial'} as const;
 const read=vi.fn<()=>Promise<DashboardFreshness>>().mockResolvedValueOnce(confirmed('one'))
  .mockResolvedValueOnce(partial).mockResolvedValueOnce(partial).mockResolvedValue(confirmed('three'));
 const publish=vi.fn();
 const poll=startDashboardFreshnessPolling({read,publish,visible:()=>true,sessionExpired:()=>false,intervalMs:100});
 await vi.advanceTimersByTimeAsync(300);
 expect(publish.mock.calls.map(([value])=>value.generation)).toEqual([0,1,1,2]);
 poll.stop();
});
