import type { LiveVehicle } from './live-types';
import './defect-trend-axes.css';

import type { SectionId as Section } from '../dashboard/dashboard-types';

const PLOT_TOP = 22;
const PLOT_BOTTOM = 118;
const INVALID_Y = 9;
const GRAPH_HEIGHT = 138;
const PLOT_WIDTH = 1000;

/** An invalid specification is never a valid OK (0) or a confirmed NG (1). */
export function defectValue(status: LiveVehicle['status']): 0 | 1 | null {
  return status === 'ng' ? 1 : status === 'ok' ? 0 : null;
}

function yPosition(status: LiveVehicle['status']): number {
  const result = defectValue(status);
  return result === null ? INVALID_Y : result === 1 ? PLOT_TOP : PLOT_BOTTOM;
}

function xFraction(index: number, count: number): number {
  return count <= 1 ? 0.5 : index / (count - 1);
}

export function DefectTrendChart({ section, vehicles, selectedId, rankingHighlightedId, rankingPointLabel, onSelect }: {
  section: Section;
  vehicles: readonly LiveVehicle[];
  selectedId?: string;
  rankingHighlightedId?: string;
  rankingPointLabel?: string;
  onSelect: (vehicle: LiveVehicle) => void;
}) {
  return <div className={`live-trend-wrap${rankingHighlightedId && vehicles.some(vehicle => vehicle.rep_top_id === rankingHighlightedId) ? ' is-ranking-focused' : ''}`}>
    <div className="live-trend-intro">
      <strong>Defect Monitoring · ผลตรวจตามเบอร์รถ</strong>
      <span><b className="live-trend-axis-title">แกน Y · สถานะ</b> แกน Y: 0 ปกติ / 1 พบ Defect</span>
    </div>
    <div className="live-trend-frame" role="group"
      aria-label={`${section.toUpperCase()} กราฟผลตรวจ 30 เบอร์รถล่าสุด แสดงครบในกรอบเดียว`}>
      <div className="live-trend-y-labels" aria-hidden="true" style={{height: GRAPH_HEIGHT}}>
        <span style={{top: PLOT_TOP}}>1</span>
        <span style={{top: PLOT_BOTTOM}}>0</span>
      </div>
      <div className="live-trend-body">
        <div className="live-trend-graph" style={{height: GRAPH_HEIGHT}}>
          <svg className="live-trend-svg" width="100%" height={GRAPH_HEIGHT}
            viewBox={`0 0 ${PLOT_WIDTH} ${GRAPH_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
            <line className="live-trend-guide" x1="0" y1={PLOT_TOP} x2={PLOT_WIDTH} y2={PLOT_TOP}/>
            <line className="live-trend-y-axis" x1="0" y1={PLOT_TOP} x2="0" y2={PLOT_BOTTOM}/>
            <line className="live-trend-axis" x1="0" y1={PLOT_BOTTOM} x2={PLOT_WIDTH} y2={PLOT_BOTTOM}/>
            {vehicles.slice(1).map((vehicle, index) => {
              const previous = vehicles[index];
              if (defectValue(previous.status) === null || defectValue(vehicle.status) === null) return null;
              return <line key={`edge-${previous.rep_top_id}-${vehicle.rep_top_id}`}
                className={`live-trend-edge ${previous.status === 'ng' || vehicle.status === 'ng' ? 'is-ng' : 'is-ok'}`}
                x1={xFraction(index, vehicles.length) * PLOT_WIDTH} y1={yPosition(previous.status)}
                x2={xFraction(index + 1, vehicles.length) * PLOT_WIDTH} y2={yPosition(vehicle.status)}/>;
            })}
          </svg>
          {vehicles.map((vehicle, index) => {
            const value = defectValue(vehicle.status);
            const ranked = rankingHighlightedId === vehicle.rep_top_id;
            return <button key={vehicle.rep_top_id} type="button"
              data-rep-top-id={vehicle.rep_top_id}
              className={`live-trend-point is-${vehicle.status}${selectedId === vehicle.rep_top_id ? ' is-selected' : ''}${ranked ? ' is-rank-highlighted' : ''}`}
              style={{left: `${xFraction(index, vehicles.length) * 100}%`, top: yPosition(vehicle.status)}}
              aria-label={`${section.toUpperCase()} เบอร์รถ ${vehicle.serial}: ${value === 1 ? '1 พบ Defect' : value === 0 ? '0 ปกติ' : 'ข้อมูลการตรวจผิดปกติ'}${ranked && rankingPointLabel ? ` เลือกจาก Ranking จุดตรวจ ${rankingPointLabel}` : ''}`}
              aria-current={ranked ? 'true' : undefined}
              aria-pressed={selectedId === vehicle.rep_top_id}
              title={`${vehicle.serial} · ${vehicle.model} · ${value === 1 ? 'NG' : value === 0 ? 'OK' : 'ข้อมูลการตรวจผิดปกติ'}`}
              onClick={() => onSelect(vehicle)}>
              {value === null && <span aria-hidden="true">!</span>}
            </button>;
          })}
        </div>
        <div className="live-trend-x-labels" aria-label="แกน X เบอร์รถ (Serial)">
          {vehicles.map((vehicle, index) =>
            <span className={`live-trend-serial${rankingHighlightedId === vehicle.rep_top_id ? ' is-rank-highlighted' : ''}`} key={vehicle.rep_top_id}
              style={{left: `${xFraction(index, vehicles.length) * 100}%`}}
              title={vehicle.serial}>{vehicle.serial}</span>)}
        </div>
      </div>
    </div>
    <div className="live-trend-legend">
      <span><i className="live-legend-dot is-ok"/>0 = ปกติ (OK)</span>
      <span><i className="live-legend-dot is-ng"/>1 = พบ Defect (NG)</span>
      {vehicles.some(vehicle => vehicle.status === 'unknown') &&
        <span><i className="live-legend-dot is-unknown"/>! = ข้อมูลการตรวจผิดปกติ (ไม่ใช่ 0/1)</span>}
      <small>แกน X · เบอร์รถ (Serial) · เก่า → ใหม่ · กดจุดเพื่อดูรายละเอียด</small>
    </div>
  </div>;
}
