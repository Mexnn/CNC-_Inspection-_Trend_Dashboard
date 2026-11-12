import {afterEach, expect, it, vi} from 'vitest';
import {browserRefreshCoordinator} from '../../src/lib/cross-tab-refresh';

afterEach(()=>vi.unstubAllGlobals());

it('coordinates overlapping factory HTTP LAN refreshes without Web Locks and removes the lease', async()=>{
  const map=new Map<string,string>();
  const storage={
    getItem:(k:string)=>map.get(k)??null,
    setItem:(k:string,v:string)=>{map.set(k,v);},
    removeItem:(k:string)=>{map.delete(k);},
  } as Storage;
  vi.stubGlobal('navigator',{});
  vi.stubGlobal('window',{localStorage:storage});
  const a=browserRefreshCoordinator();
  const b=browserRefreshCoordinator();
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  let concurrent=0,maxConcurrent=0;
  const run=async()=>{
    concurrent++;maxConcurrent=Math.max(maxConcurrent,concurrent);
    await new Promise(r=>setTimeout(r,35));
    concurrent--;
    return 'ok';
  };
  const results=await Promise.all([a!(run),b!(run)]);
  expect(results).toEqual(['ok','ok']);
  expect(maxConcurrent).toBe(1);
  expect(map.size).toBe(0);
});

it('fails closed when storage is blocked instead of replaying refresh tokens',async()=>{
  vi.stubGlobal('navigator',{});
  vi.stubGlobal('window',{get localStorage():never{throw new Error('blocked');}});
  const coordinator=browserRefreshCoordinator();
  const rotate=vi.fn(async()=> 'never');
  await expect(coordinator!(rotate)).rejects.toThrow('ไม่สามารถตรวจสอบ Session');
  expect(rotate).not.toHaveBeenCalled();
});

it('does not use browser storage in a non-browser test runtime',()=>{
  vi.stubGlobal('navigator',{});
  vi.stubGlobal('window',undefined);
  expect(browserRefreshCoordinator()).toBeNull();
});