import { Activity, History, LogOut, Menu, Users, X, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { accountService, ApiError, type AccountService, type Session, type User, type UserInput } from '../lib/account-service';
import { LoginPage } from '../features/auth/LoginPage';
import { UserManagement } from '../features/users/UserManagement';
import { UserDialog } from '../features/users/UserDialog';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import {dashboardService} from '../features/dashboard/dashboard-service';
import { DistributionPage } from '../features/process-capability/DistributionPage';
import { LiveDefectPage } from '../features/live/LiveDefectPage';
import { UserImportDialog } from '../features/user-import/UserImportDialog';
import { UserImportHistory } from '../features/user-import/UserImportHistory';
import { UserImportDetail } from '../features/user-import/UserImportDetail';
import { SystemErrorsPage } from '../features/system-errors/SystemErrorsPage';
import type { Batch } from '../features/user-import/user-import-types';
import { DashboardNavigation } from './DashboardNavigation';
import { readPreference, writePreference, clearPreferences, clearAllPreferences, record } from '../lib/ui-preferences';
import { startProactiveSessionLifecycle } from '../lib/proactive-session';
import { createExpiryVerifier } from '../lib/session-expiry';
import { SessionExpiredModal } from '../features/auth/SessionExpiredModal';

const SESSION_MARKER='cnc-dashboard-active-session-v1';
const SESSION_CHANGE='cnc-dashboard-session-change-v1';
function signalSessionChange() { try { localStorage.setItem(SESSION_CHANGE, `${Date.now()}-${Math.random()}`); } catch { /* Focus revalidation remains available. */ } }
function sessionMarker(value?:boolean) {
  let found=false;
  for(const storage of [()=>sessionStorage,()=>localStorage])try {
    const store=storage();
    if(value===true)store.setItem(SESSION_MARKER,'1'); else if(value===false)store.removeItem(SESSION_MARKER);
    found=store.getItem(SESSION_MARKER)==='1' || found;
  } catch { /* Storage may be unavailable; no secret is stored. */ }
  return found;
}

type SavedPage='live'|'dashboard'|'distribution'|'users'|'import-history'|'system-errors';
export function allowedPage(value:unknown,role:string):SavedPage {
 if(value==='live'||value==='dashboard'||value==='distribution')return value;
 if(role==='admin'&&(value==='users'||value==='import-history'||value==='system-errors'))return value;
 return 'live';
}
function message(error: unknown) { return error instanceof Error ? error.message : 'ไม่สามารถดำเนินการได้ โปรดลองอีกครั้ง'; }
export function App({ service = accountService }: { service?: AccountService }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [expired, setExpired] = useState(false);
  const [verificationState, setVerificationState] = useState<'ready'|'checking'|'offline'>('ready');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginErrorEmployeeId, setLoginErrorEmployeeId] = useState<string | null>(null);
  const [loginCooldown, setLoginCooldown] = useState<{ employeeId: string; until: number } | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<User | 'add' | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(true);
  const [previewStatus,setPreviewStatus]=useState<{available:boolean;synthetic:boolean;runtime:boolean;fixture:boolean;capturedAt:string|null;counts:string|null}|false|null>(null);
  const [page, setPage] = useState<'live' | 'dashboard' | 'distribution' | 'users' | 'import-history' | 'import-detail' | 'system-errors'>('live');
  const [importOpen, setImportOpen] = useState(false);
  const [resumeBatch, setResumeBatch] = useState<Batch | undefined>();
  const [batchId, setBatchId] = useState('');
  useEffect(()=>{if(!session){setPreviewStatus(null);return;}
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined;
    let synthetic=false,runtime=false,fixture=false,retry=false;
    const refresh=()=>void dashboardService.previewStatus(controller.signal).then(result=>{
      if(controller.signal.aborted)return;
      const groups=result.stations;
      retry=false;
      if(!result.primary){setPreviewStatus(false);return;}
      synthetic=result.source==='synthetic';
      runtime=result.source==='factory';
      fixture=result.fixture===true;
      setPreviewStatus({available:result.available,synthetic,runtime,fixture,capturedAt:groups?.center?.captured_at??null,
        counts:groups?(['center','arm','boom'] as const).map(s=>s.toUpperCase()+' '+(groups[s]?.displayed??0)).join(' · '):null});
    }).catch(()=>{
      retry=true;
      if(!controller.signal.aborted)setPreviewStatus((synthetic||runtime)?{available:false,synthetic,runtime,fixture,capturedAt:null,counts:null}:null);
    }).finally(()=>{if((synthetic||runtime||retry)&&!controller.signal.aborted)timer=setTimeout(refresh,15000);});
    refresh();
    return()=>{controller.abort();clearTimeout(timer);};
  },[session?.user_id]);
  const sessionRef=useRef<Session|null>(null); sessionRef.current=session;
  const authGeneration=useRef(0);
  const loggingOut=useRef(false);
  const establishSession=useCallback((current:Session|null)=>{
    const previous=sessionRef.current;
    if(!current)clearAllPreferences();
    if(previous && current && previous.user_id===current.user_id && previous.role!==current.role)clearPreferences(previous.user_id);
    if(current && (!previous || previous.user_id!==current.user_id || previous.role!==current.role)) {
      const saved=readPreference(current.user_id,'navigation',v=>record(v)?v:null,{} as Record<string,unknown>);
      const match=current.role==='admin' ? window.location.hash.match(/^#user-import(?:\/(\d+))?$/) : null;
      setPage(match ? (match[1]?'import-detail':'import-history') : allowedPage(saved.page,current.role));
      setBatchId(match?.[1]??'');setDashboardOpen(typeof saved.open==='boolean'?saved.open:true);
      setDialog(null);setImportOpen(false);setResumeBatch(undefined);setUsers([]);setLoadingUsers(current.role==='admin');
    }
    if(current && !previous){authGeneration.current++;sessionMarker(true);setExpired(false);setVerificationState('ready');}
    sessionRef.current=current;setSession(current);
  },[]);
  const expireSession = useCallback(() => { if(!sessionRef.current || loggingOut.current)return;  clearPreferences(sessionRef.current.user_id); authGeneration.current++; service.invalidateSession?.(); sessionRef.current=null; setDialog(null); setImportOpen(false); setResumeBatch(undefined); setBatchId(''); setMenuOpen(false); setUsers([]); setSession(null); setPage('live'); if(window.location.hash)history.replaceState(null,'',window.location.pathname+window.location.search); setError(null); setExpired(true); signalSessionChange(); }, [service]);
  const verifyExpiry = useMemo(()=>{
    let generation=0;
    const verify=createExpiryVerifier(async()=>{generation=authGeneration.current;return service.currentSession();},()=>{if(generation===authGeneration.current)expireSession();});
    return ()=>{if(sessionRef.current)void verify();};
  },[service,expireSession]);
  useEffect(()=>{
    const onStorage=(event:StorageEvent)=>{if(event.key===SESSION_CHANGE)verifyExpiry();};
    window.addEventListener('storage',onStorage);
    return ()=>window.removeEventListener('storage',onStorage);
  },[verifyExpiry]);
  useEffect(() => {
    if (session?.role !== 'admin') return;
    const readRoute = () => { const match = window.location.hash.match(/^#user-import(?:\/(\d+))?$/); if (match || !window.location.hash) { const saved=readPreference(session.user_id,'navigation',v=>record(v)?v:null,{} as Record<string,unknown>); writePreference(session.user_id,'navigation',{page:match?'import-history':'live',open:typeof saved.open==='boolean'?saved.open:true}); if(match){setBatchId(match[1] ?? '');setPage(match[1] ? 'import-detail' : 'import-history');}else setPage('live'); } };
    if (/^#user-import(?:\/\d+)?$/.test(window.location.hash)) readRoute(); window.addEventListener('hashchange', readRoute); return () => window.removeEventListener('hashchange', readRoute);
  }, [session?.role, session?.user_id]);
  function goHistory(id?: string) { if(session)writePreference(session.user_id,'navigation',{page:'import-history',open:dashboardOpen}); const hash = id ? `#user-import/${encodeURIComponent(id)}` : '#user-import'; window.location.hash = hash; setBatchId(id ?? ''); setPage(id ? 'import-detail' : 'import-history'); setMenuOpen(false); }
  function goPage(next:'live'|'dashboard'|'distribution'|'users'|'system-errors') { if(session)writePreference(session.user_id,'navigation',{page:next,open:['live','dashboard','distribution'].includes(next)?true:dashboardOpen}); if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search); setPage(next); if (next === 'live' || next === 'dashboard' || next === 'distribution') setDashboardOpen(true); setMenuOpen(false); }
  const loadUsers = useCallback(async () => { const userId=sessionRef.current?.user_id; const current=()=>Boolean(userId && sessionRef.current?.user_id===userId && sessionRef.current.role==='admin'); setLoadingUsers(true); setUsersError(null); try { const data=await service.listUsers(); if(current())setUsers(data); } catch (e) { if(!current())return; if (e instanceof ApiError && e.status === 401) { verifyExpiry(); setUsersError('ไม่สามารถโหลดรายชื่อผู้ใช้ กรุณาลองอีกครั้ง'); } else if (e instanceof ApiError && e.status === 403) { setUsers([]); setUsersError(message(e)); } else setUsersError(message(e)); } finally { if(current())setLoadingUsers(false); } }, [service, verifyExpiry]);
  useEffect(() => { let active = true; service.currentSession().then(value => { if (active) {if(!value && sessionMarker())setExpired(true); establishSession(value);} }).catch(() => { if (active) setError('ไม่สามารถตรวจสอบ session ได้ โปรดลองเข้าสู่ระบบ'); }).finally(() => { if (active) setInitializing(false); }); return () => { active = false; }; }, [service, establishSession]);
  useEffect(() => { if (session?.role === 'admin') void loadUsers(); }, [session, loadUsers]);
  useEffect(() => {
    if (!session) return;
    let active = true;
    async function revalidate(block = false) {
      const generation=authGeneration.current;
      if(block)setVerificationState('checking');
      try {
        const current = await service.currentSession();
        if (!active || generation!==authGeneration.current) return;
        if (!current) {
          expireSession();
        } else {
          if(current.user_id!==sessionRef.current?.user_id || current.role!==sessionRef.current?.role) establishSession(current);
          else setSession(previous => previous && current.full_name === previous.full_name && current.employee_id === previous.employee_id ? previous : current);
          if(block)setVerificationState('ready');
        }
      } catch {
        // A temporary network failure does not establish that the session expired.
        if(active && block && generation===authGeneration.current)setVerificationState('offline');
      }
    }
    // Hidden tabs do not poll authentication endlessly; visibility/focus rechecks on return.
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void revalidate(); }, 60_000);
    const onFocus = () => { if(document.visibilityState!=='hidden')void revalidate(true); };
    const onVisibility = () => { if(document.visibilityState==='hidden')setVerificationState('checking'); else void revalidate(true); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange',onVisibility); };
  }, [session, service, expireSession, establishSession]);
  useEffect(() => {
    if (!session) return;
    const generation=authGeneration.current;
    return startProactiveSessionLifecycle(service, current => {
      if(!sessionRef.current || generation!==authGeneration.current)return;
      if(current.user_id!==sessionRef.current?.user_id || current.role!==sessionRef.current?.role) establishSession(current);
      else setSession(previous => previous && current.full_name === previous.full_name && current.employee_id === previous.employee_id ? previous : current);
    }, () => {if(generation===authGeneration.current)expireSession();});
  }, [session, service, expireSession, establishSession]);
  async function login(id: string, password: string) {
    if (loginCooldown?.employeeId === id && Date.now() < loginCooldown.until) return;
    setBusy(true);
    setError(null);
    setLoginErrorEmployeeId(null);
    try {
      establishSession(await service.login(id, password));
      setLoginCooldown(null);
    } catch (e) {
      setError(message(e));
      setLoginErrorEmployeeId(id);
      if (e instanceof ApiError && e.status === 429 && e.retryAfterSeconds)
        setLoginCooldown({ employeeId: id, until: Date.now() + e.retryAfterSeconds * 1000 });
    } finally { setBusy(false); }
  }
  async function logout() { loggingOut.current=true; setBusy(true); setError(null); try { await service.logout(); authGeneration.current++; sessionMarker(false); if(session)clearPreferences(session.user_id); sessionRef.current=null; setSession(null); setUsers([]); setImportOpen(false); setResumeBatch(undefined); setBatchId(''); setDialog(null); setMenuOpen(false); setPage('live'); if(window.location.hash)history.replaceState(null,'',window.location.pathname+window.location.search); signalSessionChange(); } catch (e) { setError(message(e)); } finally { loggingOut.current=false; setBusy(false); } }
  async function save(data: UserInput) { if (!dialog) return; setBusy(true); setDialogError(null); try { if (dialog === 'add') await service.createUser(data); else await service.updateUser(dialog.user_id, data); setDialog(null); await loadUsers(); } catch (e) { if (e instanceof ApiError && e.status === 401) { verifyExpiry(); setDialogError('ไม่สามารถบันทึกได้ กรุณาตรวจสอบและลองอีกครั้ง'); } else setDialogError(message(e)); } finally { setBusy(false); } }
  if (initializing) return <main className="center-state" role="status">กำลังตรวจสอบ session…</main>;
  if (!session) return <><div inert={expired || undefined}><LoginPage busy={busy} error={error} errorEmployeeId={loginErrorEmployeeId} retryUntil={loginCooldown?.until} retryEmployeeId={loginCooldown?.employeeId} onLogin={login} /></div>{expired && <SessionExpiredModal onContinue={()=>{sessionMarker(false);setExpired(false);requestAnimationFrame(()=>document.getElementById('employee-id')?.focus());}} />}</>;
  return <>{verificationState!=='ready' && <main className="center-state" role="status">{verificationState==='checking' ? 'กำลังตรวจสอบ session…' : <div><p>ไม่สามารถตรวจสอบ session ได้ กรุณาตรวจสอบการเชื่อมต่อ</p><button className="button primary" type="button" onClick={()=>window.dispatchEvent(new Event('focus'))}>ลองอีกครั้ง</button></div>}</main>}<div hidden={verificationState!=='ready'} inert={verificationState!=='ready' || undefined}><div className="app-shell">
    {menuOpen && <button type="button" className="menu-scrim" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)} />}
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`} id="main-navigation"><div className="brand"><span className="brand-mark">CNC</span><span>CNC Inspection<br /><small>Trend Dashboard</small></span><button type="button" className="sidebar-close" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)}><X size={20} /></button></div><p className="sidebar-label">WORKSPACE</p><nav aria-label="เมนูหลัก"><DashboardNavigation page={page} open={dashboardOpen} onToggle={()=>setDashboardOpen(value=>{const next=!value;writePreference(session.user_id,'navigation',{page:page==='import-detail'?'import-history':page,open:next});return next;})} onNavigate={goPage} />{session.role === 'admin' && <><button type="button" className={page==='users'?'nav-current':''} aria-current={page==='users'?'page':undefined} onClick={()=>goPage('users')}><Users size={18} aria-hidden="true" />จัดการผู้ใช้</button><button type="button" className={page.startsWith('import-')?'nav-current':''} aria-current={page.startsWith('import-')?'page':undefined} onClick={()=>goHistory()}><History size={18} aria-hidden="true" />ประวัติการเพิ่มผู้ใช้</button><button type="button" className={page==='system-errors'?'nav-current':''} aria-current={page==='system-errors'?'page':undefined} onClick={()=>goPage('system-errors')}><ShieldAlert size={18} aria-hidden="true" />บันทึกข้อผิดพลาดระบบ</button></>}</nav><div className="sidebar-footer"><Activity size={16} aria-hidden="true" /> CNC INSPECTION</div></aside>
    <div className="main-area"><header className="topbar"><button type="button" className="menu-button" aria-label={menuOpen ? 'ปิดเมนู' : 'เปิดเมนู'} aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button><span className="topbar-title">{page==='users' ? 'จัดการผู้ใช้' : page==='import-history' ? 'ประวัติการเพิ่มผู้ใช้' : page==='import-detail' ? 'รายละเอียดการเพิ่มผู้ใช้' : page==='system-errors' ? 'บันทึกข้อผิดพลาดระบบ' : page==='live' ? 'Live Defect Monitoring' : page==='distribution' ? 'Process Capability Analysis' : 'แดชบอร์ดแนวโน้ม'}</span><div className="account"><span className="avatar" aria-hidden="true">{session.full_name.trim().charAt(0).toUpperCase()}</span><span className="account-name">{session.full_name}<small>{session.role === 'admin' ? 'Admin' : 'Viewer'}</small></span><button className="logout-button" aria-label="ออกจากระบบ" type="button" disabled={busy} onClick={logout}><LogOut size={17} aria-hidden="true" /><span>ออกจากระบบ</span></button></div></header>
      {previewStatus&&['live','dashboard','distribution'].includes(page)&&<section aria-label="แหล่งข้อมูล Dashboard" style={{padding:'8px 20px',borderBottom:'1px solid #d1d5db'}}>
        <span role="status" style={{fontSize:'12px'}}>
          {previewStatus.synthetic
           ? 'ข้อมูลสังเคราะห์ · '+(previewStatus.available?(previewStatus.counts??''):'ยังไม่มีผลซิงก์ล่าสุด')
           : previewStatus.runtime ? 'Factory Runtime · '+(previewStatus.fixture?'ข้อมูลทดสอบแยก (ไม่ใช่ Live) · ':'')+(previewStatus.available?(previewStatus.counts??''):'ยังไม่มีผลซิงก์ล่าสุด')+' · ตรวจสอบสถานะใน System Health'
           : previewStatus.available
           ? 'One-time Factory Import · '+(previewStatus.capturedAt?new Date(previewStatus.capturedAt).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'}):'')
              +' · '+(previewStatus.counts??'')+' · Technical Preview'
           : 'ยังไม่มีข้อมูลนำเข้าจาก Factory'}
        </span>
      </section>}
      {error && <p className="error page-error" role="alert">{error}</p>}
      {session.role==='admin' && page==='system-errors' ? <SystemErrorsPage key={session.user_id} userId={session.user_id} onExpired={verifyExpiry}/> : session.role==='admin' && page==='import-history' ? <UserImportHistory key={session.user_id} userId={session.user_id} onOpen={goHistory} onBack={()=>goPage('users')} onExpired={verifyExpiry}/> : session.role==='admin' && page==='import-detail' ? <UserImportDetail key={batchId} batchId={batchId} userId={session.user_id} onBack={()=>goHistory()} onContinue={batch=>{setResumeBatch(batch);setImportOpen(true);}} onExpired={verifyExpiry}/> : page==='users' && session.role==='admin' ? <UserManagement key={session.user_id} userId={session.user_id} users={users} loading={loadingUsers} error={usersError} onRefresh={() => { void loadUsers(); }} onAdd={() => {setDialogError(null); setDialog('add');}} onEdit={user => {setDialogError(null); setDialog(user);}} onImport={()=>{setResumeBatch(undefined);setImportOpen(true);}} onHistory={()=>goHistory()} /> : page==='live' ? <LiveDefectPage userId={session.user_id} key={session.user_id} onSessionExpired={verifyExpiry} onOpenDetailed={()=>goPage('dashboard')}/> : page==='distribution' ? <DistributionPage userId={session.user_id} key={session.user_id} onSessionExpired={verifyExpiry}/> : <DashboardPage userId={session.user_id} key={session.user_id} onSessionExpired={verifyExpiry} showDemoFooter={previewStatus===false} />}
    </div>{dialog && <UserDialog key={dialog === 'add' ? 'add' : dialog.user_id} user={dialog === 'add' ? null : dialog} busy={busy} error={dialogError} onClose={() => setDialog(null)} onSave={save} />}{importOpen && session.role==='admin' && <UserImportDialog userId={session.user_id} initialBatch={resumeBatch} onClose={()=>{setImportOpen(false);void loadUsers();}} onHistory={()=>{setImportOpen(false);goHistory();}} onExpired={verifyExpiry}/>}
  </div></div></>;
}
