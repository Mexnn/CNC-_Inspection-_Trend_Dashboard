import { Activity, History, LayoutDashboard, ChartNoAxesCombined, LogOut, Menu, Users, X, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { accountService, ApiError, type AccountService, type Session, type User, type UserInput } from '../lib/account-service';
import { LoginPage } from '../features/auth/LoginPage';
import { UserManagement } from '../features/users/UserManagement';
import { UserDialog } from '../features/users/UserDialog';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { DistributionPage } from '../features/process-capability/DistributionPage';
import { LiveDefectPage } from '../features/live/LiveDefectPage';
import { UserImportDialog } from '../features/user-import/UserImportDialog';
import { UserImportHistory } from '../features/user-import/UserImportHistory';
import { UserImportDetail } from '../features/user-import/UserImportDetail';
import { SystemErrorsPage } from '../features/system-errors/SystemErrorsPage';
import type { Batch } from '../features/user-import/user-import-types';
import { startProactiveSessionLifecycle } from '../lib/proactive-session';

function message(error: unknown) { return error instanceof Error ? error.message : 'ไม่สามารถดำเนินการได้ โปรดลองอีกครั้ง'; }
export function App({ service = accountService }: { service?: AccountService }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginErrorEmployeeId, setLoginErrorEmployeeId] = useState<string | null>(null);
  const [loginCooldown, setLoginCooldown] = useState<{ employeeId: string; until: number } | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<User | 'add' | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [page, setPage] = useState<'live' | 'dashboard' | 'distribution' | 'users' | 'import-history' | 'import-detail' | 'system-errors'>('live');
  const [importOpen, setImportOpen] = useState(false);
  const [resumeBatch, setResumeBatch] = useState<Batch | undefined>();
  const [batchId, setBatchId] = useState('');
  const expireSession = useCallback(() => { setDialog(null); setImportOpen(false); setUsers([]); setSession(null); setPage('live'); setError('Session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'); }, []);
  useEffect(() => {
    if (session?.role !== 'admin') return;
    const readRoute = () => { const match = window.location.hash.match(/^#user-import(?:\/(\d+))?$/); if (match) { setBatchId(match[1] ?? ''); setPage(match[1] ? 'import-detail' : 'import-history'); } else if (!window.location.hash) setPage('live'); };
    readRoute(); window.addEventListener('hashchange', readRoute); return () => window.removeEventListener('hashchange', readRoute);
  }, [session?.role, session?.user_id]);
  function goHistory(id?: string) { const hash = id ? `#user-import/${encodeURIComponent(id)}` : '#user-import'; window.location.hash = hash; setBatchId(id ?? ''); setPage(id ? 'import-detail' : 'import-history'); setMenuOpen(false); }
  function goPage(next:'live'|'dashboard'|'distribution'|'users'|'system-errors') { if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search); setPage(next); setMenuOpen(false); }
  const loadUsers = useCallback(async () => { setLoadingUsers(true); setUsersError(null); try { setUsers(await service.listUsers()); } catch (e) { if (e instanceof ApiError && e.status === 401) { setSession(null); setUsers([]); setError(message(e)); } else if (e instanceof ApiError && e.status === 403) { setUsers([]); setUsersError(message(e)); } else setUsersError(message(e)); } finally { setLoadingUsers(false); } }, [service]);
  useEffect(() => { let active = true; service.currentSession().then(value => { if (active) setSession(value); }).catch(() => { if (active) setError('ไม่สามารถตรวจสอบ session ได้ โปรดลองเข้าสู่ระบบ'); }).finally(() => { if (active) setInitializing(false); }); return () => { active = false; }; }, [service]);
  useEffect(() => { if (session?.role === 'admin') void loadUsers(); }, [session, loadUsers]);
  useEffect(() => {
    if (!session) return;
    let active = true;
    async function revalidate() {
      try {
        const current = await service.currentSession();
        if (!active) return;
        if (!current) {
          setDialog(null);
          setUsers([]);
          setSession(null);
          setError('Session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง');
        } else {
          setSession(previous => previous && current.user_id === previous.user_id && current.role === previous.role && current.full_name === previous.full_name && current.employee_id === previous.employee_id ? previous : current);
        }
      } catch {
        // A temporary network failure does not establish that the session expired.
      }
    }
    // Hidden tabs do not poll authentication endlessly; visibility/focus rechecks on return.
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void revalidate(); }, 60_000);
    const onFocus = () => { void revalidate(); };
    window.addEventListener('focus', onFocus);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [session, service]);
  useEffect(() => {
    if (!session) return;
    return startProactiveSessionLifecycle(service, current => {
      setSession(previous => previous && current.user_id === previous.user_id && current.role === previous.role && current.full_name === previous.full_name && current.employee_id === previous.employee_id ? previous : current);
    }, expireSession);
  }, [session, service, expireSession]);
  async function login(id: string, password: string) {
    if (loginCooldown?.employeeId === id && Date.now() < loginCooldown.until) return;
    setBusy(true);
    setError(null);
    setLoginErrorEmployeeId(null);
    try {
      setSession(await service.login(id, password));
      setLoginCooldown(null);
    } catch (e) {
      setError(message(e));
      setLoginErrorEmployeeId(id);
      if (e instanceof ApiError && e.status === 429 && e.retryAfterSeconds)
        setLoginCooldown({ employeeId: id, until: Date.now() + e.retryAfterSeconds * 1000 });
    } finally { setBusy(false); }
  }
  async function logout() { setBusy(true); setError(null); try { await service.logout(); setSession(null); setUsers([]); setImportOpen(false); goPage('live'); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  async function save(data: UserInput) { if (!dialog) return; setBusy(true); setDialogError(null); try { if (dialog === 'add') await service.createUser(data); else await service.updateUser(dialog.user_id, data); setDialog(null); await loadUsers(); } catch (e) { if (e instanceof ApiError && e.status === 401) { setDialog(null); setSession(null); setUsers([]); setError(message(e)); } else setDialogError(message(e)); } finally { setBusy(false); } }
  if (initializing) return <main className="center-state" role="status">กำลังตรวจสอบ session…</main>;
  if (!session) return <LoginPage busy={busy} error={error} errorEmployeeId={loginErrorEmployeeId} retryUntil={loginCooldown?.until} retryEmployeeId={loginCooldown?.employeeId} onLogin={login} />;
  return <div className="app-shell">
    {menuOpen && <button type="button" className="menu-scrim" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)} />}
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`} id="main-navigation"><div className="brand"><span className="brand-mark">CNC</span><span>CNC Inspection<br /><small>Trend Dashboard</small></span><button type="button" className="sidebar-close" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)}><X size={20} /></button></div><p className="sidebar-label">WORKSPACE</p><nav aria-label="เมนูหลัก"><button type="button" className={page==='live'?'nav-current':''} aria-current={page==='live'?'page':undefined} onClick={()=>goPage('live')}><Activity size={18} aria-hidden="true" />Live Defect Monitoring</button><button type="button" className={page==='dashboard'?'nav-current':''} aria-current={page==='dashboard'?'page':undefined} onClick={()=>goPage('dashboard')}><LayoutDashboard size={18} aria-hidden="true" />แดชบอร์ดแนวโน้ม</button><button type="button" className={page==='distribution'?'nav-current':''} aria-current={page==='distribution'?'page':undefined} onClick={()=>goPage('distribution')}><ChartNoAxesCombined size={18} aria-hidden="true" />Process Capability Analysis</button>{session.role === 'admin' && <><button type="button" className={page==='users'?'nav-current':''} aria-current={page==='users'?'page':undefined} onClick={()=>goPage('users')}><Users size={18} aria-hidden="true" />จัดการผู้ใช้</button><button type="button" className={page.startsWith('import-')?'nav-current':''} aria-current={page.startsWith('import-')?'page':undefined} onClick={()=>goHistory()}><History size={18} aria-hidden="true" />ประวัติการเพิ่มผู้ใช้</button><button type="button" className={page==='system-errors'?'nav-current':''} aria-current={page==='system-errors'?'page':undefined} onClick={()=>goPage('system-errors')}><ShieldAlert size={18} aria-hidden="true" />บันทึกข้อผิดพลาดระบบ</button></>}</nav><div className="sidebar-footer"><Activity size={16} aria-hidden="true" /> CNC INSPECTION</div></aside>
    <div className="main-area"><header className="topbar"><button type="button" className="menu-button" aria-label={menuOpen ? 'ปิดเมนู' : 'เปิดเมนู'} aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button><span className="topbar-title">{page==='users' ? 'จัดการผู้ใช้' : page==='import-history' ? 'ประวัติการเพิ่มผู้ใช้' : page==='import-detail' ? 'รายละเอียดการเพิ่มผู้ใช้' : page==='system-errors' ? 'บันทึกข้อผิดพลาดระบบ' : page==='live' ? 'Live Defect Monitoring' : page==='distribution' ? 'Process Capability Analysis' : 'แดชบอร์ดแนวโน้ม'}</span><div className="account"><span className="avatar" aria-hidden="true">{session.full_name.trim().charAt(0).toUpperCase()}</span><span className="account-name">{session.full_name}<small>{session.role === 'admin' ? 'Admin' : 'Viewer'}</small></span><button className="logout-button" aria-label="ออกจากระบบ" type="button" disabled={busy} onClick={logout}><LogOut size={17} aria-hidden="true" /><span>ออกจากระบบ</span></button></div></header>
      {error && <p className="error page-error" role="alert">{error}</p>}
      {session.role==='admin' && page==='system-errors' ? <SystemErrorsPage onExpired={expireSession}/> : session.role==='admin' && page==='import-history' ? <UserImportHistory onOpen={goHistory} onBack={()=>goPage('users')} onExpired={expireSession}/> : session.role==='admin' && page==='import-detail' ? <UserImportDetail key={batchId} batchId={batchId} userId={session.user_id} onBack={()=>goHistory()} onContinue={batch=>{setResumeBatch(batch);setImportOpen(true);}} onExpired={expireSession}/> : page==='users' && session.role==='admin' ? <UserManagement users={users} loading={loadingUsers} error={usersError} onRefresh={() => { void loadUsers(); }} onAdd={() => {setDialogError(null); setDialog('add');}} onEdit={user => {setDialogError(null); setDialog(user);}} onImport={()=>{setResumeBatch(undefined);setImportOpen(true);}} onHistory={()=>goHistory()} /> : page==='live' ? <LiveDefectPage key={session.user_id} onSessionExpired={expireSession} onOpenDetailed={()=>goPage('dashboard')}/> : page==='distribution' ? <DistributionPage key={session.user_id} onSessionExpired={expireSession}/> : <DashboardPage key={session.user_id} onSessionExpired={expireSession} />}
    </div>{dialog && <UserDialog key={dialog === 'add' ? 'add' : dialog.user_id} user={dialog === 'add' ? null : dialog} busy={busy} error={dialogError} onClose={() => setDialog(null)} onSave={save} />}{importOpen && session.role==='admin' && <UserImportDialog userId={session.user_id} initialBatch={resumeBatch} onClose={()=>{setImportOpen(false);void loadUsers();}} onHistory={()=>{setImportOpen(false);goHistory();}} onExpired={expireSession}/>}
  </div>;
}
