import { analyzeDistribution, densityMargin, formatMeasurement } from './distribution-math';
import type { DistributionAnalysis } from './distribution-math';
import { smoothDensityPath } from './distribution-path';
import type { DistributionVehicle, MeasurementSample } from './distribution-types';

const width = 470;
const height = 172;
const minGuide = 46;
const maxGuide = width - minGuide;
const baseline = 134;
const peakY = 36;
const px = (position: number) => minGuide + position * (maxGuide - minGuide);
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
};
const categories = [
  ['minSide', 'ช่วงใกล้ MIN'],
  ['middle', 'ช่วงกลาง'],
  ['maxSide', 'ช่วงใกล้ MAX'],
  ['belowMin', 'ต่ำกว่า MIN (NG)'],
  ['aboveMax', 'สูงกว่า MAX (NG)'],
] as const;

function DirectionPlot({ specification, plot, label, count }: {
  specification: NonNullable<DistributionAnalysis['specification']>;
  label: string;
  count: number;
  plot: NonNullable<DistributionAnalysis['plot']>;
}) {
  const min = formatMeasurement(specification.min);
  const max = formatMeasurement(specification.max);
  const guides = [
    { key: 'MIN', x: minGuide, value: min },
    { key: 'MAX', x: maxGuide, value: max },
  ];
  const description = 'ความหนาแน่นเชิงพรรณนาจากค่าตรวจวัดจริง';
  const points = plot.kind === 'density' ? plot.points : [];
  const path = smoothDensityPath(points.map(({ x, y }) => ({ x: px(x), y: baseline - y * (baseline - peakY) })));
  const area = path ? `${path} L${px(points[points.length - 1].x)} ${baseline} H${px(points[0].x)} Z` : '';
  const pointVisible = plot.kind === 'point' && plot.position >= -densityMargin && plot.position <= 1 + densityMargin;

  return <figure className="pc-direction-figure">
    <figcaption>{description} · mm</figcaption>
    <svg className="pc-direction-chart" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${description} ${label}, MIN ${min}, MAX ${max} mm, N ${count}`}
      data-chart-mode={plot.kind} data-offscreen-left={plot.outsideLeft} data-offscreen-right={plot.outsideRight}>
      {area && <path className="pc-direction-area" d={area}/>}
      {guides.map(({ key, x, value }) => <g key={key} className="pc-plot-guide">
        <line className="pc-spec-line" data-ref={key} x1={x} x2={x} y1={30} y2={baseline}/>
        <text className="pc-guide-label" x={x} y={22} textAnchor="middle">{key}</text>
        <text className="pc-spec-value" x={x} y={baseline + 24} textAnchor="middle">{value}</text>
      </g>)}
      {path && <path className="pc-direction-wave" d={path}/>}
      {pointVisible && plot.kind === 'point' && <circle className="pc-density-point" cx={px(plot.position)} cy={baseline} r={4.5}/>}
      <line className="pc-axis-line" x1={8} x2={width - 8} y1={baseline} y2={baseline}/>
    </svg>
    {plot.kind === 'point' && <p className="pc-scale-note">
      {count === 1 ? 'มีค่าตรวจวัดเพียง 1 ค่า' : 'ค่าตรวจวัดเท่ากันทุกคัน'} · ไม่มีความกระจายให้สร้างคลื่น
    </p>}
    {plot.kind === 'unavailable' && <p className="pc-scale-note">ความละเอียดของค่าชุดนี้เกินช่วงที่กราฟรองรับ · ผลวิเคราะห์ยังคงเดิม</p>}
    {(plot.outsideLeft > 0 || plot.outsideRight > 0) && <p className="pc-scale-note" role="status">
      นอกพื้นที่กราฟที่ล็อกไว้: ซ้าย {plot.outsideLeft} คัน · ขวา {plot.outsideRight} คัน (รวมในผลวิเคราะห์แล้ว)
    </p>}
    {min === max && <p className="pc-scale-note">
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
  const { counts, quality, valid, selected, complete, direction, issue, contradictions, specification, plot } = analysis;
  return <article className="chart-card" data-axis={label} data-direction={complete && direction?.leader !== 'tie' ? direction?.leader : undefined}>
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
    {specification && direction && plot && <DirectionPlot specification={specification} plot={plot} label={label} count={valid}/>}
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
