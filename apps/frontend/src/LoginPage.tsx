import { useState, type FormEvent } from 'react';

type Props = { busy: boolean; error: string | null; onLogin: (employeeId: string, password: string) => void };
export function LoginPage({ busy, error, onLogin }: Props) {
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (/^[0-9]+$/.test(employeeId.trim()) && password) onLogin(employeeId.trim(), password);
  }
  return <main className="login-layout">
    <section className="brand-panel" aria-label="CNC Inspection Trend Dashboard">
      <div className="brand"><span className="brand-mark">CNC</span><span>CNC Inspection Trend Dashboard</span></div>
      <div className="brand-message"><p>INSPECTION ANALYTICS PLATFORM</p><h1>ตรวจสอบแนวโน้ม หาความผิดพลาดในไลน์ CNC</h1></div>
    </section>
    <section className="login-area"><div className="login-card">
      <p className="eyebrow">ยินดีต้อนรับ</p><h2>เข้าสู่ระบบ</h2><p className="muted intro">เข้าสู่ CNC Inspection Trend Dashboard</p>
      <form onSubmit={submit}>
        <label htmlFor="employee-id">รหัสพนักงาน</label>
        <input id="employee-id" name="employee_id" type="text" inputMode="numeric" pattern="[0-9]+" autoComplete="username" value={employeeId} onChange={e => setEmployeeId(e.target.value)} required />
        <label htmlFor="password">รหัสผ่าน</label>
        <input id="password" name="password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary login-button" type="submit" disabled={busy}>{busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ →'}</button>
      </form>
    </div></section>
  </main>;
}
