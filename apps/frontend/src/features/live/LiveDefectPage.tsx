import { usePreference } from '../../lib/ui-preferences';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Activity, AlertCircle, ArrowRight, ChevronDown, CircleHelp, Clock3, Database, RefreshCw, X } from 'lucide-react';
import { ApiError } from '../../lib/account-service';
import { DashboardError } from '../dashboard/dashboard-service';
import type { SectionId as Section } from '../dashboard/dashboard-types';
import { isBoomUnavailable, useBoomAvailability } from '../dashboard/use-boom-availability';
import { BoomSourceNotice } from '../dashboard/BoomSourceNotice';
import { CenterSourceNotice } from '../dashboard/CenterSourceNotice';
import { fetchLiveWithinDeadline, LiveRequestTimeoutError } from './live-poll';
import type { LiveDefectPoint, LiveSnapshot, LiveVehicle } from './live-types';
import { DefectTrendChart } from './DefectTrendChart';
import './live-defect.css';

type VehicleSelection = { section: Section; repTopId: string };
export type RankingGraphSelection = { section: Section; repTopId: string; pointId: string };

/** Direct chart exploration takes priority over Ranking Focus Mode. */
export function chartPointNavigation(section: Section, vehicle: Pick<LiveVehicle, 'rep_top_id'>) {
  return {
    rankingGraphSelection: null as RankingGraphSelection | null,
    drawerSelection: { section, repTopId: vehicle.rep_top_id } satisfies VehicleSelection,
    rankingSection: section,
  };
}

/** Clicking the exact same ranked Serial/Point again exits Focus Mode. */
export function toggleRankingGraphSelection(current: RankingGraphSelection | null, next: RankingGraphSelection): RankingGraphSelection | null {
  return current?.section === next.section && current.repTopId === next.repTopId && current.pointId === next.pointId
    ? null : next;
}

/** Resolve a Ranking navigation from the latest Line snapshot, not a stale Serial string. */
export function resolveRankingGraphSelection(snapshots: Partial<Record<Section, LiveSnapshot | null>>, selected: RankingGraphSelection | null) {
  if (!selected) return null;
  const vehicle = snapshots[selected.section]?.vehicles.find(v => v.rep_top_id === selected.repTopId);
  const point = vehicle?.status === 'ng' ? vehicle.defects.find(p => p.point_id === selected.pointId) : null;
  return vehicle && point ? {vehicle, point} : null;
}
const SECTIONS: Section[] = ['center', 'arm'];
const SECTIONS_WITH_BOOM: Section[] = ['center', 'arm', 'boom'];
const sectionNumbers = {center:'01',arm:'02',boom:'03'};
const POLL_MS = 15_000;
const localStamp = (stamp: string | null) => stamp ? stamp.replace('T', ' ').split('.')[0] : '—';

function statusText(status: LiveVehicle['status']) {
  return status === 'ng' ? 'พบ Defect' : status === 'unknown' ? 'ข้อมูลการตรวจผิดปกติ' : 'ไม่พบ Defect';
}

export function LineCard({ section, snapshot, loading, error, lastSuccessfulFetch, selectedId, onSelect, rankingSelection, rankingExpired, cardRef }: {
  section: Section;
  snapshot: LiveSnapshot | null;
  loading: boolean;
  error: string | null;
  lastSuccessfulFetch?: number | null;
  selectedId?: string;
  onSelect: (vehicle: LiveVehicle) => void;
  rankingSelection?: {vehicle: LiveVehicle; point: LiveDefectPoint} | null;
  rankingExpired?: boolean;
  cardRef?: (element: HTMLElement | null) => void;
}) {
  return <section ref={cardRef} className="live-panel live-line-card" aria-label={`ไลน์ ${section.toUpperCase()}`}>
    <div className="live-line-heading">
      <div>
        <span className="live-line-kicker">SECTION· {sectionNumbers[section]}</span>
        <h2>{section.toUpperCase()}</h2>
      </div>
      <span className="live-line-small-meta">{snapshot ? `Latest ${snapshot.count} / 30 เบอร์รถ · ทุก Model` : 'Latest 30 เบอร์รถ · ทุก Model'}</span>
    </div>
    {error && <div className="live-line-warning" role="alert"><AlertCircle size={16} />{error}{snapshot && ' · แสดงข้อมูลรอบก่อน'}</div>}
    <BoomSourceNotice source={snapshot?.boom_source}/>
    {section==='center'&&<CenterSourceNotice source={snapshot?.center_source}/>}
    {loading && !snapshot
      ? <div className="live-loading" role="status">กำลังอ่านผลตรวจ…</div>
      : error && !snapshot
        ? <div className="live-loading live-load-failed" role="status">โหลดผลตรวจของ {section.toUpperCase()} ไม่สำเร็จ กรุณากดรีเฟรชเพื่อลองอีกครั้ง</div>
        : !snapshot
          ? <div className="live-loading">ยังไม่ได้รับข้อมูลจากฐานข้อมูล</div>
          : snapshot.count === 0
            ? <div className="live-loading">ไม่พบเบอร์รถที่มีข้อมูลตรวจครบทุกจุด</div>
            : <DefectTrendChart section={section} vehicles={snapshot.vehicles} selectedId={selectedId}
                rankingHighlightedId={rankingSelection?.vehicle.rep_top_id} rankingPointLabel={rankingSelection?.point.label}
                onSelect={onSelect} />}
    {rankingSelection && <div className="live-ranking-chart-summary" role="status">
      <span className="live-ranking-chart-indicator" aria-hidden="true" />
      <div><strong>เบอร์รถที่เลือก: {rankingSelection.vehicle.serial}</strong><span>Model: {rankingSelection.vehicle.model}</span>
        <span>จุดตรวจที่พบ Defect: <b>{rankingSelection.point.label}</b></span>
        <small>จุดบนกราฟถูกไฮไลต์แล้ว · กดจุดบนกราฟเพื่อดู Defect ทั้งหมด</small>
      </div>
    </div>}
    {rankingExpired && <div className="live-ranking-chart-expired" role="status">
      เบอร์รถที่เลือกไม่อยู่ใน 30 เบอร์ล่าสุด หรือไม่ได้พบ Defect ที่จุดตรวจเดิมแล้ว โปรดเลือกรายการใหม่จาก Ranking
    </div>}
    <div className="live-line-meta">
      {snapshot && snapshot.count > 0
        ? snapshot.unknown_count > 0 && <span className="live-amber">ข้อมูลการตรวจผิดปกติ {snapshot.unknown_count} เบอร์รถ</span>
        : <span>{snapshot ? 'ไม่มีรายการตรวจครบในรอบนี้' : error ? 'โหลดข้อมูลไม่สำเร็จ' : 'รอข้อมูลการตรวจ'}</span>}
      {lastSuccessfulFetch && <span className="live-line-fetch-time">ดึงข้อมูลสำเร็จ: {new Date(lastSuccessfulFetch).toLocaleTimeString('th-TH',{hour12:false})}</span>}
    </div>
  </section>;
}

/** Match ranking point IDs to the same latest-30 vehicle snapshot used for the count. */
export function vehiclesForRankingPoint(vehicles: readonly LiveVehicle[], pointId: string): LiveVehicle[] {
  return vehicles.filter(vehicle => vehicle.status === 'ng' && vehicle.defects.some(defect => defect.point_id === pointId));
}

export function RankingPointSerialDetails({ vehicles, reportedCount, onSelect, selectedRepTopId }: {
  vehicles: readonly LiveVehicle[];
  reportedCount: number;
  onSelect?: (vehicle: LiveVehicle) => void;
  selectedRepTopId?: string;
}) {
  return <>
    <div className="live-rank-serial-heading">เบอร์รถที่พบ Defect <span>เก่า → ใหม่</span></div>
    {onSelect && <p className="live-rank-serial-hint">กดเบอร์รถเพื่อดูตำแหน่งบนกราฟ</p>}
    {vehicles.length > 0
      ? <ul className="live-rank-serial-list">{vehicles.map(vehicle =>
          <li key={vehicle.rep_top_id} className={onSelect ? 'is-clickable' : undefined}>
            {onSelect
              ? <button type="button" className={`live-rank-serial-button${selectedRepTopId === vehicle.rep_top_id ? ' is-active' : ''}`}
                  aria-label={selectedRepTopId === vehicle.rep_top_id ? `ยกเลิกการเลือกเบอร์รถ ${vehicle.serial}` : `ดูเบอร์รถ ${vehicle.serial} บนกราฟ`}
                  aria-pressed={selectedRepTopId === vehicle.rep_top_id}
                  aria-current={selectedRepTopId === vehicle.rep_top_id ? 'true' : undefined}
                  onClick={() => onSelect(vehicle)}>{vehicle.serial}</button>
              : vehicle.serial}
          </li>)}</ul>
      : <p className="live-rank-serial-empty">ไม่พบเบอร์รถที่ตรงกับจุดตรวจในข้อมูลล่าสุด</p>}
    {vehicles.length !== reportedCount && <p className="live-rank-serial-warning" role="status">
      จำนวนเบอร์รถไม่ตรงกับข้อมูลสรุป กรุณารีเฟรชเพื่อตรวจสอบอีกครั้ง
    </p>}
  </>;
}

export function DefectRanking({ snapshots, section, sections = SECTIONS, loading = false, error = null, onSection, onSerialSelect, selectedRanking }: {
  snapshots: Partial<Record<Section, LiveSnapshot | null>>;
  sections?: readonly Section[];
  section: Section;
  loading?: boolean;
  error?: string | null;
  onSection: (section: Section) => void;
  onSerialSelect?: (section: Section, vehicle: LiveVehicle, pointId: string) => void;
  selectedRanking?: RankingGraphSelection | null;
}) {
  const [expandedPoint, setExpandedPoint] = useState<{ section: Section; pointId: string } | null>(null);
  const rankingId = useId();
  const snapshot = snapshots[section];
  const points = snapshot?.top_defects ?? [];
  const max = Math.max(1, ...points.map(point => point.count));
  return <section className="live-panel live-ranking-panel" aria-labelledby="live-ranking-title">
    <div className="live-panel-heading">
      <div><h2 id="live-ranking-title">จุดตรวจที่พบ Defect บ่อย</h2><p>กดจุดตรวจเพื่อดูว่าเป็นเบอร์รถใดบ้างจาก 30 เบอร์ล่าสุด</p></div>
      <div className="live-section-switch" aria-label="เลือกไลน์ Ranking">
        {sections.map(item => <button key={item} type="button" aria-pressed={section === item}
          className={section === item ? 'is-current' : ''} onClick={() => {setExpandedPoint(null); onSection(item);}}>{item.toUpperCase()}</button>)}
      </div>
    </div>
    {error && snapshot && <div className="live-ranking-stale" role="status">แสดง Ranking จากข้อมูลรอบก่อน เนื่องจากโหลดรอบล่าสุดไม่สำเร็จ</div>}
    {!snapshot ? <div className="live-no-data">{loading ? 'กำลังอ่านข้อมูล Ranking…' : error ? `โหลด Ranking ของ ${section.toUpperCase()} ไม่สำเร็จ` : 'ยังไม่ได้รับข้อมูล Ranking'}</div>
      : points.length === 0 ? <div className="live-no-data">{snapshot.count === 0 ? `ยังไม่มีรายการตรวจครบของ ${section.toUpperCase()}` : `ยังไม่พบ NG ในข้อมูลล่าสุดของ ${section.toUpperCase()}`}</div>
      : <div className="live-ranking-list">{points.map((point, index) => {
        const expanded = expandedPoint?.section === section && expandedPoint.pointId === point.point_id;
        const related = expanded ? vehiclesForRankingPoint(snapshot.vehicles, point.point_id) : [];
        const detailsId = `${rankingId}-${section}-${index}`;
        return <div key={point.point_id} className={`live-ranking-entry${expanded ? ' is-expanded' : ''}`}>
          <button type="button" className="live-ranking-item"
            aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined}
            onClick={() => setExpandedPoint(expanded ? null : {section, pointId: point.point_id})}>
            <span className="live-rank-order">{String(index + 1).padStart(2,'0')}</span>
            <span className="live-rank-content"><strong>{point.label}</strong>
              <span className="live-rank-track"><span style={{width: `${point.count / max * 100}%`}} /></span>
            </span>
            <span className="live-rank-total">{point.count} เบอร์รถ</span>
            <ChevronDown className="live-rank-chevron" size={17} aria-hidden="true" />
          </button>
          {expanded && <div id={detailsId} className="live-rank-serial-details" role="region"
            aria-label={`เบอร์รถที่พบ Defect: ${point.label}`}>
            <RankingPointSerialDetails vehicles={related} reportedCount={point.count}
              onSelect={onSerialSelect ? vehicle => onSerialSelect(section, vehicle, point.point_id) : undefined}
              selectedRepTopId={selectedRanking?.section === section && selectedRanking.pointId === point.point_id ? selectedRanking.repTopId : undefined} />
          </div>}
        </div>;
      })}</div>}
  </section>;
}

export function SelectedVehiclePanel({ selection, position, onOpenDetailed }: {
  selection: { section: Section; vehicle: LiveVehicle } | null;
  position: number;
  onOpenDetailed: () => void;
}) {
  return <section className="live-panel live-selected-panel" aria-labelledby="live-selected-title">
    <div className="live-panel-heading">
      <div><h2 id="live-selected-title">รายละเอียดเบอร์รถที่เลือก</h2><p>กดจุดบนกราฟเพื่อดูว่าพบ Defect ที่จุดใด</p></div>
    </div>
    {!selection ? <div className="live-no-data live-select-hint">กดจุดบนกราฟเพื่อดูรายละเอียดผลตรวจของเบอร์รถ</div> : <>
      <div className="live-selected-summary">
        <span className={`live-result-tag is-${selection.vehicle.status}`}>{statusText(selection.vehicle.status)}</span>
        <div className="live-selected-serial">{selection.vehicle.serial}</div>
        <div className="live-selected-fields">
          <span><small>LINE</small><strong>{selection.section.toUpperCase()}</strong></span>
          <span><small>ลำดับในกราฟ</small><strong>{String(position).padStart(2, '0')}</strong></span>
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
              ? 'ข้อมูลการตรวจบางจุดผิดปกติ จึงยังไม่สามารถสรุปผล OK/NG ของคันนี้ได้'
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
        <div><span className="live-eyebrow">INSPECTION DETAIL</span><h2 id="live-drawer-title">รายละเอียดเบอร์รถที่เลือก</h2></div>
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

export function LiveDefectPage({ onSessionExpired, onOpenDetailed = () => {}, userId }: {
  userId?: string;
  onSessionExpired: () => void;
  onOpenDetailed?: () => void;
}) {
  const [refreshTick, setRefreshTick] = useState(0);
  const {available:boomAvailable,invalidate:invalidateBoom} = useBoomAvailability(refreshTick);
  const sections = boomAvailable ? SECTIONS_WITH_BOOM : SECTIONS;
  const [snapshots, setSnapshots] = useState<Record<Section, LiveSnapshot | null>>({center:null,arm:null,boom:null});
  const [errors, setErrors] = useState<Record<Section, string | null>>({center:null,arm:null,boom:null});
  const [loading, setLoading] = useState<Record<Section, boolean>>({center:true,arm:true,boom:true});
  const [lastFetched, setLastFetched] = useState<number | null>(null);
  const [lineFetched, setLineFetched] = useState<Record<Section, number | null>>({center:null,arm:null,boom:null});
  const [selection, setSelection] = useState<VehicleSelection | null>(null);
  const [rankingChoice, setRankingSection] = usePreference<Section>(userId,'live-ranking',v=>v==='center'||v==='arm'||v==='boom'?v:null,'center');
  const rankingSection = sections.includes(rankingChoice) ? rankingChoice : 'center';
  const [rankingGraphSelection, setRankingGraphSelection] = useState<RankingGraphSelection | null>(null);
  const lineRefs = useRef<Partial<Record<Section, HTMLElement | null>>>({});
  const boomEnabled=useRef(false);
  const refreshBoom=useRef<(()=>void)|null>(null);

  useEffect(() => {
    const controllers = new Map(SECTIONS_WITH_BOOM.map(section => [section,new AbortController()]));
    const inFlight = new Set<Section>();
    const abortAll = () => controllers.forEach(controller => controller.abort());
    let active = true;
    let sessionExpired = false;

    async function refreshSection(section: Section) {
      const controller = controllers.get(section);
      if (!controller || !active || sessionExpired || inFlight.has(section) || document.visibilityState === 'hidden' ||
          (section==='boom'&&!boomEnabled.current)) return;
      inFlight.add(section);
      try {
        const snapshot = await fetchLiveWithinDeadline(section, controller.signal);
        if (!active || sessionExpired || (section==='boom'&&!boomEnabled.current)) return;
        setSnapshots(previous => ({...previous, [section]: snapshot}));
        setErrors(previous => ({...previous, [section]: null}));
        const fetchedAt = Date.now();
        setLastFetched(previous => Math.max(previous ?? 0, fetchedAt));
        setLineFetched(previous => ({...previous, [section]: fetchedAt}));
      } catch (caught: unknown) {
        if (!active || sessionExpired) return;
        if (caught instanceof ApiError && caught.status === 401) {
          sessionExpired = true;
          abortAll();
          onSessionExpired();
          return;
        }
        if(section==='boom' && isBoomUnavailable(caught)){
          setSnapshots(previous=>({...previous,boom:null}));
          setLineFetched(previous=>({...previous,boom:null}));
          invalidateBoom();
        }
        setErrors(previous => ({...previous, [section]:
          caught instanceof LiveRequestTimeoutError ? 'โหลดข้อมูลเกินเวลา 8 วินาที'
          : caught instanceof DashboardError
            ? `โหลดไม่สำเร็จ (${caught.code}${caught.requestId ? ' · ' + caught.requestId : ''})`
            : 'เชื่อมต่อข้อมูลไม่สำเร็จ'}));
      } finally {
        inFlight.delete(section);
        if (active && !sessionExpired) setLoading(previous => ({...previous, [section]:false}));
      }
    }

    refreshBoom.current=()=>{void refreshSection('boom');};
    const refreshAll = () => { for (const section of SECTIONS_WITH_BOOM) void refreshSection(section); };
    refreshAll();
    const timer = window.setInterval(refreshAll, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshAll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      refreshBoom.current=null;
      abortAll();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onSessionExpired, refreshTick, invalidateBoom]);
  useEffect(()=>{
    boomEnabled.current=boomAvailable;
    if(boomAvailable)refreshBoom.current?.();
  },[boomAvailable]);

  const rankedItem = resolveRankingGraphSelection(snapshots, rankingGraphSelection);
  const rankingSelectionExpired = !!rankingGraphSelection && !!snapshots[rankingGraphSelection.section] && !rankedItem;
  const selectedItem = selection
    ? snapshots[selection.section]?.vehicles.find(vehicle => vehicle.rep_top_id === selection.repTopId) ?? null : null;
  // A detail window appears ONLY after a user selection, never after polling.
  const displayItem = selectedItem && selection ? { section: selection.section, vehicle: selectedItem } : null;
  const closeDrawer = useCallback(() => setSelection(null), []);
  const position = displayItem ? (snapshots[displayItem.section]?.vehicles.findIndex(v => v.rep_top_id === displayItem.vehicle.rep_top_id) ?? -1) + 1 : 0;
  function selectVehicle(section: Section, vehicle: LiveVehicle) {
    const next = chartPointNavigation(section, vehicle);
    setRankingGraphSelection(next.rankingGraphSelection); // any chart-point click releases Ranking Focus Mode
    setSelection(next.drawerSelection); // the clicked point still opens its own Detail Drawer
    setRankingSection(next.rankingSection);
  }
  function navigateToRankingVehicle(section: Section, vehicle: LiveVehicle, pointId: string) {
    const next = toggleRankingGraphSelection(rankingGraphSelection, {section, repTopId:vehicle.rep_top_id, pointId});
    if (!next) {
      setRankingGraphSelection(null);
      return; // second click cancels Focus Mode; no extra scroll or chart focus
    }
    if (!resolveRankingGraphSelection(snapshots, next)) return;
    setRankingGraphSelection(next);
    const card = lineRefs.current[section];
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    card?.scrollIntoView({behavior: reducedMotion ? 'auto' : 'smooth', block:'start'});
    const points = card?.querySelectorAll<HTMLButtonElement>('.live-trend-point');
    Array.from(points ?? []).find(button => button.dataset.repTopId === vehicle.rep_top_id)?.focus({preventScroll:true});
  }
  const hasError = sections.some(section => errors[section]);
  return <main className="content live-page">
    <div className="live-page-head">
      <div><span className="live-eyebrow"><Activity size={15} aria-hidden="true"/> CNC MONITORING</span>
        <h1>Live Defect Monitoring</h1>
        <p>ติดตามผล Defect ตามเบอร์รถ 30 เบอร์ล่าสุด · {sections.map(section => section.toUpperCase()).join(' / ')} · รวมทุก Model</p>
      </div>
      <div className="live-refresh-status">
        <span><span aria-hidden="true" className={hasError ? 'live-status-dot is-error' : lastFetched ? 'live-status-dot' : 'live-status-dot is-pending'}/>{hasError ? 'บางไลน์โหลดข้อมูลไม่สำเร็จ' : lastFetched ? 'รีเฟรชทุก 15 วินาที' : 'กำลังเชื่อมต่อข้อมูล'}</span>
        <small>ดึงข้อมูลสำเร็จล่าสุด: {lastFetched ? new Date(lastFetched).toLocaleTimeString('th-TH',{hour12:false}) : '—'}</small>
        <button className="live-refresh-button" type="button" onClick={() => setRefreshTick(x => x + 1)}>
          <RefreshCw size={15} aria-hidden="true"/> รีเฟรช
        </button>
      </div>
    </div>
    <div className="live-ranking-layout">
      <DefectRanking snapshots={snapshots} section={rankingSection} sections={sections} loading={loading[rankingSection]} error={errors[rankingSection]}
        onSection={section => { setRankingSection(section); setRankingGraphSelection(null); }}
        onSerialSelect={navigateToRankingVehicle} selectedRanking={rankedItem ? rankingGraphSelection : null} />
    </div>
    <div className="live-lines-stacked">
      {sections.map(section => <LineCard key={section} section={section} snapshot={snapshots[section]}
        loading={loading[section]} error={errors[section]} lastSuccessfulFetch={lineFetched[section]}
        selectedId={displayItem?.section === section ? displayItem.vehicle.rep_top_id : undefined}
        rankingSelection={rankingGraphSelection?.section === section ? rankedItem : null}
        rankingExpired={rankingGraphSelection?.section === section && rankingSelectionExpired}
        cardRef={element => {lineRefs.current[section] = element;}}
        onSelect={vehicle => selectVehicle(section, vehicle)} />)}
      {!boomAvailable && <section className="live-panel live-boom-placeholder" aria-label="สถานะ BOOM">
        <div><span className="live-line-kicker">SECTION · 03</span><h2>BOOM</h2></div>
        <span><Database size={18} aria-hidden="true"/> Waiting for Data · รอยืนยันแหล่งข้อมูล BOOM</span>
        {errors.boom&&<span role="status">{errors.boom}</span>}
      </section>}
    </div>
    {selection && <VehicleDetailDrawer item={displayItem} missing={!selectedItem}
      position={position} onClose={closeDrawer} onOpenDetailed={() => { closeDrawer(); onOpenDetailed(); }} />}
    <footer className="live-data-note"><Clock3 size={14} aria-hidden="true"/>
      Snapshot จาก PostgreSQL ทุก 15 วินาที · เลือกเอกสารล่าสุดตามคู่ Model + Serial ก่อนตรวจความครบถ้วน · สูงสุด 30 เบอร์รถต่อไลน์
    </footer>
  </main>;
}
