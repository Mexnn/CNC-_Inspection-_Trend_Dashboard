import { pageLabels } from '../../lib/page-labels';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, LoaderCircle, Minus, RefreshCw } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import {
  confirmAutomaticOff, confirmsAutomatic, syncManagementService, type RunHistory, type SyncControlStatus, type SyncRun, type SyncStage,
} from './sync-management-service';
import { SyncConnectivityPanel } from './SyncConnectivityPanel';
import { FormSyncSummary } from './FormSyncSummary';
import { formatSyncDuration as duration, formatSyncTime as time } from './sync-management-time';
import { stageColumns, type StageKey } from './sync-station-columns';
import './sync-management.css';

const number = new Intl.NumberFormat('th-TH');
const value = (n: number | null) => n === null ? '—' : number.format(n);
const states: Record<string, string> = {
  OFF: 'ปิดใช้งานการซิงค์อัตโนมัติ', IDLE: 'พร้อมซิงค์ข้อมูล', RUNNING: 'กำลังซิงค์', WAITING: 'รอเริ่ม Sync 2',
  FAILED: 'ไม่สำเร็จ', UNAVAILABLE: 'ไม่สามารถติดต่อบริการซิงค์', COMPLETE: 'สำเร็จ',
  PARTIAL: 'สำเร็จบางส่วน', BUSY: 'มีงานกำลังทำอยู่', UNCONFIRMED: 'ยังยืนยันผลไม่ได้', INTERRUPTED: 'หยุดระหว่างรัน',
  UNKNOWN: 'ยังยืนยันผลไม่ได้', NOT_STARTED: 'ยังไม่เริ่ม', ON: 'เปิดใช้งานการซิงค์อัตโนมัติ', DISABLED: 'เปิดดูประวัติได้อย่างเดียว',
};
const tones: Record<string, string> = {
  COMPLETE: 'success', FAILED: 'failure', INTERRUPTED: 'failure', PARTIAL: 'warning', UNCONFIRMED: 'warning',
  RUNNING: 'progress', WAITING: 'progress', BUSY: 'progress', IDLE: 'success', ON: 'success', OFF: 'neutral',
  DISABLED: 'neutral', NOT_STARTED: 'neutral', UNAVAILABLE: 'warning',
};

function SyncBadge({state, label}: {state: string; label?: string}) {
  return <span className="status-badge sync-badge" data-state={state} data-tone={tones[state]??'unknown'}>{label??states[state]??states.UNKNOWN}</span>;
}

const interruptionCodes = ['SYNC_SHUTDOWN', 'SYNC_WORKER_INTERRUPTED', 'SYNC_RUN_RECOVERY_PENDING'];
const holdLabels: Record<string, string> = {
  SOURCE_KEY_MISSING: 'พบใบในเว็บ แต่ไม่พบเลขใบเดียวกันในข้อมูลต้นทางรอบนี้',
  DESTINATION_IDENTITY_UNCERTAIN: 'ข้อมูลยืนยันตัวใบระหว่างต้นทางกับเว็บไม่ตรงกันหรือไม่ครบ',
  DESTINATION_TIME_CONFLICT: 'เวลาอัปเดตไม่ยืนยันว่าข้อมูลต้นทางใหม่กว่าเว็บ',
  SUPERSEDED_DESTINATION_MISMATCH: 'สำเนาใบเก่าบนเว็บต่างจากต้นทางเกินเงื่อนไขที่ใช้แทนใบ',
  INELIGIBILITY_UNCERTAIN: 'ยังยืนยันเงื่อนไขการถอนหรือใบใหม่ที่จะแทนไม่ได้',
};

function Stage({ kind, title, stage, state, interrupted }: {
  kind: StageKey; title: string; stage: SyncStage | null; state: string; interrupted?: boolean;
}) {
  const descriptionId = useId();
  const rows = stage?.stations ?? [];
  const heldRows = rows.filter(row => row.held > 0);
  const [source, destination] = stageColumns[kind];
  const columns = [
    ['scanned', source], ['persisted', destination], ['insert', 'เพิ่มใหม่'], ['update', 'แก้ไขข้อมูล'], ['skip', 'ข้อมูลเดิม'],
  ] as const;
  return <section className="sync-stage">
    <div className="sync-heading"><h3>{title}</h3><SyncBadge state={state}/></div>
    {interrupted && !stage && <p className="muted">รอบซิงค์หยุดก่อนมีผลของขั้นนี้</p>}
    {stage?.error && <p className="error">{states[state]} · <code>{stage.error}</code></p>}
    {stage && <p className="muted">เริ่ม {time(stage.attempt)} · ใช้เวลา {duration(stage.elapsedMs)}
      {state === 'COMPLETE' && stage.success && <> · ยืนยันผลแล้ว {time(stage.success)}</>}
    </p>}
    {heldRows.length > 0 && <>
      <p className="sync-draining">{state==='PARTIAL'?'บันทึกรายการที่ยืนยันได้แล้ว และพักเฉพาะกลุ่มเอกสารที่ยังตรวจสอบไม่ได้':stage?.error === 'SYNC2_UNRESOLVED_DESTINATION_ROWS'
        ? 'มีใบที่ระบบยังยืนยันไม่ได้ จึงหยุดการบันทึกข้อมูลของขั้นนี้'
        : 'ระบบระงับการเปลี่ยนแปลงรายการที่เกี่ยวข้อง'}</p>
      <ul>{heldRows.map(row => <li key={row.station}>
        <strong>{row.station}</strong> · พัก {value(row.held)} ใบ
        {row.holdReasons && Object.entries(row.holdReasons).map(([code, count]) =>
          <div key={code}>{holdLabels[code] ?? code} ({value(count)} ใบ)</div>)}
      </li>)}</ul>
    </>}
    {rows.length > 0 && <><div className="sync-table" tabIndex={0} role="region" aria-label={'จำนวนเอกสาร ' + title}>
      <table aria-describedby={descriptionId}><thead><tr><th scope="col">สถานี</th>{columns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.station}><th scope="row">{row.station}</th>
          {columns.map(([key]) => <td key={key}>{value(row[key])}</td>)}</tr>)}</tbody>
        <tfoot><tr><th scope="row">รวม</th>{columns.map(([key]) => <td key={key}>{value(rows.some(row => row[key] === null)
          ? null : rows.reduce((total, row) => total + (row[key] ?? 0), 0))}</td>)}</tr></tfoot>
      </table>
    </div>
      {rows.filter(row=>row.deleteIneligible>0).map(row=><p key={row.station} className="muted">
        {row.station} · ถอนสำเนา {value(row.deleteIneligible)} ใบ
        {row.removedReasons && <> · ยืนยันการลบจากโรงงาน {value((row.removedReasons.SOURCE_DELETED??0)+(row.removedReasons.SOURCE_ABSENT??0))} ใบ</>}
      </p>)}
      <p id={descriptionId} className="muted">นับเป็นเอกสารและอาจรวมหลายเวอร์ชันของรถคันเดียว · ข้อมูลต้นทางอาจมากกว่าข้อมูลปลายทางตามเงื่อนไขการนำเข้า</p>
    </>}
  </section>;
}

function stageState(run: SyncRun | null, key: StageKey) {
  if (!run) return 'NOT_STARTED';
  const stage = run[key];
  if (stage) return stage.status === 'COMPLETE' && !stage.success ? 'UNCONFIRMED' : stage.status;
  if (run.error === 'SYNC_WORKER_INTERRUPTED' || run.error === 'SYNC_RUN_RECOVERY_PENDING') return 'INTERRUPTED';
  if (run.outcome !== 'RUNNING') return 'NOT_STARTED';
  if (key.toUpperCase() === run.phase) return 'RUNNING';
  return key === 'sync2' && run.phase === 'OFFSET' ? 'WAITING' : 'NOT_STARTED';
}

export function SyncManagementPage({ onExpired, onOpenFormLog, service = syncManagementService }: {
  onExpired(): void; onOpenFormLog?(pendingOnly: boolean): void; service?: typeof syncManagementService;
}) {
  const [status, setStatus] = useState<SyncControlStatus | null>(null);
  const [history, setHistory] = useState<RunHistory | null>(null);
  const [page, setPage] = useState(1);
  const [historyMinHeight, setHistoryMinHeight] = useState(0);
  const historyBody = useRef<HTMLDivElement>(null);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<SyncRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [pollError, setPollError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [automaticIntent, setAutomaticIntent] = useState<boolean | null>(null);
  const [lastAutomatic, setLastAutomatic] = useState<boolean>();
  const [sending, setSending] = useState<'off' | 'on' | 'manual' | null>(null);
  const pendingAutomatic = useRef<boolean | null>(null);
  const expired = useRef(false);
  const mutating = useRef<AbortController | null>(null);
  const poll = useRef<AbortController | null>(null);
  useEffect(() => () => mutating.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let active: AbortController | null = null;
    const visible = () => document.visibilityState !== 'hidden';
    async function check() {
      if (controller.signal.aborted || active || !visible() || mutating.current || expired.current) return;
      const request = new AbortController();
      active = request;
      poll.current = request;
      try {
        const signal = AbortSignal.any([controller.signal, request.signal, AbortSignal.timeout(10_000)]);
        const [current, recent] = await Promise.all([service.status(signal), service.history(page, signal)]);
        if (signal.aborted || expired.current) return;
        setStatus(current);
        setHistory(recent); setPollError('');
        if (pendingAutomatic.current !== null && confirmsAutomatic(current)) {
          setFeedback(current.automatic === pendingAutomatic.current
            ? current.automatic ? 'ยืนยันเปิดการซิงค์อัตโนมัติแล้ว' : 'ยืนยันปิดการซิงค์อัตโนมัติแล้ว'
            : 'สถานะล่าสุดไม่ตรงกับคำขอ · แสดงสถานะที่ระบบยืนยัน');
          pendingAutomatic.current = null;
          setAutomaticIntent(null);
        }
        const lastPage = Math.max(1, Math.ceil(recent.total / recent.pageSize));
        if (page > lastPage) setPage(lastPage);
      } catch (error) {
        if (controller.signal.aborted || request.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          expired.current = true;
          onExpired();
        }
        setPollError('โหลดสถานะการซิงค์ไม่สำเร็จ กำลังรอตรวจสอบอีกครั้ง');
      } finally {
        if (active === request) active = null;
        if (!controller.signal.aborted && visible() && !mutating.current && !expired.current) {
          if (!request.signal.aborted) setLoading(false);
          clearTimeout(timer);timer = setTimeout(check, request.signal.aborted ? 0 : 5_000);
        }
      }
    }
    function onVisibility() {
      clearTimeout(timer);
      if (visible()) void check(); else active?.abort();
    }
    document.addEventListener('visibilitychange',onVisibility);
    void check();
    return () => { controller.abort();active?.abort();clearTimeout(timer);document.removeEventListener('visibilitychange',onVisibility); };
  }, [service, page, refresh, onExpired]);

  async function change(automatic: boolean | null) {
    if (!ready || !status || expired.current || mutating.current ||
        (automatic === null ? !status.canRun : pendingAutomatic.current !== null)) return;
    const mutation = new AbortController();
    mutating.current = mutation;
    if (automatic !== null) {
      pendingAutomatic.current = automatic;
      setAutomaticIntent(automatic);
      setLastAutomatic(status.automatic);
    }
    setSending(automatic === null ? 'manual' : automatic ? 'on' : 'off');
    poll.current?.abort();
    setFeedback('');
    try {
      if (automatic === false) {
        const confirmed = await confirmAutomaticOff(service, mutation.signal);
        if (mutation.signal.aborted) return;
        setStatus(confirmed);
        pendingAutomatic.current = null;
        setAutomaticIntent(null);
        setFeedback('ยืนยันปิดการซิงค์อัตโนมัติแล้ว');
      } else {
        const data = await service.change(status.revision, automatic, mutation.signal);
        if (mutation.signal.aborted) return;
        const unconfirmed = automatic === true && (!confirmsAutomatic(data.status) || !data.status.automatic);
        if (!unconfirmed) setStatus(data.status);
        if (automatic === true && !unconfirmed) {
          pendingAutomatic.current = null;
          setAutomaticIntent(null);
        }
        setFeedback(unconfirmed ? 'ยังยืนยันการเปิดซิงค์อัตโนมัติไม่ได้ กำลังโหลดสถานะล่าสุด'
          : data.runId ? 'รับคำขอซิงค์ข้อมูลแล้ว' : 'บันทึกการตั้งค่าแล้ว');
      }
      setSelected(null);
    } catch (error) {
      if (mutation.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expired.current = true;
        onExpired();
      }
      setFeedback(automatic === false ? 'ยังยืนยันการปิดซิงค์อัตโนมัติไม่ได้ กำลังโหลดสถานะล่าสุด' : error instanceof ApiError && error.status === 409
        ? 'มีงานกำลังทำอยู่หรือสถานะเปลี่ยนแล้ว กำลังโหลดข้อมูลล่าสุด'
        : 'ยืนยันผลคำขอไม่ได้ โปรดตรวจสอบสถานะและประวัติก่อนลองอีกครั้ง');
    } finally {
      mutating.current = null;
      if (!mutation.signal.aborted) {
        setSending(null);
        setRefresh(previous => previous + 1);
      }
    }
  }
  const run = selected ?? status?.active ?? status?.latest ?? null;
  const interrupted = run?.outcome === 'INTERRUPTED' || interruptionCodes.includes(run?.error ?? '');
  const ready = !loading && !pollError && confirmsAutomatic(status) && !sending && !expired.current;
  const hasPendingRun = Boolean(status?.active || status?.effective === 'RUNNING');
  const manualRunning = !loading && !pollError && !expired.current && confirmsAutomatic(status)
    && !status.canRun && hasPendingRun;
  const manualBusy = !expired.current && (sending === 'manual' || manualRunning);
  const manualLabel = manualBusy ? sending === 'manual' ? 'กำลังส่งคำขอ…' : 'กำลังซิงค์ข้อมูล…' : 'ซิงค์ข้อมูลทันที';
  const workerState = pollError || !status || status.effective==='UNAVAILABLE' ? 'UNAVAILABLE'
    : !status.controlsEnabled ? 'DISABLED' : hasPendingRun ? 'RUNNING'
    : status.canRun ? 'IDLE' : 'UNKNOWN';
  const automatic = automaticIntent !== null ? lastAutomatic
    : status?.effective === 'UNAVAILABLE' ? undefined : status?.automatic;
  const automaticLabel = automatic === undefined ? loading ? 'กำลังโหลด' : 'ยังยืนยันสถานะไม่ได้'
    : automatic ? 'เปิดอยู่' : 'ปิดอยู่';
  const showLastAutomatic = automatic !== undefined && Boolean(pollError || automaticIntent !== null);
  const progress = (!selected && status?.active?.id === run?.id && run) ? duration(Math.max(0, Date.now() - Date.parse(run.startedAt)))
    : run?.endedAt ? duration(Date.parse(run.endedAt) - Date.parse(run.startedAt)) : '—';
  const totalPages = history ? Math.max(1, Math.ceil(history.total / history.pageSize)) : 1;
  const historyPending = !history || history.page !== page;
  const historyBusy = historyPending && !pollError;
  const pageNumbers = Array.from({ length: totalPages }, (_, index) => index + 1)
    .filter(item => item === 1 || item === totalPages || Math.abs(item - page) <= 1);
  function changeHistoryPage(next: number) {
    if (next === page) return;
    // Keep the pager in place while loading and when the last page has fewer rows.
    const height = historyBody.current?.offsetHeight ?? 0;
    setHistoryMinHeight(height);
    setPollError('');
    setPage(next);
  }

  return <main className="content sync-management">
    <h1>{pageLabels['sync-management']}</h1>
    <SyncConnectivityPanel load={service.connectivity} onExpired={onExpired} />
    <section className="sync-panel sync-summary" aria-label="การควบคุมการซิงค์">
      <div className="sync-heading">
        <div><h2>การซิงค์ข้อมูลอัตโนมัติ</h2>
          <div className="sync-summary-states">
            <SyncBadge state={loading ? 'UNKNOWN' : workerState} label={loading ? 'กำลังโหลด' : undefined}/>
            {status && <span className="sync-schedule"><Clock3 size={15} aria-hidden="true"/> ทุก {number.format(status.schedule.intervalMs/60_000)} นาที</span>}
          </div>
        </div>
        <div className="sync-controls">
          <button type="button" className="sync-automatic-switch"
            role={automatic === undefined ? undefined : 'switch'}
            aria-label={automatic === undefined ? 'การซิงค์ข้อมูลอัตโนมัติ · ' + automaticLabel : 'การซิงค์ข้อมูลอัตโนมัติ'}
            aria-checked={automatic} aria-describedby={showLastAutomatic ? 'sync-automatic-previous' : undefined}
            disabled={!ready || automaticIntent !== null} onClick={() => void change(!status?.automatic)}>
            <span>{automaticLabel}</span>
            {automatic !== undefined && <span className="sync-switch-track" aria-hidden="true">
              <span className="sync-switch-thumb">{automatic ? <Check size={14} /> : <Minus size={14} />}</span>
            </span>}
          </button>
          <button type="button" className="button primary sync-manual-run" aria-busy={manualBusy}
            disabled={!ready || !status?.canRun} onClick={() => void change(null)}>
            {manualBusy ? <LoaderCircle size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
            <span>{manualLabel}</span>
          </button>
        </div>
      </div>
      {showLastAutomatic && <p id="sync-automatic-previous" className="muted">แสดงสถานะอัตโนมัติล่าสุดที่ยืนยันได้</p>}
      {automaticIntent !== null && !expired.current && <p role="status">กำลังยืนยันสถานะการซิงค์อัตโนมัติ…</p>}
      {!loading && status && !status.controlsEnabled && <p className="muted">การควบคุมการซิงค์ยังไม่เปิดใช้งาน</p>}
      {status?.automatic === false && hasPendingRun && <p className="sync-draining">ปิดรอบอัตโนมัติใหม่แล้ว · รอบที่รับไว้ยังดำเนินต่อ</p>}
      {status?.diagnostic && <p className="muted">สถานะระบบ <code>{status.diagnostic}</code></p>}
      {pollError && <p className="error" role="alert">{pollError}</p>}
      <p role="status" aria-live="polite">{sending === 'off' ? 'กำลังปิดการซิงค์อัตโนมัติ' : sending ? 'กำลังส่งคำขอ' : feedback}</p>
      <dl className="sync-timestamps">
        <div><dt>เริ่มซิงค์ล่าสุด</dt><dd>{time(status?.lastAttempt)}</dd></div>
        <div><dt>ซิงค์ข้อมูลสำเร็จล่าสุด</dt><dd>{time(status?.directSuccess)}</dd></div>
        <div><dt>ซิงค์อัตโนมัติครั้งถัดไป</dt><dd>{time(status?.nextDue)}</dd></div>
      </dl>
    </section>
    {onOpenFormLog && <FormSyncSummary onExpired={onExpired} onOpenLog={onOpenFormLog} />}
    <section className="sync-panel" aria-labelledby="sync-run-title">
      <div className="sync-heading"><h2 id="sync-run-title">{selected ? 'ผลการซิงค์จากประวัติ' : 'ผลการซิงค์รอบล่าสุด'}</h2>
        <div className="sync-controls">{run && <SyncBadge state={run.outcome}/>}
          {selected && <button type="button" className="button secondary" onClick={() => setSelected(null)}>กลับไปรอบล่าสุด</button>}</div>
      </div>
      {run ? <div className="sync-run"><span>เริ่ม {time(run.startedAt)}{run.endedAt && <> · สิ้นสุด {time(run.endedAt)}</>}
        {' · '}{run.trigger === 'AUTO' ? 'อัตโนมัติ' : 'สั่งโดย Admin'} · {progress}</span>
        {run.error && <span>{interrupted && 'รอบซิงค์ถูกหยุด · '}<code>{run.error}</code></span>}</div>
        : <p className="muted">ยังไม่มีผลการซิงค์</p>}
      {run && run.direct === undefined ? <>
        <Stage kind="sync1" title="Sync 1 เดิม · โรงงาน → ฐานกลาง" stage={run.sync1} state={stageState(run, 'sync1')} interrupted={interrupted} />
        <Stage kind="sync2" title="Sync 2 เดิม · ฐานกลาง → เว็บไซต์" stage={run.sync2} state={stageState(run, 'sync2')} interrupted={interrupted} />
      </> : <Stage kind="direct" title="ฐานข้อมูลโรงงาน → ฐานข้อมูลเว็บไซต์" stage={run?.direct ?? null}
        state={stageState(run, 'direct')} interrupted={interrupted} />}
    </section>
    <section className="sync-panel" aria-labelledby="sync-history-title">
      <div className="sync-heading"><div><h2 id="sync-history-title">ประวัติการซิงค์</h2>
        <p className="muted">แสดงหน้าละ 8 รายการ · เลือกเวลาเพื่อดูรายละเอียด</p>
      </div><span className="muted">เวลา Asia/Bangkok</span></div>
      <div className="sync-history-body" ref={historyBody} aria-busy={historyBusy}
        style={totalPages > 1 && historyMinHeight ? { minHeight: historyMinHeight } : undefined}>
      {historyPending ? <p className="sync-history-message" role="status">{pollError ? 'โหลดประวัติไม่สำเร็จ กำลังลองใหม่อีกครั้ง' : 'กำลังโหลดประวัติการซิงค์…'}</p>
        : !history?.items.length ? <p className="sync-history-message">ยังไม่มีประวัติการซิงค์</p>
        : <ul className="sync-history">{history.items.map(item => <li key={item.id}>
          <button type="button" className="button secondary" aria-pressed={selected?.id === item.id} onClick={() => setSelected(item)}>
            {time(item.startedAt)} <ArrowRight size={15} aria-hidden="true" />
          </button>
          <span>{item.trigger === 'AUTO' ? 'อัตโนมัติ' : 'สั่งโดย Admin'}</span><SyncBadge state={item.outcome}/>
          {item.error && <code>{item.error}</code>}
        </li>)}</ul>}
      </div>
      {history && <div className="sync-history-footer">
        <p className="muted" role="status">{historyPending ? `หน้า ${number.format(page)} / ${number.format(totalPages)}`
          : history.total ? `แสดง ${number.format((page - 1) * history.pageSize + 1)}–${number.format((page - 1) * history.pageSize + history.items.length)} จากทั้งหมด ${number.format(history.total)} รายการ`
          : 'ทั้งหมด 0 รายการ'}</p>
        {totalPages > 1 && <nav className="sync-pagination" aria-label="หน้าประวัติการซิงค์">
          <button type="button" className="button secondary" disabled={historyBusy || page === 1} onClick={() => changeHistoryPage(page - 1)}>
            <ChevronLeft size={16} aria-hidden="true"/><span>ก่อนหน้า</span></button>
          <div className="sync-page-numbers">{pageNumbers.map((item, index) => <span className="sync-page-slot" key={item}>
            {index > 0 && item - pageNumbers[index - 1] > 1 && <span className="sync-page-gap" aria-hidden="true">…</span>}
            <button type="button" className="button secondary" aria-label={`หน้าที่ ${item}`} aria-current={page === item ? 'page' : undefined}
              disabled={historyBusy} onClick={() => changeHistoryPage(item)}>{number.format(item)}</button>
          </span>)}</div>
          <span className="sync-page-mobile">หน้า {number.format(page)} / {number.format(totalPages)}</span>
          <button type="button" className="button secondary" disabled={historyBusy || page >= totalPages} onClick={() => changeHistoryPage(page + 1)}>
            <span>ถัดไป</span><ChevronRight size={16} aria-hidden="true"/></button>
        </nav>}
      </div>}
    </section>
  </main>;
}
