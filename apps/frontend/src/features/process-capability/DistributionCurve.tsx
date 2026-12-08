import { analyzeDistribution } from './distribution-math';
import type { DistributionAnalysis } from './distribution-math';
import type { DistributionVehicle, MeasurementSample } from './distribution-types';

const width = 470;
const height = 208;
const left = 34;
const right = 436;
const top = 18;
const baseline = 168;
const numberFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 15, useGrouping: false });
const percentFormat = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 1 });
const sourceValue = (value: string) => value.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');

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
    { key: 'MIN', position: 0, value: plot.min },
    { key: 'MAX', position: plot.width, value: plot.max },
  ] as const;
  const ticks = [start, start + (end - start) / 2, end];
  const points = plot.kind === 'density' ? plot.points : [];
  const peak = Math.max(...points.map(({ y }) => y));
  const path = points.map(({ x, y }, i) =>
    `${i ? 'L' : 'M'}${px(x).toFixed(4)} ${(baseline - y / peak * (baseline - top - 5)).toFixed(4)}`,
  ).join(' ');
  const description = plot.kind === 'density' ? 'ความหนาแน่นเชิงพรรณนา' : `ค่าที่วัดได้ ${plot.value}`;

  return <figure className="pc-density-figure">
    <figcaption>
      <span>{plot.kind === 'density' ? 'ความหนาแน่นเชิงพรรณนา' :
        `ค่าที่วัดได้ ${plot.value} mm${count > 1 ? ' เท่ากันทุกคัน' : ''}`}</span>
      <span className="pc-guide-key">
        {guides.map(({ key, value }) => <span key={key} data-ref={key}>{key} {sourceValue(value)} mm</span>)}
      </span>
    </figcaption>
    <svg className="curve pc-density" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${description} ${label}, MIN ${plot.min}, MAX ${plot.max} mm, N ${count}`}
      data-chart-mode={plot.kind} data-actual-count={count}>
      <line className="pc-axis-line" x1={left} x2={right} y1={baseline} y2={baseline}/>
      {guides.map(({ key, position, value }) => <line key={key} className="pc-spec-line" data-ref={key}
        data-value={value} x1={px(position)} x2={px(position)} y1={top} y2={baseline}/>)}
      {ticks.map((tick, i) => <g key={i} className="pc-axis-tick">
        <line x1={px(tick)} x2={px(tick)} y1={baseline} y2={baseline + 5}/>
        <text x={px(tick)} y={baseline + 23} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>
          {numberFormat.format(plot.origin + tick)}{i === 2 ? ' mm' : ''}
        </text>
      </g>)}
      {plot.kind === 'point'
        ? <circle className="pc-density-point" cx={px(plot.x)} cy={baseline} r={4}/>
        : <path className="pc-density-path" d={path}/>}
    </svg>
  </figure>;
}

export function DistributionCurve({ label, samples, cohort }: {
  label: string;
  samples: readonly MeasurementSample[];
  cohort: readonly DistributionVehicle[];
}) {
  const analysis = analyzeDistribution(samples, cohort);
  const { counts, quality, valid, selected, complete, direction, issue, contradictions, unverifiedUnits, plot } = analysis;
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
    {unverifiedUnits > 0 && <p className="pc-analysis-note">ยืนยันหน่วยวัดจากต้นทางไม่ได้ {unverifiedUnits} คัน</p>}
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
