import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Role, User, UserInput } from '../../lib/account-service';
type Props = { user: User | null; busy: boolean; error: string | null; onClose: () => void; onSave: (data: UserInput) => void };
export function UserDialog({ user, busy, error, onClose, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [employeeId, setEmployeeId] = useState(user?.employee_id ?? '');
  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'viewer');
  const [active, setActive] = useState(user?.is_active ?? true);
  useEffect(() => { dialog.current?.showModal(); }, []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (/^[0-9]+$/.test(employeeId.trim()) && fullName.trim()) onSave({ employee_id: employeeId.trim(), full_name: fullName.trim(), role, is_active: active });
  }
  return <dialog ref={dialog} className="user-dialog" aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <h2 id="dialog-title">{user ? 'จัดการผู้ใช้' : 'เพิ่มผู้ใช้'}</h2><p className="muted">รหัสพนักงานและชื่อ-นามสกุล • กำหนดสิทธิ์การใช้งาน</p>
    <form onSubmit={submit}>
      <label htmlFor="user-employee">รหัสพนักงาน</label><input id="user-employee" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={100} required value={employeeId} onChange={e => setEmployeeId(e.target.value)} />
      <label htmlFor="user-name">ชื่อ-นามสกุล</label><input id="user-name" type="text" maxLength={150} required value={fullName} onChange={e => setFullName(e.target.value)} />
      <label htmlFor="user-role">สิทธิ์การใช้งาน (Role)</label><select id="user-role" value={role} onChange={e => setRole(e.target.value as Role)}><option value="viewer">Viewer</option><option value="admin">Admin</option></select>
      {user && <label className="check-label"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /> บัญชีใช้งาน</label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button><button className="button primary" type="submit" disabled={busy}>{busy ? 'กำลังบันทึก…' : user ? 'บันทึก' : 'สร้างผู้ใช้'}</button></div>
    </form>
  </dialog>;
}
