import { analyzeDistribution, formatMeasurement } from './distribution-math';
import type { DistributionAnalysis } from './distribution-math';
import type { DistributionVehicle, MeasurementSample } from './distribution-types';

const width = 470;
const height = 242;
const left = 34;
const right = 436;
const top = 40;
const baseline = 182;
const percentFormat = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 1 });

const labels = {
  min: 'เอนเอียงทาง MIN',
  middle: 'กระจายอยู่ช่วงกลาง',
  max: 'เอนเอียงทาง MAX',
  tie: 'ไม่พบฝั่งเด่นชัด',
};
const issues = {
  cohort: 'ยืนยันชุดรถกับข้อมูลจุดตรวจไม่ได้',
  mixed: 'รถชุดนี้มี MIN/MAX หรือหน่วยต่างกัน จึงสรุปการกระจายร่วมกันไม่ได้',
  empty: 'ไม่มีข้อมูลที่ยืนยันค่า หน่วย และผลตรวจสำหรับแบ่งช่วงได้',
  plot: 'ความละเอียดของค่าชุดนี้เกินช่วงที่กราฟรองรับ',
};
const categories = [
  ['minSide', 'ช่วงใกล้ MIN'],
  ['middle', 'ช่วงกลาง'],
  ['maxSide', 'ช่วงใกล้ MAX'],
  ['belowMin', 'ต่ำกว่า MIN (NG)'],
  ['aboveMax', 'สูงกว่า MAX (NG)'],
] as const;

function DensityPlot({ plot, label, count }: {
  plot: NonNullable<DistributionAnalysis['plot']>;
  label: string;
  count: number;
}) {
  const [start, end] = plot.domain;
  const px = (offset: number) => left + (offset - start) / (end - start) * (right - left);
  const guides = [
    { key: 'MIN', position: 0, value: formatMeasurement(plot.min) },
    { key: 'MAX', position: plot.width, value: formatMeasurement(plot.max) },
  ] as const;
  const [firstGuide, lastGuide] = guides;
  const staggerGuides = px(plot.width) - px(0) < 68;
  const middle = start + (end - start) / 2;
  const ticks = [
    { offset: start, anchor: 'start' },
    { offset: middle, anchor: 'middle' },
    { offset: end, anchor: 'end' },
  ] as const;
  const [firstTick, middleTick, lastTick] = ticks.map(tick =>
    ({ ...tick, value: formatMeasurement(plot.origin + tick.offset) }));
  const axisTicks = firstTick.value === lastTick.value ? [middleTick]
    : middleTick.value === firstTick.value || middleTick.value === lastTick.value ? [firstTick, lastTick]
    : [firstTick, middleTick, lastTick];

  const points = plot.kind === 'density' ? plot.points : [];
  const peak = Math.max(...points.map(({ y }) => y));
  const path = points.map(({ x, y }, i) =>
    `${i ? 'L' : 'M'}${px(x).toFixed(4)} ${(baseline - y / peak * (baseline - top - 8)).toFixed(4)}`,
  ).join(' ');
  const area = path ? `${path} L${px(points[points.length - 1].x)} ${baseline} H${px(points[0].x)} Z` : '';
  const description = plot.kind === 'density' ? 'ความหนาแน่นเชิงพรรณนา' : `ค่าที่วัดได้ ${formatMeasurement(plot.value)} mm`;

  return <figure className="pc-density-figure">
    <figcaption>
      <span>{description}{plot.kind === 'point' && count > 1 && ' เท่ากันทุกคัน'}</span>
      <span className="pc-guide-key">
        {guides.map(({ key, value }) => <span key={key} data-ref={key}>{key} {value} mm</span>)}
      </span>
    </figcaption>
    <svg className="curve pc-density" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${description} ${label}, MIN ${firstGuide.value}, MAX ${lastGuide.value} mm, N ${count}`}
      data-chart-mode={plot.kind} data-actual-count={count}>
      {area && <path className="pc-density-area" d={area}/>}
      {guides.map(({ key, position }, index) => {
        const x = px(position);
        const labelY = staggerGuides && index === 1 ? 42 : 21;
        return <g key={key} className="pc-plot-guide">
          <line className="pc-spec-line" data-ref={key} x1={x} x2={x} y1={labelY + 6} y2={baseline}/>
          <text x={x} y={labelY} textAnchor="middle">{key}</text>
        </g>;
      })}
      {plot.kind === 'density' && <path className="pc-density-path" d={path}/>}
      <path className="pc-axis-line" d={`M${left} ${baseline} H${right + 12} m-5 -4 5 4 -5 4`}/>
      {axisTicks.map(({ offset, anchor, value }) => <g key={anchor} className="pc-axis-tick">
        <line x1={px(offset)} x2={px(offset)} y1={baseline} y2={baseline + 5}/>
        <text x={px(offset)} y={baseline + 23} textAnchor={anchor}>{value}</text>
      </g>)}
      {plot.kind === 'point' && <circle className="pc-density-point" cx={px(plot.x)} cy={baseline} r={4.5}/>}
      <text className="pc-axis-label" x={(left + right) / 2} y={height - 12} textAnchor="middle">ค่าตรวจวัด (mm)</text>
    </svg>
    {firstGuide.value === lastGuide.value && <p className="pc-scale-note">
      MIN และ MAX ปัดได้ค่าเดียวกันที่ 3 ตำแหน่ง
    </p>}
  </figure>;
}

export function DistributionCurve({ label, samples, cohort }: {
  label: string;
  samples: readonly MeasurementSample[];
  cohort: readonly DistributionVehicle[];
}) {
  const analysis = analyzeDistribution(samples, cohort);
  const { counts, quality, valid, selected, complete, direction, issue, contradictions, plot } = analysis;
  return <article className="chart-card" data-axis={label} data-direction={complete ? direction?.leader : undefined}>
    <div className="chart-header"><div>
      <h3>กราฟการกระจาย — {label}</h3>
      <p>
        รถที่เลือก {selected}/30 คัน · ใช้วิเคราะห์ {valid}/30 คัน
        {!complete && ' · ข้อมูลไม่ครบ'}
      </p>
    </div></div>
    {direction && <p className="pc-direction">
      <strong>{complete ? '' : 'ผลเบื้องต้น · '}{labels[direction.leader]}</strong>
      <span>MIN {direction.min}/{valid} · กลาง {direction.middle}/{valid} · MAX {direction.max}/{valid} คัน</span>
    </p>}
    {issue && <p className="pc-analysis-note" role="status">{issues[issue]}</p>}
    {plot && <DensityPlot label={label} count={valid} plot={plot}/>}
    {valid > 0 && <>
      <p className="pc-count-caption">สัดส่วนจากรถที่ใช้วิเคราะห์ {valid} คัน</p>
      <dl className="pc-zone-counts">
        {categories.map(([key, name]) => <div key={key} data-category={key}>
          <dt>{name}</dt>
          <dd data-count={counts[key]}>{counts[key]} คัน <span>({percentFormat.format(counts[key] / valid)})</span></dd>
        </div>)}
      </dl>
    </>}
    <p className="pc-quality">
      ผลตรวจจาก SQL · OK {quality.ok} · NG {quality.ng}
      {quality.unknown > 0 && ` · ยืนยันผลตรวจไม่ได้ ${quality.unknown}`}
      {counts.unavailable > 0 && ` · ใช้วิเคราะห์ไม่ได้ ${counts.unavailable} คัน`}
    </p>
    {contradictions > 0 && <p className="pc-analysis-note" role="status">
      Actual เทียบ MIN/MAX ขัดกับผลตรวจจาก SQL {contradictions} คัน
    </p>}
  </article>;
}
