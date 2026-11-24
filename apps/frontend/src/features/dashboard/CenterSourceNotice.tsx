import type { CenterSourceStatus } from './dashboard-types';

export function CenterSourceNotice({source}:{source?:CenterSourceStatus}) {
  return source?.stale ? <p className="dashboard-date-notice" role="status">
    CENTER แสดงข้อมูลโรงงานชุดที่ตรวจสอบล่าสุด ณ{' '}
    <time dateTime={source.captured_at}>{new Date(source.captured_at).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'})}</time>
    {' '}· ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน
  </p> : null;
}
