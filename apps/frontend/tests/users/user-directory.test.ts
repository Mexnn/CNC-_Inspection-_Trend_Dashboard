import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createUserDirectory } from '../../src/features/users/use-user-directory';
import { ApiError, type User } from '../../src/lib/account-service';

const admin: User = { user_id:'1', employee_id:'00001', full_name:'Synthetic Admin', role:'admin', is_active:true, last_login:null };
const viewer: User = { ...admin, user_id:'2', role:'viewer', is_active:false };

function deferred<T>() {
  let resolve!: (value:T) => void;
  const promise = new Promise<T>(done=>{resolve=done;});
  return { promise, resolve };
}

function fixture() {
  const listUsers = vi.fn<(signal?: AbortSignal)=>Promise<User[]>>().mockResolvedValue([admin]);
  const publish = vi.fn<Parameters<typeof createUserDirectory>[1]>();
  const onExpired = vi.fn();
  const directory = createUserDirectory({ listUsers }, publish);
  const view = { scope:'admin1', active:true, paused:false, authorized:()=>true, onExpired };
  return { directory, view, listUsers, onExpired, publish, read:()=>publish.mock.lastCall?.[0] };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
});
afterEach(()=>vi.useRealTimers());

it('starts only on the visible authorized page, waits exactly 30 seconds, and reuses an unchanged snapshot',async()=>{
  const {directory,view,listUsers,publish}=fixture();
  directory.configure({...view,active:false});
  directory.setVisible(false);
  directory.configure(view);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).not.toHaveBeenCalled();
  directory.setVisible(true);
  await flush();
  const updates=publish.mock.calls.length;
  await vi.advanceTimersByTimeAsync(29_999);
  expect(listUsers).toHaveBeenCalledTimes(1);
  listUsers.mockResolvedValueOnce([{...admin}]);
  await vi.advanceTimersByTimeAsync(1);
  expect(listUsers).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(updates);
  directory.setVisible(false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).toHaveBeenCalledTimes(2);
  directory.setVisible(true);
  await flush();
  expect(listUsers).toHaveBeenCalledTimes(3);
  directory.configure({...view,active:false});
  await vi.advanceTimersByTimeAsync(60_000);
  directory.configure(view);
  await flush();
  expect(listUsers).toHaveBeenCalledTimes(4);
  directory.dispose();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).toHaveBeenCalledTimes(4);
});

it('joins a silent poll for manual refresh and publishes just the complete snapshot',async()=>{
  const {directory,view,listUsers,read}=fixture();
  directory.configure(view);
  await flush();
  const pending=deferred<User[]>();
  listUsers.mockReturnValueOnce(pending.promise);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(read()).toMatchObject({users:[admin],loading:false});
  directory.refresh();
  directory.refresh();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).toHaveBeenCalledTimes(2);
  expect(read()).toMatchObject({users:[admin],loading:true});
  pending.resolve([admin,viewer]);
  await flush();
  expect(read()).toMatchObject({users:[admin,viewer],loading:false});
  directory.dispose();
});

it('aborts obsolete reads on mutation and does one read after the confirmed write',async()=>{
  const {directory,view,listUsers,read}=fixture();
  directory.configure(view);
  await flush();
  const pending=deferred<User[]>();
  listUsers.mockReturnValueOnce(pending.promise);
  await vi.advanceTimersByTimeAsync(30_000);
  directory.suspend();
  directory.configure({...view,paused:true});
  expect(listUsers.mock.calls[1][0]?.aborted).toBe(true);
  directory.refreshAfterChange();
  expect(listUsers).toHaveBeenCalledTimes(2);
  listUsers.mockResolvedValueOnce([viewer]);
  pending.resolve([{...admin, full_name:'Obsolete'}]);
  await flush();
  expect(listUsers).toHaveBeenCalledTimes(3);
  expect(read()).toMatchObject({users:[viewer],loading:false});
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).toHaveBeenCalledTimes(3);
  directory.dispose();
});

it('keeps the authorized snapshot on failure and honors Retry-After across manual requests and visibility',async()=>{
  const {directory,view,listUsers,read}=fixture();
  directory.configure(view);
  await flush();
  listUsers.mockRejectedValueOnce(new ApiError(429,'RATE_LIMITED',90));
  directory.refresh();
  await flush();
  expect(read()).toMatchObject({users:[admin],loading:false,error:expect.any(String),staleAt:Date.now()});
  directory.setVisible(false);
  await vi.advanceTimersByTimeAsync(80_000);
  directory.setVisible(true);
  directory.refresh();
  expect(listUsers).toHaveBeenCalledTimes(2);
  listUsers.mockResolvedValueOnce([]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(read()).toMatchObject({users:[],error:null,staleAt:null});
  directory.dispose();
});

it('backs off after repeated background failures without showing a loading state',async()=>{
  const {directory,view,listUsers,read}=fixture();
  directory.configure(view);
  await flush();
  listUsers.mockRejectedValue(new Error('offline'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(listUsers).toHaveBeenCalledTimes(3);
  expect(read()).toMatchObject({users:[admin],loading:false,error:null,staleAt:expect.any(Number)});
  await vi.advanceTimersByTimeAsync(59_999);
  expect(listUsers).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(listUsers).toHaveBeenCalledTimes(4);
  directory.dispose();
});

it.each([401,403])('purges the protected snapshot after HTTP %i and stops polling',async status=>{
  const {directory,view,listUsers,read,onExpired}=fixture();
  directory.configure(view);
  await flush();
  listUsers.mockRejectedValueOnce(new ApiError(status,'DENIED'));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(read()).toMatchObject({users:null,staleAt:null,error:expect.any(String)});
  expect(onExpired).toHaveBeenCalledTimes(status===401?1:0);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(listUsers).toHaveBeenCalledTimes(2);
  directory.dispose();
});

it('discards an old response across scope changes and prevents a read as Viewer',async()=>{
  const {directory,view,listUsers,read}=fixture();
  const pending=deferred<User[]>();
  listUsers.mockReturnValueOnce(pending.promise);
  directory.configure(view);
  directory.configure({...view,scope:null,active:false});
  expect(listUsers.mock.calls[0][0]?.aborted).toBe(true);
  expect(read()?.users).toBeNull();
  directory.configure({...view,scope:'admin2'});
  expect(listUsers).toHaveBeenCalledTimes(1);
  listUsers.mockResolvedValueOnce([viewer]);
  pending.resolve([admin]);
  await flush();
  expect(read()).toMatchObject({scope:'admin2',users:[viewer]});
  directory.dispose();
});
