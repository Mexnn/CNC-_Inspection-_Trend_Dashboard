import {describe,it,expect,vi,afterEach} from 'vitest';
import { startDistributionPolling } from '../../src/features/process-capability/distribution-poll';

afterEach(()=>vi.useRealTimers());
describe('rolling snapshot polling',()=>{
 it('refreshes after 15 seconds without overlap and cleans up',async()=>{
  vi.useFakeTimers();
  let resolve!: (n:number)=>void;
  const read=vi.fn((signal:AbortSignal)=>{void signal;return new Promise<number>(r=>{resolve=r;});});
  const publish=vi.fn();
  const poll=startDistributionPolling({read,publish,fail:vi.fn(),hidden:()=>false});
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30000);expect(read).toHaveBeenCalledTimes(1);
  resolve(1);await vi.runAllTicks();await Promise.resolve();
  await vi.advanceTimersByTimeAsync(14999);expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);expect(read).toHaveBeenCalledTimes(2);
  const signal=read.mock.calls[1][0];poll.stop();expect(signal.aborted).toBe(true);
  resolve(2);await Promise.resolve();expect(publish).toHaveBeenCalledTimes(1);
 });
 it('aborts on hide and immediately refreshes on return, ignoring old results',async()=>{
  vi.useFakeTimers();let hidden=false;
  const resolvers:Array<(n:number)=>void>=[];
  const read=vi.fn((signal:AbortSignal)=>{void signal;return new Promise<number>(r=>resolvers.push(r));});
  const publish=vi.fn();const poll=startDistributionPolling({read,publish,fail:vi.fn(),hidden:()=>hidden});
  hidden=true;poll.visibilityChanged();expect(read.mock.calls[0][0].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(30000);expect(read).toHaveBeenCalledTimes(1);
  hidden=false;poll.visibilityChanged();expect(read).toHaveBeenCalledTimes(2);
  resolvers[1](2);await Promise.resolve();resolvers[0](1);await Promise.resolve();
  expect(publish).toHaveBeenCalledTimes(1);expect(publish).toHaveBeenCalledWith(2);poll.stop();
 });
});
it('reports a failed refresh, retries at the next interval and stops after cleanup',async()=>{
 vi.useFakeTimers();
 const read=vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(42);
 const publish=vi.fn(),fail=vi.fn();
 const poll=startDistributionPolling({read,publish,fail,hidden:()=>false});
 await vi.advanceTimersByTimeAsync(0);expect(fail).toHaveBeenCalledTimes(1);expect(publish).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(15000);expect(publish).toHaveBeenCalledWith(42);
 poll.stop();await vi.advanceTimersByTimeAsync(30000);expect(read).toHaveBeenCalledTimes(2);
});
it('does not publish the previous filter response after changing the selection',async()=>{
 let finishOld!: (value:string)=>void;
 const publish=vi.fn();
 const old=startDistributionPolling({read:()=>new Promise<string>(resolve=>{finishOld=resolve;}),publish,fail:vi.fn(),hidden:()=>false});
 old.stop();
 const current=startDistributionPolling({read:async()=> 'new section and model',publish,fail:vi.fn(),hidden:()=>false});
 await Promise.resolve();finishOld('old section and model');await Promise.resolve();
 expect(publish).toHaveBeenCalledTimes(1);expect(publish).toHaveBeenCalledWith('new section and model');current.stop();
});
