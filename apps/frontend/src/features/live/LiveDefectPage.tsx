import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AlertCircle, ArrowRight, Check, CircleAlert, CircleHelp, Clock3, Database, RefreshCw, X } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { DashboardError } from '../dashboard/dashboard-service';
import { fetchLiveWithinDeadline, LiveRequestTimeoutError } from './live-poll';
import type { LiveSnapshot, LiveVehicle } from './live-types';
import './live-defect.css';

type Section = 'center' | 'arm';
type VehicleSelection = { section: Section; repTopId: string };
type PointSelection = { section: Section; pointId: string };
const SECTIONS: Section[] = ['center', 'arm'];
const POLL_MS = 15_000;
const localStamp = (stamp: string | null) => stamp ? stamp.replace('T', ' ').split('.')[0] : '—';

function statusText(status: LiveVehicle['status']) {
  return status === 'ng' ? 'พบ Defect' : status === 'unknown' ? 'ค่ามาตรฐานผิดปกติ' : 'ไม่พบ Defect';
}

/** Pure data selection: a point is counted once per vehicle, regardless of other failing points. */
export function vehiclesForPoint(vehicles: readonly LiveVehicle[], pointId: string): LiveVehicle[] {
  return vehicles.filter(vehicle => vehicle.defects.some(point => point.point_id === pointId));
}

export function StatusMatrix({ section, vehicles, selectedId, focusedPointId, onSelect }: {
  section: Section;
  vehicles: readonly LiveVehicle[];
  selectedId?: string;
  focusedPointId?: string;
  onSelect: (vehicle: LiveVehicle) => void;
}) {
  return <div className="live-matrix-wrap">
    <div className="live-matrix" role="group" aria-label={`${section.toUpperCase()} สถานะคันล่าสุด เรียงจากเก่าไปใหม่`}>
      {vehicles.map((vehicle, index) => {
        const focused = !focusedPointId || vehicle.defects.some(point => point.point_id === focusedPointId);
        const selected = selectedId === vehicle.rep_top_id;
        return <button
          key={vehicle.rep_top_id}
          type="button"
          className={`live-bead-cell is-${vehicle.status}${selected ? ' is-selected' : ''}${!focused ? ' is-dimmed' : ''}`}
          aria-label={`${section.toUpperCase()} คันที่ ${index + 1} Serial ${vehicle.serial}: ${statusText(vehicle.status)}`}
          aria-pressed={selected}
          title={`${vehicle.serial} · ${vehicle.model} · ${statusText(vehicle.status)}`}
          onClick={() => onSelect(vehicle)}
        >
          <span className="live-tile-status" aria-hidden="true">
            {vehicle.status === 'ok' ? <Check size={17} strokeWidth={2.7} />
              : vehicle.status === 'ng' ? <CircleAlert size={17} strokeWidth={2.4} />
              : <CircleHelp size={17} strokeWidth={2.4} />}
          </span>
          <span className="live-bead-index">{index + 1}</span>
        </button>;
      })}
    </div>
    <div className="live-matrix-legend">
      <span><i className="live-legend-dot is-ok" />OK</span>
      <span><i className="live-legend-dot is-ng" />NG · พบ Defect</span>
      {vehicles.some(vehicle => vehicle.status === 'unknown') && <span><i className="live-legend-dot is-unknown" />ค่ามาตรฐานผิดปกติ</span>}
      <small>01 → {String(vehicles.length).padStart(2,'0')} · เก่า → ใหม่</small>
    </div>
  </div>;
}

export function LineCard({ section, snapshot, loading, error, lastSuccessfulFetch, selectedId, focusedPointId, onSelect }: {
  section: Section;
  snapshot: LiveSnapshot | null;
  loading: boolean;
  error: string | null;
  lastSuccessfulFetch?: number | null;
  selectedId?: string;
  focusedPointId?: string;
  onSelect: (vehicle: LiveVehicle) => void;
}) {
  return <section className="live-panel live-line-card" aria-label={`ไลน์ ${section.toUpperCase()}`}>
    <div className="live-line-heading">
      <div>
        <span className="live-line-kicker">PRODUCTION LINE · {section === 'center' ? '01' : '02'}</span>
        <h2>{section.toUpperCase()}</h2>
      </div>
      <span className="live-line-small-meta">{snapshot ? `Latest ${snapshot.count} / 30 · ทุก Model` : 'Latest 30 · ทุก Model'}</span>
    </div>
    {error && <div className="live-line-warning" role="alert"><AlertCircle size={16} />{error}{snapshot && ' · แสดงข้อมูลรอบก่อน'}</div>}
    {loading && !snapshot
      ? <div className="live-loading" role="status">กำลังอ่านผลตรวจ…</div>
      : error && !snapshot
        ? <div className="live-loading live-load-failed" role="status">โหลดผลตรวจของ {section.toUpperCase()} ไม่สำเร็จ กรุณากดรีเฟรชเพื่อลองอีกครั้ง</div>
        : !snapshot
          ? <div className="live-loading">ยังไม่ได้รับข้อมูลจากฐานข้อมูล</div>
          : snapshot.count === 0
            ? <div className="live-loading">ไม่พบคันที่มีข้อมูลครบทุกจุดตรวจ</div>
            : <StatusMatrix section={section} vehicles={snapshot.vehicles} selectedId={selectedId} focusedPointId={focusedPointId} onSelect={onSelect} />}
    <div className="live-line-meta">
      {snapshot && snapshot.count > 0
        ? <><span>NG <strong>{snapshot.ng_count} คัน</strong></span>
            {snapshot.unknown_count > 0 && <span className="live-amber">ค่ามาตรฐานผิดปกติ {snapshot.unknown_count} คัน</span>}</>
        : <span>{snapshot ? 'ไม่มีรายการตรวจครบในรอบนี้' : error ? 'โหลดข้อมูลไม่สำเร็จ' : 'รอข้อมูลการตรวจ'}</span>}
      {snapshot && <span className="live-line-time">บันทึกผลตรวจล่าสุด: {localStamp(snapshot.latest_registered_at_local)}</span>}
      {lastSuccessfulFetch && <span className="live-line-fetch-time">ดึงข้อมูลสำเร็จ: {new Date(lastSuccessfulFetch).toLocaleTimeString('th-TH',{hour12:false})}</span>}
    </div>
  </section>;
}

export function DefectRanking({ snapshots, section, loading = false, error = null, onSection, focusedPoint, onPoint, onVehicle }: {
  snapshots: Record<Section, LiveSnapshot | null>;
  section: Section;
  loading?: boolean;
  error?: string | null;
  onSection: (section: Section) => void;
  focusedPoint: PointSelection | null;
  onPoint: (section: Section, pointId: string) => void;
  onVehicle: (section: Section, vehicle: LiveVehicle) => void;
}) {
  const snapshot = snapshots[section];
  const points = snapshot?.top_defects ?? [];
  const selectedPoint = focusedPoint?.section === section
    ? points.find(point => point.point_id === focusedPoint.pointId) : undefined;
  const matched = selectedPoint ? vehiclesForPoint(snapshot?.vehicles ?? [], selectedPoint.point_id) : [];
  const max = Math.max(1, ...points.map(point => point.count));
  return <section className="live-panel live-ranking-panel" aria-labelledby="live-ranking-title">
    <div className="live-panel-heading">
      <div><h2 id="live-ranking-title">จุดตรวจที่พบ Defect บ่อย</h2><p>นับจำนวนคันต่อจุดตรวจจาก 30 คันล่าสุด</p></div>
      <div className="live-section-switch" aria-label="เลือกไลน์ Ranking">
        {SECTIONS.map(item => <button key={item} type="button" aria-pressed={section === item}
          className={section === item ? 'is-current' : ''} onClick={() => onSection(item)}>{item.toUpperCase()}</button>)}
      </div>
    </div>
    {error && snapshot && <div className="live-ranking-stale" role="status">แสดง Ranking จากข้อมูลรอบก่อน เนื่องจากโหลดรอบล่าสุดไม่สำเร็จ</div>}
    {!snapshot ? <div className="live-no-data">{loading ? 'กำลังอ่านข้อมูล Ranking…' : error ? `โหลด Ranking ของ ${section.toUpperCase()} ไม่สำเร็จ` : 'ยังไม่ได้รับข้อมูล Ranking'}</div>
      : points.length === 0 ? <div className="live-no-data">{snapshot.count === 0 ? `ยังไม่มีรายการตรวจครบของ ${section.toUpperCase()}` : `ยังไม่พบ NG ในข้อมูลล่าสุดของ ${section.toUpperCase()}`}</div>
      : <div className="live-ranking-list">{points.map((point, index) =>
        <button key={point.point_id} type="button"
          className={`live-ranking-item${selectedPoint?.point_id === point.point_id ? ' is-current' : ''}`}
          aria-pressed={selectedPoint?.point_id === point.point_id}
          onClick={() => onPoint(section, point.point_id)}>
          <span className="live-rank-order">{String(index + 1).padStart(2,'0')}</span>
          <span className="live-rank-content"><strong>{point.label}</strong>
            <span className="live-rank-track"><span style={{width: `${point.count / max * 100}%`}} /></span>
          </span><span className="live-rank-total">{point.count} คัน</span>
        </button>)}</div>}
    {selectedPoint && <div className="live-related-vehicles">
      <div className="live-related-heading">คันที่พบ: <strong>{selectedPoint.label}</strong>
        <button type="button" onClick={() => onPoint(section, selectedPoint.point_id)}>ล้างตัวกรอง</button>
      </div>
      <div className="live-related-chips">
        {matched.map(vehicle => <button type="button" key={vehicle.rep_top_id}
          onClick={() => onVehicle(section, vehicle)}>{vehicle.serial} <ArrowRight size={13} /></button>)}
      </div>
    </div>}
  </section>;
}

export function SelectedVehiclePanel({ selection, position, onOpenDetailed }: {
  selection: { section: Section; vehicle: LiveVehicle } | null;
  position: number;
  onOpenDetailed: () => void;
}) {
  return <section className="live-panel live-selected-panel" aria-labelledby="live-selected-title">
    <div className="live-panel-heading">
      <div><h2 id="live-selected-title">รายละเอียดคันที่เลือก</h2><p>เลือกบล็อกสถานะเพื่อดูว่าผิดที่จุดใด</p></div>
    </div>
    {!selection ? <div className="live-no-data live-select-hint">เลือกบล็อก NG สีแดงจากตารางด้านบน</div> : <>
      <div className="live-selected-summary">
        <span className={`live-result-tag is-${selection.vehicle.status}`}>{statusText(selection.vehicle.status)}</span>
        <div className="live-selected-serial">{selection.vehicle.serial}</div>
        <div className="live-selected-fields">
          <span><small>LINE</small><strong>{selection.section.toUpperCase()}</strong></span>
          <span><small>ลำดับคัน</small><strong>{String(position).padStart(2, '0')}</strong></span>
          <span><small>MODEL</small><strong>{selection.vehicle.model}</strong></span>
          <span><small>ตรวจเมื่อ</small><strong>{localStamp(selection.vehicle.registered_at_local)}</strong></span>
        </div>
      </div>
      {selection.vehicle.status === 'ng'
        ? <div className="live-selected-defects">
            <h3>พบ Defect {selection.vehicle.defects.length} จุด</h3>
            <ol>{selection.vehicle.defects.map(point =>
              <li key={point.point_id}><span className="live-defect-marker" aria-hidden="true" />{point.label}</li>)}</ol>
          </div>
        : <div className="live-selected-clear">
            {selection.vehicle.status === 'unknown'
              ? 'ค่า MIN/MAX ของบางจุดไม่ถูกต้อง จึงยังไม่สามารถสรุปผล OK/NG ของคันนี้ได้'
              : 'ไม่พบ Defect ในจุดตรวจที่มีข้อมูลครบ'}
          </div>}
      <button className="live-deep-link" type="button" onClick={onOpenDetailed}>
        เปิด Detailed Analysis <ArrowRight size={17} />
      </button>
      <p className="live-deep-link-hint">หน้า Detailed Analysis ยังต้องเลือก Section / วันที่ / Model / จุดตรวจเอง</p>
    </>}
  </section>;
}

/** Detail stays over the Live grid rather than shifting production-line cards down the page. */
export function VehicleDetailDrawer({ item, missing, position, onClose, onOpenDetailed }: {
  item: { section: Section; vehicle: LiveVehicle } | null;
  missing: boolean;
  position: number;
  onClose: () => void;
  onOpenDetailed: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      const focusable = dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length-1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);
  return <div className="live-drawer-overlay" onClick={event => {if (event.target === event.currentTarget) onClose();}}>
    <aside ref={dialogRef} className="live-drawer" role="dialog" aria-modal="true" aria-labelledby="live-drawer-title">
      <div className="live-drawer-header">
        <div><span className="live-eyebrow">INSPECTION DETAIL</span><h2 id="live-drawer-title">รายละเอียดคันที่เลือก</h2></div>
        <button ref={closeRef} type="button" className="live-drawer-close" aria-label="ปิดรายละเอียด" onClick={onClose}><X size={21}/></button>
      </div>
      <div className="live-drawer-body">
        {missing ? <div className="live-drawer-expired" role="status">
          <CircleHelp size={25} aria-hidden="true" />
          <h3>คันนี้ไม่อยู่ใน Latest 30 แล้ว</h3>
          <p>มีข้อมูลคันใหม่เข้ามาหรือชุดข้อมูลเปลี่ยนแล้ว กรุณาปิดหน้าต่างและเลือกคันปัจจุบันอีกครั้ง</p>
        </div> : <SelectedVehiclePanel selection={item} position={position} onOpenDetailed={onOpenDetailed}/>}
      </div>
    </aside>
  </div>;
}

export function LiveDefectPage({ onSessionExpired, onOpenDetailed = () => {} }: {
  onSessionExpired: () => void;
  onOpenDetailed?: () => void;
}) {
  const [snapshots, setSnapshots] = useState<Record<Section, LiveSnapshot | null>>({center:null,arm:null});
  const [errors, setErrors] = useState<Record<Section, string | null>>({center:null,arm:null});
  const [loading, setLoading] = useState<Record<Section, boolean>>({center:true,arm:true});
  const [lastFetched, setLastFetched] = useState<number | null>(null);
  const [lineFetched, setLineFetched] = useState<Record<Section, number | null>>({center:null,arm:null});
  const [refreshTick, setRefreshTick] = useState(0);
  const [selection, setSelection] = useState<VehicleSelection | null>(null);
  const [rankingSection, setRankingSection] = useState<Section>('center');
  const [focusedPoint, setFocusedPoint] = useState<PointSelection | null>(null);

  useEffect(() => {
    const controllers: Record<Section, AbortController> = {center:new AbortController(),arm:new AbortController()};
    const inFlight: Record<Section, boolean> = {center:false,arm:false};
    let active = true;
    let sessionExpired = false;

    async function refreshSection(section: Section) {
      if (!active || sessionExpired || inFlight[section] || document.visibilityState === 'hidden') return;
      inFlight[section] = true;
      try {
        const snapshot = await fetchLiveWithinDeadline(section, controllers[section].signal);
        if (!active || sessionExpired) return;
        setSnapshots(previous => ({...previous, [section]: snapshot}));
        setErrors(previous => ({...previous, [section]: null}));
        const fetchedAt = Date.now();
        setLastFetched(previous => Math.max(previous ?? 0, fetchedAt));
        setLineFetched(previous => ({...previous, [section]: fetchedAt}));
      } catch (caught: unknown) {
        if (!active || sessionExpired) return;
        if (caught instanceof ApiError && caught.status === 401) {
          sessionExpired = true;
          controllers.center.abort();
          controllers.arm.abort();
          onSessionExpired();
          return;
        }
        setErrors(previous => ({...previous, [section]:
          caught instanceof LiveRequestTimeoutError ? 'โหลดข้อมูลเกินเวลา 8 วินาที'
          : caught instanceof DashboardError
            ? `โหลดไม่สำเร็จ (${caught.code}${caught.requestId ? ' · ' + caught.requestId : ''})`
            : 'เชื่อมต่อข้อมูลไม่สำเร็จ'}));
      } finally {
        inFlight[section] = false;
        if (active && !sessionExpired) setLoading(previous => ({...previous, [section]:false}));
      }
    }

    const refreshAll = () => { for (const section of SECTIONS) void refreshSection(section); };
    refreshAll();
    const timer = window.setInterval(refreshAll, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshAll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      controllers.center.abort();
      controllers.arm.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onSessionExpired, refreshTick]);

  const selectedItem = selection
    ? snapshots[selection.section]?.vehicles.find(vehicle => vehicle.rep_top_id === selection.repTopId) ?? null : null;
  // A detail window appears ONLY after a user selection, never after polling.
  const displayItem = selectedItem && selection ? { section: selection.section, vehicle: selectedItem } : null;
  const closeDrawer = useCallback(() => setSelection(null), []);
  const position = displayItem ? (snapshots[displayItem.section]?.vehicles.findIndex(v => v.rep_top_id === displayItem.vehicle.rep_top_id) ?? -1) + 1 : 0;
  const validFocus = focusedPoint && snapshots[focusedPoint.section]?.top_defects.some(point => point.point_id === focusedPoint.pointId)
    ? focusedPoint : null;

  function selectVehicle(section: Section, vehicle: LiveVehicle) {
    setSelection({section, repTopId: vehicle.rep_top_id});
    setRankingSection(section);
  }
  function selectRankingPoint(section: Section, pointId: string) {
    if (validFocus?.section === section && validFocus.pointId === pointId) { setFocusedPoint(null); return; }
    setFocusedPoint({section, pointId});
    const related = vehiclesForPoint(snapshots[section]?.vehicles ?? [], pointId);
    if (related.length) setSelection({section, repTopId: related[related.length-1].rep_top_id});
  }

  return <main className="content live-page">
    <div className="live-page-head">
      <div><span className="live-eyebrow"><Activity size={15} aria-hidden="true"/> CNC MONITORING</span>
        <h1>Live Defect Monitoring</h1>
        <p>ดูสถานะคันล่าสุดทันที · CENTER และ ARM · รวมทุก Model</p>
      </div>
      <div className="live-refresh-status">
        <span><span className={errors.center || errors.arm ? 'live-status-dot is-error' : 'live-status-dot'}/>รีเฟรชทุก 15 วินาที</span>
        <small>ดึงข้อมูลสำเร็จล่าสุด: {lastFetched ? new Date(lastFetched).toLocaleTimeString('th-TH',{hour12:false}) : '—'}</small>
        <button className="live-refresh-button" type="button" onClick={() => setRefreshTick(x => x + 1)}>
          <RefreshCw size={15} aria-hidden="true"/> รีเฟรช
        </button>
      </div>
    </div>
    <div className="live-lines-stacked">
      {SECTIONS.map(section => <LineCard key={section} section={section} snapshot={snapshots[section]}
        loading={loading[section]} error={errors[section]} lastSuccessfulFetch={lineFetched[section]}
        selectedId={displayItem?.section === section ? displayItem.vehicle.rep_top_id : undefined}
        focusedPointId={validFocus?.section === section ? validFocus.pointId : undefined}
        onSelect={vehicle => selectVehicle(section, vehicle)} />)}
      <section className="live-panel live-boom-placeholder" aria-label="สถานะ BOOM">
        <div><span className="live-line-kicker">PRODUCTION LINE · 03</span><h2>BOOM</h2></div>
        <span><Database size={18} aria-hidden="true"/> Waiting for Data</span>
      </section>
    </div>
    <div className="live-ranking-layout">
      <DefectRanking snapshots={snapshots} section={rankingSection} loading={loading[rankingSection]} error={errors[rankingSection]} onSection={setRankingSection}
        focusedPoint={validFocus} onPoint={selectRankingPoint} onVehicle={selectVehicle}/>
    </div>
    {selection && <VehicleDetailDrawer item={displayItem} missing={!selectedItem}
      position={position} onClose={closeDrawer} onOpenDetailed={() => { closeDrawer(); onOpenDetailed(); }} />}
    <footer className="live-data-note"><Clock3 size={14} aria-hidden="true"/>
      Snapshot จาก PostgreSQL ทุก 15 วินาที · เลือกคันล่าสุดต่อ Serial ก่อนตรวจข้อมูลครบทุกจุด · ล่าสุดไม่เกิน 30 คันต่อไลน์
    </footer>
  </main>;
}
