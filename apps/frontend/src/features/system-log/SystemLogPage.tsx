import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import { actorText, categories, outcomes, pageSize, type Category, type Event, type EventDetail,
  type EventPage, type Filters, type Outcome } from '../../../../backend/src/modules/system-log/contract';
import { ApiError } from '../../lib/account-service';
import { pageLabels } from '../../lib/page-labels';
import { SystemErrorDatePicker } from '../system-errors/SystemErrorDatePicker';
import { SystemErrorSelect } from '../system-errors/SystemErrorSelect';
import { SystemErrorDebugReport } from '../system-errors/SystemErrorDebugModal';
import { errorSeverityLabel, errorSourceLabel } from '../system-errors/system-error-diagnostics';
import { ReportError } from '../system-errors/system-error-service';
import { systemLogService } from './system-log-service';
import '../system-errors/system-errors.css';
import './system-log.css';

const categoryNames: Record<Category, string> = {
  auth: 'เข้าสู่ระบบ', users: 'จัดการผู้ใช้', imports: 'นำเข้าผู้ใช้', sync: 'ซิงค์ข้อมูล', system: 'ระบบ', errors: 'ข้อผิดพลาด',
};
const outcomeNames: Record<Outcome, string> = {
  success: 'สำเร็จ', failure: 'ไม่สำเร็จ', partial: 'สำเร็จบางส่วน', progress: 'กำลังดำเนินการ',
  stopped: 'ยกเลิกหรือหยุด', unknown: 'ไม่ทราบผล', context: 'เหตุการณ์บริบท',
};
const sources = { activity: 'activity_logs', archive: 'activity_logs · บันทึกถาวร', import: 'user_import_batches',
  run: 'ประวัติ Sync Worker', setting: 'บันทึกการตั้งค่าซิงค์', error: 'system_error_logs' };
const all = { value: '', label: 'ทั้งหมด' };
const outcomeOptions = [all, ...outcomes.map(value => ({ value, label: outcomeNames[value] }))];
const severityOptions = [all, { value: 'warning', label: 'เฝ้าระวัง (Warning)' },
  { value: 'error', label: 'ข้อผิดพลาด (Error)' }, { value: 'critical', label: 'ร้ายแรง (Critical)' }];
const sourceOptions = [all, { value: 'frontend', label: 'หน้าเว็บ (Frontend)' }, { value: 'backend', label: 'เซิร์ฟเวอร์ (Backend)' },
  { value: 'database', label: 'ฐานข้อมูล (Database)' }, { value: 'worker', label: 'ตัวประมวลผล (Worker)' }];
const zone = { timeZone: 'Asia/Bangkok' };
const date = new Intl.DateTimeFormat('en-GB', { ...zone, day: '2-digit', month: '2-digit', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const number = new Intl.NumberFormat('th-TH');
const fullTime = (value: string) => date.format(new Date(value)) + ' ' + time.format(new Date(value));

function Result({ outcome }: { outcome: Outcome }) {
  return <span className={'system-log-result ' + outcome}>{outcomeNames[outcome]}</span>;
}

function LogDetail({ event, snapshot, onClose, onExpired }: {
  event: Event; snapshot: string; onClose: () => void; onExpired: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node?.showModal();
    close.current?.focus();
    return () => {
      if (node?.open) node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void systemLogService.detail(event.id, snapshot, controller.signal).then(data => {
      if (!controller.signal.aborted) setDetail(data);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setFailure(error instanceof ReportError && error.status === 409 ? 'ชุดข้อมูลหมดอายุ กรุณารีเฟรชประวัติเหตุการณ์'
        : 'ไม่สามารถอ่านรายละเอียดเหตุการณ์ได้');
    });
    return () => controller.abort();
  }, [event.id, snapshot, onExpired]);

  return <dialog className="system-log-dialog" ref={dialog} aria-labelledby="system-log-detail-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id="system-log-detail-title">รายละเอียดเหตุการณ์</h2>
      <button ref={close} className="button secondary" type="button" aria-label="ปิดรายละเอียด" onClick={onClose}><X size={16} aria-hidden="true" /></button>
    </header>
    <h3>{event.labelTh}</h3><Result outcome={event.outcome} />
    <dl className="system-log-details">
      <dt>ผู้ดำเนินการ</dt><dd>{actorText(event.actor)}</dd>
      <dt>วันที่และเวลา</dt><dd>{fullTime(event.occurredAt)} · Asia/Bangkok</dd>
      <dt>ประเภท</dt><dd>{categoryNames[event.category]}</dd>
      <dt>แหล่งข้อมูล</dt><dd>{sources[event.source]}</dd>
      {detail?.reference && <><dt>รหัสอ้างอิง</dt><dd>{detail.reference}</dd></>}
      {detail?.incident && <>
        <dt>ระดับความรุนแรง</dt><dd>{errorSeverityLabel(detail.incident.severity)}</dd>
        <dt>แหล่งที่มา</dt><dd>{errorSourceLabel(detail.incident.source)}</dd>
        {detail.incident.error_code && <><dt>รหัสเหตุการณ์</dt><dd>{detail.incident.error_code}</dd></>}
      </>}
      {detail?.fields.map(({ label, value }) => <div key={label}>
        <dt>{label}</dt><dd>{/^\d{4}-\d\d-\d\dT.*Z$/.test(value) ? fullTime(value) : value}</dd>
      </div>)}
    </dl>
    {failure ? <p className="error" role="alert">{failure}</p> : !detail && <p role="status">กำลังโหลดรายละเอียด…</p>}
    {!!detail?.stations?.length && <>
      <h3>ผลการดำเนินงาน</h3>
      <div className="system-log-scroll" role="region" aria-label="จำนวนเอกสารตามสถานี" tabIndex={0}>
        <table className="system-log-stations">
          <thead><tr><th scope="col">ขั้นตอน</th><th scope="col">สถานี</th><th scope="col">เอกสารที่อ่าน</th>
            <th scope="col">ข้อมูลปลายทาง</th><th scope="col">เพิ่มใหม่</th><th scope="col">แก้ไข</th>
            <th scope="col">ข้อมูลเดิม</th><th scope="col">ระงับ</th></tr></thead>
          <tbody>{detail.stations.map(row => <tr key={row.stage + row.station}>
            <td>{row.stage}</td><td>{row.station}</td><td>{number.format(row.scanned)}</td>
            <td>{row.persisted === null ? '—' : number.format(row.persisted)}</td>
            <td>{number.format(row.inserted)}</td><td>{number.format(row.updated)}</td><td>{number.format(row.skipped)}</td><td>{number.format(row.held)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="muted">หน่วยเป็นจำนวนเอกสาร รถหนึ่งคันอาจมีหลายเอกสาร</p>
    </>}
    {detail?.incident && <details className="system-log-debug">
      <summary>ข้อมูลเพิ่มเติมสำหรับ Debug</summary>
      <SystemErrorDebugReport record={detail.incident} />
    </details>}
  </dialog>;
}

type Request = { index: number; cursor: string | null; filters: Filters };
export function SystemLogPage({ onExpired }: { onExpired: () => void }) {
  const [request, setRequest] = useState<Request>({ index: 0, cursor: null, filters: {} });
  const [pages, setPages] = useState<EventPage[]>([]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState('');
  const [selected, setSelected] = useState<Event | null>(null);
  const table = useRef<HTMLDivElement>(null);
  const [tableHeight, setTableHeight] = useState(0);
  const { filters } = request;
  const page = pages[index];
  const invalid = filters.from && filters.to && filters.from > filters.to ? 'วันที่เริ่มต้องไม่อยู่หลังวันที่สิ้นสุด'
    : filters.errorCode && !/^[A-Z0-9_]{1,70}$/.test(filters.errorCode) ? 'รหัสเหตุการณ์ใช้ตัวอักษร A–Z ตัวเลข และ _' : '';

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const clean = { ...request.filters, actor: request.filters.actor?.trim() };
      void systemLogService.list(clean, request.cursor, controller.signal).then(data => {
        if (controller.signal.aborted) return;
        setPages(previous => [...previous.slice(0, request.index), data]);
        setIndex(request.index);
      }).catch(error => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) onExpired();
        else setFailure(error instanceof ReportError && error.status === 409 ? 'ชุดข้อมูลหมดอายุ กรุณารีเฟรชประวัติเหตุการณ์'
          : 'ไม่สามารถอ่านประวัติเหตุการณ์ได้ กรุณาลองอีกครั้ง');
      }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, !request.cursor && (request.filters.actor || request.filters.errorCode) ? 300 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [request, invalid, onExpired]);

  function restart(next: Filters) {
    setPages([]); setIndex(0); setSelected(null); setFailure(''); setBusy(true); setTableHeight(0);
    setRequest({ filters: next, index: 0, cursor: null });
  }
  function change<K extends keyof Filters>(field: K, value: Filters[K]) {
    restart({ ...filters, [field]: value || undefined });
  }
  function nextPage() {
    if (busy || !page?.nextCursor) return;
    setTableHeight(table.current?.offsetHeight ?? 0);
    if (pages[index + 1]) { setIndex(index + 1); return; }
    setBusy(true); setFailure('');
    setRequest({ filters, index: index + 1, cursor: page.nextCursor });
  }
  const unavailable = page?.coverage.some(item => item.state === 'unavailable');
  return <main className="content system-log-page">
    <div className="system-log-intro">
      <div><h1>{pageLabels['system-errors']}</h1><p className="muted">บันทึกเหตุการณ์และกิจกรรมภายในระบบ</p></div>
      <button className="button secondary" type="button" onClick={() => restart(filters)} disabled={busy && !invalid}>
        <RefreshCw size={15} aria-hidden="true" /> รีเฟรช
      </button>
    </div>
    <section className="system-log-panel" aria-label="บันทึกเหตุการณ์">
      <div className="system-log-tabs" role="group" aria-label="ประเภทเหตุการณ์">
        {[undefined, ...categories].map(category => <button className="button secondary" key={category ?? 'all'} type="button"
          aria-pressed={filters.category === category} onClick={() => {
            if (filters.category !== category) restart({ ...filters, category, severity: undefined, errorSource: undefined, errorCode: undefined });
          }}>{category ? categoryNames[category] : 'ทั้งหมด'}</button>)}
      </div>
      <div className="system-log-filters">
        <SystemErrorDatePicker label="วันที่เริ่ม" value={filters.from ?? ''} onChange={value => change('from', value)} />
        <SystemErrorDatePicker label="วันที่สิ้นสุด" value={filters.to ?? ''} onChange={value => change('to', value)} />
        <label className="system-filter-field"><span className="system-filter-label">ผู้ดำเนินการ</span>
          <input type="search" value={filters.actor ?? ''} maxLength={80} placeholder="ค้นหาผู้ดำเนินการ" onChange={event => change('actor', event.target.value)} />
        </label>
        <SystemErrorSelect label="ผลลัพธ์" value={filters.outcome ?? ''} options={outcomeOptions} onChange={value => change('outcome', value as Outcome)} />
        <button className="button secondary" type="button" onClick={() => restart({})}>ล้างตัวกรอง</button>
      </div>
      {filters.category === 'errors' && <div className="system-log-filters system-log-error-filters">
        <SystemErrorSelect label="ระดับความรุนแรง" value={filters.severity ?? ''} options={severityOptions} onChange={value => change('severity', value as Filters['severity'])} />
        <SystemErrorSelect label="แหล่งที่มา" value={filters.errorSource ?? ''} options={sourceOptions} onChange={value => change('errorSource', value as Filters['errorSource'])} />
        <label className="system-filter-field"><span className="system-filter-label">รหัสเหตุการณ์</span>
          <input value={filters.errorCode ?? ''} maxLength={70} onChange={event => change('errorCode', event.target.value.toUpperCase())} />
        </label>
      </div>}
      {invalid && <p className="error" role="alert">{invalid}</p>}
      {failure && <p className="error" role="alert">{failure}</p>}
      <div className="system-log-table-heading"><h2>ประวัติเหตุการณ์</h2><span className="muted">เวลา Asia/Bangkok</span></div>
      <div ref={table} style={tableHeight ? { minHeight: tableHeight } : undefined}
        className="system-log-scroll system-log-timeline" role="region" aria-label="ตารางประวัติเหตุการณ์" tabIndex={0} aria-busy={busy && !invalid ? true : undefined}>
        <table>
          <thead><tr><th scope="col">เวลา</th><th scope="col">ผู้ดำเนินการ</th><th scope="col">เหตุการณ์</th><th scope="col">ผลลัพธ์</th></tr></thead>
          <tbody>
            {page?.items.map(event => <tr key={event.id}>
              <td><time dateTime={event.occurredAt}><span>{date.format(new Date(event.occurredAt))}</span><strong>{time.format(new Date(event.occurredAt))}</strong></time></td>
              <td>{actorText(event.actor)}</td>
              <td><button className="system-log-event" type="button" onClick={() => setSelected(event)}>{event.labelTh}</button></td>
              <td><Result outcome={event.outcome} /></td>
            </tr>)}
            {!page?.items.length && <tr><td colSpan={4} className="system-log-empty">
              {invalid ? 'กรุณาตรวจสอบตัวกรอง' : busy ? 'กำลังโหลดประวัติเหตุการณ์…' : failure ? 'ไม่สามารถแสดงประวัติเหตุการณ์'
                : unavailable ? 'ไม่พบรายการจากแหล่งที่อ่านได้' : 'ไม่พบเหตุการณ์ตามเงื่อนไข'}
            </td></tr>}
          </tbody>
        </table>
      </div>
      <div className="system-log-pager">
        <span className="muted" role="status">{busy && !invalid ? 'กำลังโหลด…' : page?.items.length
          ? `แสดง ${index * pageSize + 1}–${index * pageSize + page.items.length} รายการ` : ''}</span>
        <button className="button secondary" type="button" disabled={busy || index === 0}
          onClick={() => { setTableHeight(table.current?.offsetHeight ?? 0); setFailure(''); setIndex(index - 1); }}><ChevronLeft size={15} aria-hidden="true" /> ก่อนหน้า</button>
        <span>หน้า {index + 1}</span>
        <button className="button secondary" type="button" disabled={busy || !page?.nextCursor}
          onClick={nextPage}>ถัดไป <ChevronRight size={15} aria-hidden="true" /></button>
      </div>
      {!!page?.coverage.length && <ul className="system-log-coverage" aria-label="ขอบเขตของบันทึก">
        {page.coverage.map(item => <li key={item.category + item.reason}><strong>{categoryNames[item.category]} · {item.state === 'unavailable' ? 'อ่านไม่ได้' : 'ข้อมูลบางส่วน'}</strong> {item.reason}</li>)}
      </ul>}
    </section>
    {selected && page && <LogDetail key={selected.id} event={selected} snapshot={page.snapshot} onClose={() => setSelected(null)} onExpired={onExpired} />}
  </main>;
}
