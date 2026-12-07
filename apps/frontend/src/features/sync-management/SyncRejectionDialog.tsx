import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import type { RejectedDocument, RejectionFilters, RejectionPage, syncManagementService } from './sync-management-service';

type Finding = RejectedDocument['findings'][number];
const documentReasons: Record<Extract<Finding, { scope: 'document' }>['code'], string> = {
  MODEL_MISSING: 'ไม่มีข้อมูลรุ่น (Model)', SERIAL_MISSING: 'ไม่มีหมายเลขประจำชิ้นงาน (Serial)',
  DATE_MISSING: 'ไม่มีวันที่ตรวจสอบ', DATE_INVALID: 'วันที่ตรวจสอบไม่ถูกต้อง',
  SOURCE_STATUS_UNCERTAIN: 'ยืนยันสถานะเอกสารต้นทางไม่ได้จากคอลัมน์ที่ระบุ',
  SOURCE_IDENTITY_OR_TIME_UNRESOLVED: 'ยืนยันเอกสารฉบับที่มีผลไม่ได้จากข้อมูลอ้างอิงหรือเวลาของต้นทาง',
  SUPERSEDED_SOURCE_VERSION: 'มีเอกสารฉบับใหม่กว่าที่มีผลแทนฉบับนี้',
};
const fields = { RESULT: 'ผลตรวจแบบตัวเลือก (RESULT)', ACTUAL: 'ค่าที่วัด (ACTUAL)', STD: 'ค่ามาตรฐาน (STD)',
  MIN: 'ค่าต่ำสุด (MIN)', MAX: 'ค่าสูงสุด (MAX)' };
const invalidFields: Record<keyof typeof fields, string> = {
  RESULT: 'ผลตรวจแบบตัวเลือกไม่อยู่ในรูปแบบตัวเลขที่รองรับ',
  ACTUAL: 'ค่าที่วัดไม่อยู่ในรูปแบบตัวเลขทศนิยมที่รองรับ',
  STD: 'ข้อความมาตรฐานไม่มีตัวเลข',
  MIN: 'ค่าต่ำสุดไม่อยู่ในรูปแบบตัวเลขทศนิยมที่รองรับ',
  MAX: 'ค่าสูงสุดไม่อยู่ในรูปแบบตัวเลขทศนิยมที่รองรับ',
};

function FindingRow({ finding }: { finding: Finding }) {
  if (finding.scope === 'document') return <li>{documentReasons[finding.code]}
    {finding.columns.map(column => <code key={column}>{column}</code>)}
  </li>;
  const reason = finding.code === 'REVERSED_BOUNDS' ? 'ค่าต่ำสุดมากกว่าค่าสูงสุด'
    : finding.code === 'MISSING' ? 'ไม่มีข้อมูลในช่องนี้' : invalidFields[finding.fields[0].field];
  return <li><strong>{finding.label}</strong> <code>{finding.point}</code>
    <span className="sync-finding-fields">{finding.fields.map(({ field, column }) =>
      <span key={field}>{fields[field]} <code>{column}</code></span>)} · {reason}</span>
  </li>;
}

export function SyncRejectionDialog({ id, startedAt, initialStation, close, load, onExpired }: {
  id: string; startedAt: string; initialStation?: RejectedDocument['station']; close(): void;
  load: typeof syncManagementService.rejections; onExpired(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [station, setStation] = useState<RejectedDocument['station'] | ''>(initialStation ?? '');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState<RejectionFilters>(() => ({ page: 1, station: initialStation }));
  const [data, setData] = useState<RejectionPage | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const pending = data === null && !error;

  useEffect(() => {
    const modal = dialog.current!;
    const trigger = document.activeElement;
    modal.showModal();
    return () => {
      modal.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  useEffect(() => {
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
    void load(id, query, signal).then(page => {
      if (!request.signal.aborted) setData(page);
    }).catch((failure: unknown) => {
      if (request.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) onExpired();
      setError(failure instanceof ApiError && failure.status === 404 ? 'รอบนี้ไม่มีอยู่ในประวัติการซิงก์แล้ว' : 'โหลดรายละเอียดไม่สำเร็จ');
    });
    return () => request.abort();
  }, [id, load, onExpired, query]);

  function searchPage(next: RejectionFilters) {
    setData(null);
    setError('');
    setCopied('');
    setQuery({ ...next });
  }

  async function copy(id: number) {
    const text = String(id);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`คัดลอก ${text} แล้ว`);
      return;
    } catch { /* The HTTP Website also supports copying with a user gesture. */ }
    if (!dialog.current) return;
    const focused = document.activeElement;
    const input = document.createElement('textarea');
    input.value = text;
    input.readOnly = true;
    input.className = 'sync-copy-buffer';
    dialog.current.append(input);
    input.select();
    let success = false;
    try { success = document.execCommand('copy'); }
    catch { /* Leave manual selection available if the browser blocks both copy paths. */ }
    finally {
      input.remove();
      if (focused instanceof HTMLElement) focused.focus();
      setCopied(success ? `คัดลอก ${text} แล้ว` : 'คัดลอกอัตโนมัติไม่ได้ โปรดเลือกและคัดลอกรหัสจากรายการ');
    }
  }

  return <dialog ref={dialog} className="sync-rejection-dialog" aria-labelledby="sync-rejection-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="sync-heading"><div><h2 id="sync-rejection-title">เอกสารที่ไม่ผ่านเงื่อนไข Sync 2</h2>
      <p className="muted">รอบที่เริ่ม {startedAt} (เวลาไทย)</p></div>
      <button type="button" className="button secondary" onClick={close} autoFocus>ปิดรายละเอียด</button>
    </header>
    <form className="sync-rejection-filters" onSubmit={event => {
      event.preventDefault();
      searchPage({ page: 1, station: station || undefined, search: search.trim() || undefined });
    }}>
      <div><label htmlFor="sync-rejection-id">ค้นหา rep_top_id</label><input id="sync-rejection-id" type="text" inputMode="numeric"
        pattern="-?[0-9]{1,10}" maxLength={11} value={search} onChange={event => setSearch(event.target.value)} /></div>
      <div><label htmlFor="sync-rejection-station">สถานี</label><select id="sync-rejection-station" value={station}
        onChange={event => setStation(event.target.value as typeof station)}>
        <option value="">ทุกสถานี</option><option>CENTER</option><option>ARM</option><option>BOOM</option>
      </select></div>
      <button type="submit" className="button secondary">ค้นหา</button>
    </form>
    {pending && <p role="status">กำลังโหลดรายละเอียด…</p>}
    {error && <div className="sync-controls"><p role="alert" className="error">{error}</p>
      <button type="button" className="button secondary" onClick={() => searchPage(query)}>ลองอีกครั้ง</button></div>}
    {data?.availability === 'NOT_RECORDED' && <p role="status">รอบนี้ยังไม่ได้บันทึกรายละเอียดรายเอกสาร</p>}
    {data?.availability === 'UNAVAILABLE' && <p role="status">ยังยืนยันรายละเอียดรายเอกสารของรอบนี้ไม่ได้</p>}
    {data?.availability === 'AVAILABLE' && <>
      <p role="status">พบ {data.total} เอกสาร</p>
      {data.total === 0 && <p>ไม่มีเอกสารที่ไม่ผ่านเงื่อนไขตรงกับตัวกรอง</p>}
      <ul className="sync-rejection-items">{data.items.map(item => <li key={`${item.station}:${item.rep_top_id}`}>
        <div className="sync-heading"><h3>{item.station} · rep_top_id <code>{item.rep_top_id}</code></h3>
          <button type="button" className="button secondary" aria-label={`คัดลอก rep_top_id ${item.rep_top_id}`}
            onClick={() => void copy(item.rep_top_id)}>คัดลอก ID</button></div>
        <ul>{item.findings.map((finding, index) => <FindingRow key={index} finding={finding} />)}</ul>
      </li>)}</ul>
      {data.total !== null && data.total > data.pageSize && <nav className="sync-controls" aria-label="หน้ารายละเอียดเอกสาร">
        <button type="button" className="button secondary" disabled={data.page === 1}
          onClick={() => searchPage({ ...query, page: data.page - 1 })}>ก่อนหน้า</button>
        <span>หน้า {data.page} / {Math.ceil(data.total / data.pageSize)}</span>
        <button type="button" className="button secondary" disabled={data.page * data.pageSize >= data.total}
          onClick={() => searchPage({ ...query, page: data.page + 1 })}>ถัดไป</button>
      </nav>}
      <div role="status">{copied}</div>
    </>}
  </dialog>;
}
