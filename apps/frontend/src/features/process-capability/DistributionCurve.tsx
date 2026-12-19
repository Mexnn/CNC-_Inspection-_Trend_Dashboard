import { analyzeDistribution, formatMeasurement, minimumDistributionVehicles } from './distribution-math';
import type { DistributionAnalysis } from './distribution-math';
import type { DistributionVehicle, MeasurementSample, SpecificationReference } from './distribution-types';

const width = 440;
const height = 196;
const minGuide = 70;
const maxGuide = width - minGuide;
const baseline = 158;
// The mountain is a direction symbol, never a measurement or density curve.
const third = (maxGuide - minGuide) / 3;
const anchors = { min: minGuide + third / 2, middle: width / 2, max: maxGuide - third / 2 };
const mountain = 'M-112 158 C-83 158 -69 150 -51 123 C-33 96 -22 44 0 44 C22 44 33 96 51 123 C69 150 83 158 112 158';
const percentFormat = new Intl.NumberFormat('th-TH', { style: 'percent', maximumFractionDigits: 1 });

const labels = {
  min: 'เอนเอียงทาง MIN',
  middle: 'กระจายอยู่ช่วงกลาง',
  max: 'เอนเอียงทาง MAX',
  tie: 'ไม่พบฝั่งเด่นชัด',
};
const meanings = {
  min: 'ค่อนไปทางต่ำกว่ามาตรฐาน',
  middle: 'อยู่ใกล้ช่วงกลางของมาตรฐาน',
  max: 'ค่อนไปทางสูงกว่ามาตรฐาน',
};
const issues = {
  cohort: 'ยืนยันชุดรถกับข้อมูลจุดตรวจไม่ได้',
  mixed: 'รถชุดนี้มี MIN/MAX หรือหน่วยต่างกัน จึงสรุปการกระจายร่วมกันไม่ได้',
  empty: 'ไม่มีข้อมูลที่ยืนยันค่า หน่วย และผลตรวจสำหรับแบ่งช่วงได้',
  insufficient: `ต้องมีข้อมูลที่ใช้ได้อย่างน้อย ${minimumDistributionVehicles} คันเพื่อสร้างกราฟ`,
};
const categories = [
  ['minSide', 'ช่วงใกล้ MIN'],
  ['middle', 'ช่วงกลาง'],
  ['maxSide', 'ช่วงใกล้ MAX'],
] as const;

function DirectionPlot({ specification, leader, label, count }: {
  specification: NonNullable<DistributionAnalysis['specification']>;
  label: string;
  count: number;
  leader: NonNullable<DistributionAnalysis['direction']>['leader'];
}) {
  const min = formatMeasurement(specification.min);
  const max = formatMeasurement(specification.max);
  const guides = [
    { key: 'MIN', x: minGuide, value: min },
    { key: 'MAX', x: maxGuide, value: max },
  ];
  const description = 'กราฟแสดงทิศทางการกระจาย (เชิงสัญลักษณ์)';
  const translation = leader === 'tie' ? null : `translate(${anchors[leader]} 0)`;

  return <figure className="pc-direction-figure">
    <figcaption>{description} · mm</figcaption>
    <svg className="pc-direction-chart" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${description} ${label}, MIN ${min}, MAX ${max} mm, N ${count}`}
      data-chart-mode="symbolic">
      {translation && <path className="pc-direction-area" d={`${mountain} Z`} transform={translation}/>}
      {guides.map(({ key, x, value }) => <g key={key} className="pc-plot-guide">
        <line className="pc-spec-line" data-ref={key} x1={x} x2={x} y1={30} y2={baseline}/>
        <text className="pc-guide-label" x={x} y={22} textAnchor="middle">{key}</text>
        <text className="pc-spec-value" x={x} y={184} textAnchor="middle">{value}</text>
      </g>)}
      {translation && <path className="pc-direction-wave" d={mountain} transform={translation}/>}
      <line className="pc-axis-line" x1={8} x2={width - 8} y1={baseline} y2={baseline}/>
    </svg>
    {leader === 'tie' && <p className="pc-scale-note">ไม่พบฝั่งเด่นชัด จึงไม่แสดงรูปคลื่น</p>}
    {min === max && <p className="pc-scale-note">
      MIN และ MAX ปัดได้ค่าเดียวกันที่ 3 ตำแหน่ง
    </p>}
  </figure>;
}

export function DistributionCurve({ label, samples, cohort, reference, unlimited=false }: {
  unlimited?: boolean;
  label: string;
  samples: readonly MeasurementSample[];
  cohort: readonly DistributionVehicle[];
  reference?: SpecificationReference;
}) {
  const reportIds = reference ? new Set(samples.map(sample => sample.reportId)) : null;
  const analysis = analyzeDistribution(samples, reportIds ? cohort.filter(vehicle => reportIds.has(vehicle.reportId)) : cohort, unlimited);
  const { counts, quality, valid, selected, complete, direction, issue, contradictions, specification } = analysis;
  const missingSpec = reference && (reference.min === null || reference.max === null);
  return <article className="chart-card" data-axis={label} data-direction={complete && direction?.leader !== 'tie' ? direction?.leader : undefined}>
    <div className="chart-header"><div>
      <h3>กราฟการกระจาย — {label}</h3>
      <p>
        รถที่เลือก {selected}{!unlimited&&'/30'} คัน · ข้อมูลที่ใช้ได้ {valid}{!unlimited&&'/30'} คัน
        {counts.unavailable > 0 && ' · ข้อมูลไม่ครบ'}
      </p>
      {reference && <p>Check Sheet อ้างอิง #{reference.reportId}
        {reference.min !== null && reference.max !== null && !direction &&
          ` · MIN ${formatMeasurement(reference.min)} · MAX ${formatMeasurement(reference.max)} มม.`}
        {reference.excludedOlder > 0 && ` · ตัด Check Sheet ชุดเก่าออก ${reference.excludedOlder} คัน`}
      </p>}
    </div></div>
    {direction && <div className="pc-direction">
      <strong>{complete ? '' : 'ผลเบื้องต้น · '}{labels[direction.leader]}</strong>
      {direction.leader !== 'tie' && <span className="pc-direction-meaning"> ({meanings[direction.leader]})</span>}
    </div>}
    {missingSpec ? <p className="pc-analysis-note" role="status">ยืนยัน MIN/MAX จาก Check Sheet ล่าสุดของจุดนี้ไม่ได้</p>
      : issue && <p className="pc-analysis-note" role="status">{issues[issue]}</p>}
    {specification && direction && <DirectionPlot specification={specification} leader={direction.leader} label={label} count={valid}/>}
    {direction && <>
      <p className="pc-count-caption">สัดส่วนภายในช่วงมาตรฐาน · จากรถที่ใช้วิเคราะห์ {valid} คัน</p>
      <dl className="pc-zone-counts">
        {categories.map(([key, name]) => <div key={key} data-category={key}>
          <dt>{name}</dt>
          <dd data-count={counts[key]}>{counts[key]} คัน <span>({percentFormat.format(counts[key] / valid)})</span></dd>
        </div>)}
      </dl>
      {(counts.belowMin > 0 || counts.aboveMax > 0) && <p className="pc-count-caption">
        สัดส่วนที่แสดงอาจรวมไม่ถึง 100% เพราะแสดงเฉพาะค่าภายในช่วงมาตรฐาน
      </p>}
    </>}
    <p className="pc-quality">
      ผลตรวจจาก Check Sheet
      {quality.unknown > 0 && ` · ยืนยันผลตรวจไม่ได้ ${quality.unknown}`}
      {counts.unavailable > 0 && ` · ใช้วิเคราะห์ไม่ได้ ${counts.unavailable} คัน`}
    </p>
    {contradictions > 0 && <p className="pc-analysis-note" role="status">
      Actual เทียบ MIN/MAX ขัดกับผลตรวจจาก SQL {contradictions} คัน
    </p>}
  </article>;
}
