import { useCallback, useEffect, useState } from 'react';
import { accountService, ApiError, type AccountService, type Session, type User, type UserInput } from './account-service';
import { LoginPage } from './LoginPage';
import { UserManagement } from './UserManagement';
import { UserDialog } from './UserDialog';
import { DashboardPage } from './DashboardPage';

function message(error: unknown) { return error instanceof Error ? error.message : 'ไม่สามารถดำเนินการได้ โปรดลองอีกครั้ง'; }
export function App({ service = accountService }: { service?: AccountService }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<User | 'add' | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [page, setPage] = useState<'dashboard' | 'users'>('dashboard');
  const expireSession = useCallback(() => { setDialog(null); setUsers([]); setSession(null); setPage('dashboard'); setError('Session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'); }, []);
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
    const timer = window.setInterval(() => { void revalidate(); }, 60_000);
    const onFocus = () => { void revalidate(); };
    window.addEventListener('focus', onFocus);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [session, service]);
  async function login(id: string, password: string) { setBusy(true); setError(null); try { setSession(await service.login(id, password)); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  async function logout() { setBusy(true); setError(null); try { await service.logout(); setSession(null); setUsers([]); setPage('dashboard'); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  async function save(data: UserInput) { if (!dialog) return; setBusy(true); setDialogError(null); try { if (dialog === 'add') await service.createUser(data); else await service.updateUser(dialog.user_id, data); setDialog(null); await loadUsers(); } catch (e) { if (e instanceof ApiError && e.status === 401) { setDialog(null); setSession(null); setUsers([]); setError(message(e)); } else setDialogError(message(e)); } finally { setBusy(false); } }
  if (initializing) return <main className="center-state" role="status">กำลังตรวจสอบ session…</main>;
  if (!session) return <LoginPage busy={busy} error={error} onLogin={login} />;
  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`} id="main-navigation"><div className="brand"><span className="brand-mark">CNC</span><span>CNC Inspection<br /><small>Trend Dashboard</small></span></div><p className="sidebar-label">ภาพรวมและการวิเคราะห์</p><nav aria-label="เมนูหลัก"><button type="button" className={page==='dashboard'?'nav-current':''} aria-current={page==='dashboard'?'page':undefined} onClick={()=>{setPage('dashboard');setMenuOpen(false);}}>แดชบอร์ดแนวโน้ม</button>{session.role === 'admin' && <><button type="button" className={page==='users'?'nav-current':''} aria-current={page==='users'?'page':undefined} onClick={()=>{setPage('users');setMenuOpen(false);}}>จัดการผู้ใช้</button><span>ประวัติการเพิ่มผู้ใช้ · ยังไม่พร้อม</span><span>บันทึกข้อผิดพลาดระบบ · ยังไม่พร้อม</span></>}</nav></aside>
    <div className="main-area"><header className="topbar"><button type="button" className="menu-button" aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(!menuOpen)}>☰ เมนู</button><span>{page==='users' && session.role==='admin'?'จัดการผู้ใช้':'แดชบอร์ดแนวโน้ม'}</span><div className="account"><span>{session.full_name} · {session.role === 'admin' ? 'Admin' : 'Viewer'}</span><button className="text-button" type="button" disabled={busy} onClick={logout}>ออกจากระบบ</button></div></header>
      {error && <p className="error page-error" role="alert">{error}</p>}
      {page==='users' && session.role==='admin' ? <UserManagement users={users} loading={loadingUsers} error={usersError} onAdd={() => {setDialogError(null); setDialog('add');}} onEdit={user => {setDialogError(null); setDialog(user);}} /> : <DashboardPage key={session.user_id} onSessionExpired={expireSession} />}
    </div>{dialog && <UserDialog key={dialog === 'add' ? 'add' : dialog.user_id} user={dialog === 'add' ? null : dialog} busy={busy} error={dialogError} onClose={() => setDialog(null)} onSave={save} />}
  </div>;
}
