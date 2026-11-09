import { useState } from 'react';
import { ChevronLeft, ChevronRight, History, Plus, RefreshCw, Upload, UsersRound, ShieldCheck, Eye, UserRoundCheck } from 'lucide-react';
import './user-management-modern.css';
import type { User } from '../../lib/account-service';
import { filterUsers, paginateUsers, type UserFilters } from './user-filters';
type Props = { users: User[]; loading: boolean; error: string | null; onRefresh: () => void; onAdd: () => void; onEdit: (user: User) => void; onImport?: () => void; onHistory?: () => void };
function lastLogin(value: string | null) {
  if (!value) return 'ยังไม่เคยเข้าสู่ระบบ';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'ไม่ทราบเวลา' : new Intl.DateTimeFormat('th-TH', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Bangkok'}).format(date);
}
export function UserManagement({ users, loading, error, onRefresh, onAdd, onEdit, onImport, onHistory }: Props) {
  const [filters, setFilters] = useState<UserFilters>({ search: '', role: 'all', status: 'all' });
  const [requestedPage, setRequestedPage] = useState(1);
  const filteredUsers = filterUsers(users, filters);
  const { items: pageUsers, page, totalPages, first, last } = paginateUsers(filteredUsers, requestedPage);
  const updateFilters = (next: UserFilters) => { setFilters(next); setRequestedPage(1); };
  const counts = [
    {label:'บัญชีทั้งหมด',count:users.length,helper:'บัญชีทั้งหมดในระบบ',icon:UsersRound,tone:'all'},
    {label:'Admin',count:users.filter(u => u.role === 'admin').length,helper:'จัดการสิทธิ์ผู้ใช้งาน',icon:ShieldCheck,tone:'admin'},
    {label:'Viewer',count:users.filter(u => u.role === 'viewer').length,helper:'เข้าดู Dashboard',icon:Eye,tone:'viewer'},
    {label:'ใช้งาน',count:users.filter(u => u.is_active).length,helper:'บัญชีที่เปิดใช้งาน',icon:UserRoundCheck,tone:'active'},
  ] as const;
  return <section className="content" aria-labelledby="users-title">
    <p className="eyebrow">ADMIN / ACCESS CONTROL</p><h1 id="users-title">จัดการผู้ใช้</h1><p className="muted">รายชื่อผู้ใช้งานทั้งหมด • เพิ่มผู้ใช้ทีละคน</p>
    {!loading && !error && <div className="counts user-overview" aria-label="สรุปจำนวนบัญชีผู้ใช้งาน">{counts.map(({label,count,helper,icon:Icon,tone}) => <article className={`user-overview-card tone-${tone}`} key={label}><div className="user-overview-top"><span>{label}</span><span className="user-overview-icon"><Icon size={19} aria-hidden="true"/></span></div><strong>{count.toLocaleString('th-TH')}</strong><span className="user-overview-helper">{helper}</span></article>)}</div>}
    <div className="section-heading"><h2>รายชื่อผู้ใช้งาน</h2><div className="actions"><button type="button" className="button secondary" disabled={loading} onClick={onRefresh} aria-label="รีเฟรชรายชื่อผู้ใช้"><RefreshCw size={16} aria-hidden="true" />{loading ? 'กำลังรีเฟรช…' : 'รีเฟรชรายชื่อ'}</button><button type="button" className="button secondary" onClick={onHistory}><History size={16} aria-hidden="true" />ประวัติการเพิ่มผู้ใช้</button><button type="button" className="button primary" onClick={onAdd}><Plus size={16} aria-hidden="true" />เพิ่มผู้ใช้</button><button type="button" className="button secondary" onClick={onImport}><Upload size={16} aria-hidden="true" />เพิ่มผู้ใช้หลายคน</button></div></div>
    <fieldset className="user-filters" disabled={loading || !!error}>
      <legend className="sr-only">ค้นหาและกรองผู้ใช้</legend>
      <div><label htmlFor="user-search">ค้นหารหัสพนักงานหรือชื่อ</label><input id="user-search" type="search" autoComplete="off" placeholder="รหัสพนักงานหรือชื่อ-นามสกุล" value={filters.search} onChange={e => updateFilters({...filters, search: e.target.value})} /></div>
      <div><label htmlFor="user-role-filter">บทบาท</label><select id="user-role-filter" value={filters.role} onChange={e => updateFilters({...filters, role: e.target.value as UserFilters['role']})}><option value="all">ทุกบทบาท</option><option value="admin">Admin</option><option value="viewer">Viewer</option></select></div>
      <div><label htmlFor="user-status-filter">สถานะ</label><select id="user-status-filter" value={filters.status} onChange={e => updateFilters({...filters, status: e.target.value as UserFilters['status']})}><option value="all">ทุกสถานะ</option><option value="active">ใช้งาน</option><option value="inactive">ระงับ</option></select></div>
      <button type="button" className="button secondary" onClick={() => updateFilters({search:'', role:'all', status:'all'})}>ล้างตัวกรอง</button>
    </fieldset>
    {!loading && !error && <p className="filter-result" aria-live="polite">แสดง {filteredUsers.length} จาก {users.length} บัญชี</p>}
    {loading ? <p role="status">กำลังโหลดรายชื่อผู้ใช้…</p> : error ? <p className="error" role="alert">{error}</p> : users.length === 0 ? <div className="empty">ยังไม่มีผู้ใช้</div> : filteredUsers.length === 0 ? <div className="empty">ไม่พบผู้ใช้ที่ตรงกับการค้นหาหรือตัวกรอง</div> : <>
      <div className="table-wrap" tabIndex={0} aria-label="ตารางรายชื่อผู้ใช้ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"><table><thead><tr><th>รหัสพนักงาน</th><th>ชื่อ-นามสกุล</th><th>Role</th><th>สถานะ</th><th>Login ล่าสุด</th><th>Action</th></tr></thead><tbody>{pageUsers.map(user => <tr key={user.user_id}><td>{user.employee_id}</td><td>{user.full_name}</td><td>{user.role === 'admin' ? 'Admin' : 'Viewer'}</td><td><span className={`status-badge ${user.is_active ? 'active' : 'inactive'}`}>{user.is_active ? 'ใช้งาน' : 'ระงับ'}</span></td><td>{lastLogin(user.last_login)}</td><td><button className="text-button" type="button" onClick={() => onEdit(user)} aria-label={`จัดการ ${user.full_name}`}>จัดการ</button></td></tr>)}</tbody></table></div>
      <div className="user-cards">{pageUsers.map(user => <article className="user-card" key={user.user_id}><h3>{user.full_name}</h3><dl><div><dt>รหัสพนักงาน</dt><dd>{user.employee_id}</dd></div><div><dt>Role</dt><dd>{user.role === 'admin' ? 'Admin' : 'Viewer'}</dd></div><div><dt>สถานะ</dt><dd><span className={`status-badge ${user.is_active ? 'active' : 'inactive'}`}>{user.is_active ? 'ใช้งาน' : 'ระงับ'}</span></dd></div><div><dt>Login ล่าสุด</dt><dd>{lastLogin(user.last_login)}</dd></div></dl><button className="button secondary" type="button" onClick={() => onEdit(user)} aria-label={`จัดการ ${user.full_name}`}>จัดการ</button></article>)}</div>
      {totalPages > 1 && <nav className="user-list-pagination" aria-label="หน้ารายชื่อผู้ใช้">
        <span className="user-page-summary" aria-live="polite">แสดง {first}–{last} จาก {filteredUsers.length} บัญชีที่ตรงเงื่อนไข</span>
        <div className="user-page-actions">
          <button className="button secondary" type="button" disabled={page === 1} onClick={() => setRequestedPage(page - 1)}><ChevronLeft size={16} aria-hidden="true" />ก่อนหน้า</button>
          <label htmlFor="user-page-select">หน้า</label>
          <select id="user-page-select" aria-label="เลือกหน้ารายชื่อผู้ใช้" value={page} onChange={event => setRequestedPage(Number(event.target.value))}>
            {Array.from({ length: totalPages }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
          </select>
          <span className="user-page-total">จาก {totalPages}</span>
          <button className="button secondary" type="button" disabled={page === totalPages} onClick={() => setRequestedPage(page + 1)}>ถัดไป<ChevronRight size={16} aria-hidden="true" /></button>
        </div>
      </nav>}
    </>}
  </section>;
}
