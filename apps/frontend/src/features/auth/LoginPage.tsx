import { useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowRight, Eye, EyeOff, ShieldCheck, AlertTriangle } from 'lucide-react';
import { containsThaiScript } from './password-language';
import './login.css';

type Props = { busy: boolean; error: string | null; errorEmployeeId?: string | null; retryUntil?: number | null; retryEmployeeId?: string | null; onLogin: (employeeId: string, password: string) => void };
export function LoginPage({ busy, error, errorEmployeeId = null, retryUntil = null, retryEmployeeId = null, onLogin }: Props) {
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!retryUntil || retryUntil <= Date.now()) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryUntil]);
  const cooldownMatches = !retryEmployeeId || retryEmployeeId === employeeId.trim();
  const waitingSeconds = retryUntil && cooldownMatches ? Math.max(0, Math.ceil((retryUntil - clock) / 1000)) : 0;
  const thaiKeyboardHint = containsThaiScript(password);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && waitingSeconds === 0 && /^(?:admin|[0-9]+)$/.test(employeeId.trim()) && password) onLogin(employeeId.trim(), password);
  }
  return <main className="login-layout">
    <section className="brand-panel" aria-label="CNC Inspection Trend Dashboard">
      <div className="brand"><span className="brand-mark">CNC</span><span>CNC Inspection Trend Dashboard</span></div>
      <div className="brand-message"><p className="brand-kicker"><Activity size={16} aria-hidden="true" /> INSPECTION ANALYTICS</p><h1>ตรวจสอบแนวโน้ม หาความผิดพลาดในไลน์ CNC</h1><p className="brand-description">ติดตามผลการตรวจสอบและเปรียบเทียบแนวโน้มในพื้นที่เดียว เพื่อให้เข้าถึงข้อมูลที่ต้องการได้ง่ายขึ้น</p></div><div className="brand-footer"><ShieldCheck size={18} aria-hidden="true" /> พื้นที่สำหรับผู้ใช้งานที่ได้รับสิทธิ์</div>
    </section>
    <section className="login-area"><div className="login-card">
      <p className="eyebrow">WELCOME BACK</p><h2>เข้าสู่ระบบ</h2><p className="muted intro">กรอกรหัสพนักงานและรหัสผ่านเพื่อเข้าใช้งาน</p>
      <form onSubmit={submit}>
        <label htmlFor="employee-id">รหัสพนักงาน</label>
        <input id="employee-id" name="employee_id" type="text" inputMode="text" pattern="(?:admin|[0-9]+)" autoComplete="username" value={employeeId} onChange={e => setEmployeeId(e.target.value)} required />
        <label htmlFor="password">รหัสผ่าน</label>
        <div className="password-field"><input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} aria-describedby={thaiKeyboardHint ? 'password-language-warning' : undefined} required /><button className="password-toggle" type="button" aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}</button></div>
        {thaiKeyboardHint && <p id="password-language-warning" className="login-language-warning" role="status"><AlertTriangle size={17} aria-hidden="true" />พบอักษรภาษาไทยในรหัสผ่าน โปรดตรวจสอบภาษาแป้นพิมพ์ (TH/EN) ก่อนเข้าสู่ระบบ</p>}
        {error && (!errorEmployeeId || errorEmployeeId === employeeId.trim()) && <p className="error" role="alert">{error}</p>}
        {waitingSeconds > 0 && <p className="login-rate-limit" role="status">ลองเข้าสู่ระบบได้อีกครั้งใน {Math.floor(waitingSeconds / 60)} นาที {waitingSeconds % 60} วินาที</p>}
        <button className="button primary login-button" type="submit" disabled={busy || waitingSeconds > 0}>{busy ? 'กำลังเข้าสู่ระบบ…' : <>เข้าสู่ระบบ <ArrowRight size={18} aria-hidden="true" /></>}</button>
      </form>
    </div></section>
  </main>;
}
