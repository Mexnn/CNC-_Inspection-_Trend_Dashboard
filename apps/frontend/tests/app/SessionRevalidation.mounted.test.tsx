// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { ApiError, type AccountService, type Session } from '../../src/lib/account-service';
import { dashboardService } from '../../src/features/dashboard/dashboard-service';

const admin:Session={user_id:'admin-id',employee_id:'admin',full_name:'Admin fixture',role:'admin',is_active:true};
const viewer:Session={user_id:'viewer-id',employee_id:'99999',full_name:'Viewer fixture',role:'viewer',is_active:true};

beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 vi.spyOn(dashboardService,'freshness').mockResolvedValue({status:'unavailable',version:null,last_confirmed_at:null});
 vi.spyOn(dashboardService,'live').mockResolvedValue({section:'center',count:0,ok_count:0,ng_count:0,unknown_count:0,
  latest_registered_at_local:null,vehicles:[],top_defects:[]});
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();sessionStorage.clear();localStorage.clear();});

function fixture(currentSession:AccountService['currentSession']){
 const service:AccountService={currentSession,login:vi.fn(),logout:vi.fn(),listUsers:vi.fn().mockResolvedValue([]),
  createUser:vi.fn(),updateUser:vi.fn()};
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);
 return {host,show:()=>act(async()=>root.render(<App service={service}/>)),
  close:async()=>{await act(async()=>root.unmount());host.remove();}};
}

it('leaves the authorized view visible through one coalesced focus and visibility check',async()=>{
 let resolve!:(value:Session|null)=>void;
 const current=vi.fn().mockResolvedValueOnce(admin).mockImplementation(()=>new Promise<Session|null>(done=>{resolve=done;}));
 const app=fixture(current);
 try {
  await app.show();
  const shell=app.host.querySelector('.app-shell')!;
  await act(async()=>{
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new Event('focus'));
   window.dispatchEvent(new Event('focus'));
  });
  expect(current).toHaveBeenCalledTimes(2);
  expect(shell.closest('[hidden], [inert]')).toBeNull();
  expect(app.host.textContent).toContain('Admin fixture');
  await act(async()=>resolve(null));
  expect(app.host.querySelector('.app-shell')).toBeNull();
  expect(app.host.querySelector('.session-expired-dialog')).not.toBeNull();
 }finally{await app.close();}
});

it('discards the old role during a cross-tab change even when an older check finishes first',async()=>{
 let resolve!:(value:Session)=>void;
 const current=vi.fn().mockResolvedValueOnce(admin)
  .mockImplementationOnce(()=>new Promise<Session>(done=>{resolve=done;})).mockResolvedValue(viewer);
 const app=fixture(current);
 try {
  await app.show();
  expect(app.host.textContent).toContain('จัดการการซิงค์ข้อมูล');
  await act(async()=>window.dispatchEvent(new Event('focus')));
  await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:'cnc-dashboard-session-change-v1'})));
  expect(app.host.querySelector('.app-shell')?.closest('[inert]')).not.toBeNull();
  expect(app.host.querySelector('.live-page')).toBeNull();
  await act(async()=>resolve(admin));
  expect(current).toHaveBeenCalledTimes(3);
  expect(app.host.textContent).toContain('Viewer fixture');
  expect(app.host.textContent).not.toContain('Admin fixture');
  expect(app.host.textContent).not.toContain('จัดการการซิงค์ข้อมูล');
 }finally{await app.close();}
});

it('stops reopening protected views when an endpoint still denies access after session recovery',async()=>{
 const current=vi.fn().mockResolvedValue(viewer);
 vi.mocked(dashboardService.freshness).mockRejectedValue(new ApiError(401,'UNAUTHENTICATED'));
 const app=fixture(current);
 try {
  await app.show();
  expect(app.host.textContent).toContain('ไม่สามารถยืนยันสิทธิ์เข้าถึงข้อมูล');
  expect(app.host.querySelector('.live-page')).toBeNull();
  expect(current).toHaveBeenCalledTimes(2);
  expect(dashboardService.freshness).toHaveBeenCalledTimes(2);
 }finally{await app.close();}
});
