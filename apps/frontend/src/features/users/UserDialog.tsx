import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { Role, User, UserInput } from '../../lib/account-service';
import { ShieldCheck, X } from 'lucide-react';
import { AdminSelect } from '../../components/AdminSelect';
import { validateNewEmployeeId } from './employee-id-validation';
import './user-management-modern.css';
type Props = { user: User | null; busy: boolean; error: string | null; onClose: () => void; onSave: (data: UserInput) => void };
export function UserDialog({ user, busy, error, onClose, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [employeeId, setEmployeeId] = useState(user?.employee_id ?? '');
  const [employeeIdError, setEmployeeIdError] = useState<string | null>(null);
  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'viewer');
  const [active, setActive] = useState(user?.is_active ?? true);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  function changeEmployeeId(next: string) {
    // A 6-digit paste is rejected entirely, never silently truncated to a different ID.
    if (!user && next && validateNewEmployeeId(next)) {
      setEmployeeIdError(validateNewEmployeeId(next));
      return;
    }
    setEmployeeId(next);
    setEmployeeIdError(null);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!user) {
      const issue = employeeIdError || validateNewEmployeeId(employeeId);
      if (issue) { setEmployeeIdError(issue); return; }
    }
    if (/^[0-9]+$/.test(employeeId.trim()) && fullName.trim()) {
      onSave({ employee_id: employeeId.trim(), full_name: fullName.trim(), role, is_active: active });
    }
  }
  return <dialog ref={dialog} className="user-dialog account-dialog" aria-labelledby="dialog-title"
    closedby={busy ? 'none' : 'closerequest'}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.target instanceof HTMLElement && event.target.closest('.admin-select-root.is-open')) {
        event.preventDefault(); // AdminSelect handles Escape while its listbox is open.
      }
    }}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="account-dialog-header"><div><h2 id="dialog-title">{user ? 'แก้ไขข้อมูลผู้ใช้' : 'เพิ่มผู้ใช้'}</h2><p>กำหนดข้อมูลและสิทธิ์สำหรับบัญชีผู้ใช้งาน</p></div><button type="button" className="account-dialog-close" aria-label="ปิดหน้าต่าง" disabled={busy} onClick={onClose}><X size={20} aria-hidden="true"/></button></div>
    <form onSubmit={submit} aria-busy={busy}>
      <label htmlFor="user-employee">รหัสพนักงาน</label>
      <input id="user-employee" type="text" inputMode="numeric" autoComplete="off"
       pattern={user ? '[0-9]+' : '[0-9]{1,5}'}
       maxLength={user ? 100 : undefined}
       aria-invalid={!user && Boolean(employeeIdError)}
       aria-describedby={!user && employeeIdError ? 'user-employee-error' : undefined}
       required value={employeeId} onChange={e => changeEmployeeId(e.target.value)}
       onBlur={() => { if (!user && !employeeIdError) setEmployeeIdError(validateNewEmployeeId(employeeId)); }} />
      {!user && employeeIdError && <p id="user-employee-error" className="account-employee-error" role="alert">{employeeIdError}</p>}
      <label htmlFor="user-name">ชื่อ-นามสกุล</label><input id="user-name" type="text" maxLength={150} required value={fullName} onChange={e => setFullName(e.target.value)} />
      <AdminSelect id="user-role" label="สิทธิ์การใช้งาน (Role)" value={role}
       options={[{value:'viewer',label:'Viewer'},{value:'admin',label:'Admin'}]}
       disabled={busy} onChange={value=>setRole(value as Role)}/>
      <p className="account-role-help"><ShieldCheck size={15} aria-hidden="true"/>{role === 'admin' ? 'Admin: จัดการผู้ใช้และดูข้อมูล' : 'Viewer: เข้าดูข้อมูลตามสิทธิ์'}</p>
      {user && <label className="check-label account-active"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /><span><strong>เปิดใช้งานบัญชี</strong><small>อนุญาตให้ผู้ใช้นี้เข้าสู่ระบบ</small></span></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button><button className="button primary" type="submit" disabled={busy}>{busy ? 'กำลังบันทึก…' : user ? 'บันทึก' : 'สร้างผู้ใช้'}</button></div>
    </form>
  </dialog>;
}
