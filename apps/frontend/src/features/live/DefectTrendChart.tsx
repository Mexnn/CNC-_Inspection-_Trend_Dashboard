import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import type { SectionId as Section } from '../dashboard/dashboard-types';
import type { LiveVehicle } from './live-types';
import './defect-trend-axes.css';

const BLOCK_SIZES = [30, 15, 10, 6, 4, 2, 1];
const MIN_COLUMN_WIDTH = 26;
const LANES = ['ng', 'ok'] as const;
const STATUS = {
  ng: { label: 'NG', text: 'พบ Defect', symbol: '×' },
  ok: { label: 'OK', text: 'ปกติ', symbol: '✓' },
};
type ConfirmedVehicle = LiveVehicle & { status: keyof typeof STATUS };

/** An invalid specification is never a valid OK (0) or a confirmed NG (1). */
export function defectValue(status: LiveVehicle['status']): 0 | 1 | null {
  return status === 'ng' ? 1 : status === 'ok' ? 0 : null;
}

export function DefectTrendChart({ section, vehicles, snapshotCount = vehicles.length, selectedId, rankingHighlightedId, rankingPointLabel, onSelect }: {
  section: Section;
  vehicles: readonly LiveVehicle[];
  snapshotCount?: number;
  selectedId?: string;
  rankingHighlightedId?: string;
  rankingPointLabel?: string;
  onSelect: (vehicle: LiveVehicle) => void;
}) {
  const confirmed = vehicles.filter((vehicle): vehicle is ConfirmedVehicle => vehicle.status === 'ok' || vehicle.status === 'ng');
  const hasResults = confirmed.length > 0;
  const okCount = confirmed.filter(vehicle => vehicle.status === 'ok').length;
  const rankingFocused = confirmed.some(vehicle => vehicle.rep_top_id === rankingHighlightedId);
  const frame = useRef<HTMLDivElement>(null);
  const [blockSize, setBlockSize] = useState(6);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const room = width - parseFloat(style.getPropertyValue('--live-status-label-width'));
      setBlockSize(BLOCK_SIZES.find(size => size * MIN_COLUMN_WIDTH <= room) ?? 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasResults]);

  // Keep the buttons in one grid so changing block positions preserves keyboard focus.
  const blockCount = Math.ceil(confirmed.length / blockSize);
  const tracks = 'var(--live-status-lane-height) var(--live-status-lane-height) auto';
  const blockRows = `${tracks}${` 14px ${tracks}`.repeat(Math.max(0, blockCount - 1))}`;

  return <div className={`live-trend-wrap${rankingFocused ? ' is-ranking-focused' : ''}`}>
    <div className="live-trend-intro">
      <strong>Defect Monitoring · ผลตรวจตามเบอร์รถ</strong>
      <div className="live-trend-counts">
        <span className="live-trend-ok-text">OK {okCount} คัน</span>
        <span className="live-trend-ng-text">NG {confirmed.length - okCount} คัน</span>
        {confirmed.length !== snapshotCount && <span>แสดง {confirmed.length} เบอร์รถ</span>}
      </div>
    </div>
    {hasResults ? <div ref={frame} className="live-trend-frame" role="group"
      aria-label={`${section.toUpperCase()} ผลตรวจตามเบอร์รถ`}
      style={{
        gridTemplateColumns: `var(--live-status-label-width) repeat(${Math.min(blockSize, confirmed.length)}, minmax(0, 1fr))`,
        gridTemplateRows: blockRows,
      }}>
      {Array.from({length: blockCount}, (_, block) => <Fragment key={block}>
        {block > 0 && <div className="live-trend-divider" style={{gridRow: block * 4}} aria-hidden="true" />}
        {LANES.map((status, lane) => {
          const gridRow = block * 4 + lane + 1;
          return <Fragment key={status}>
            <div className={`live-trend-lane is-${status}`} style={{gridRow}} aria-hidden="true" />
            <span className={`live-trend-lane-label live-trend-${status}-text`} style={{gridRow}}>{STATUS[status].label}</span>
          </Fragment>;
        })}
      </Fragment>)}
      {confirmed.map((vehicle, index) => {
        const {status} = vehicle;
        const {label, text, symbol} = STATUS[status];
        const firstRow = Math.floor(index / blockSize) * 4 + 1;
        const gridColumn = index % blockSize + 2;
        const selected = selectedId === vehicle.rep_top_id;
        const ranked = rankingHighlightedId === vehicle.rep_top_id;
        const rankClass = ranked ? ' is-rank-highlighted' : '';

        return <Fragment key={vehicle.rep_top_id}>
          <button type="button" data-rep-top-id={vehicle.rep_top_id}
            className={`live-trend-point is-${status}${selected ? ' is-selected' : ''}${rankClass}`}
            style={{gridColumn, gridRow: firstRow + LANES.indexOf(status)}}
            aria-label={`${section.toUpperCase()} เบอร์รถ ${vehicle.serial}: ${label} ${text}${ranked && rankingPointLabel ? ` เลือกจาก Ranking จุดตรวจ ${rankingPointLabel}` : ''}`}
            aria-current={ranked ? 'true' : undefined}
            aria-pressed={selected}
            title={`${vehicle.serial} · ${vehicle.model} · ${label}`}
            onClick={() => onSelect(vehicle)}>
            <span className={`live-trend-symbol is-${status}`} aria-hidden="true">{symbol}</span>
          </button>
          <span className={`live-trend-serial${rankClass}`} style={{gridColumn, gridRow: firstRow + LANES.length}}
            title={vehicle.serial}>{vehicle.serial}</span>
        </Fragment>;
      })}
    </div> : <p className="live-trend-empty">ไม่มีผลตรวจ OK/NG ในรอบนี้</p>}
    <div className="live-trend-legend">
      <span><i className="live-trend-symbol is-ok" aria-hidden="true">✓</i>OK = ปกติ</span>
      <span><i className="live-trend-symbol is-ng" aria-hidden="true">×</i>NG = พบ Defect</span>
      <small>เบอร์รถ (Serial) · เก่า → ใหม่ · กดสัญลักษณ์เพื่อดูรายละเอียด</small>
    </div>
  </div>;
}
