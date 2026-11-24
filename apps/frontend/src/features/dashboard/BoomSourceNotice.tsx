import type { BoomSourceStatus } from './dashboard-types';

export function BoomSourceNotice({source}:{source?:BoomSourceStatus}) {
  return source?.state==='stale' ? <p className="dashboard-date-notice" role="status">
    BOOM แสดงข้อมูลโรงงานชุดที่ตรวจสอบล่าสุด ณ{' '}
    <time dateTime={source.sourceAt}>{new Date(source.sourceAt).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'})}</time>
    {' '}· ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน
  </p> : null;
}
