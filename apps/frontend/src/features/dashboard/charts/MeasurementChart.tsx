import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import type { MeasurementItem, SectionId } from '../dashboard-types';
import { verifiedStdInterpretation } from '../../process-capability/distribution-math';
import { canPlotPrecisely } from './chart-precision';
import { chartNumber, chartTimestamp, formatChartTick, formatMeasurementValue, inspectionLabel } from './chart-display';
import { TablePagination, paginateRows } from './TablePagination';
import { buildOutlierRuns } from './outlier-segments';
import { useChartMotion } from './use-chart-motion';
import './charts.css';

const outcome = (item: MeasurementItem) => item.spec_issue ? 'ขอบเขตไม่ถูกต้อง' : item.outlier === null ? 'ไม่สามารถตัดสิน' : item.outlier ? 'Outlier' : 'อยู่ในขอบเขต';
type PointProps = { cx?: number; cy?: number; payload?: MeasurementItem };
type SerialTickProps = { x?: number; y?: number; index?: number; payload?: { value: string } };
type ValueTickProps = { payload?: { value: number; coordinate: number }; target: HTMLDivElement | null };

function SerialTick({ x, y, index = 0, payload }: SerialTickProps) {
 if (x === undefined || y === undefined || !payload) return null;
 return <text x={x} y={y + (index % 2 ? 30 : 13)} textAnchor="middle" className="measurement-serial-tick">
  {payload.value}
 </text>;
}

function ValueTick({ payload, target }: ValueTickProps) {
 if (!payload || !target) return null;
 // Use the grid coordinate while rendering the label outside the scroller.
 const value = formatChartTick(payload.value);
 return createPortal(<span className="measurement-value-tick" style={{ top: payload.coordinate }} title={value}>{value}</span>, target);
}

function MeasurementValue({ as: Cell, value, unit }: { as: 'td' | 'dd'; value: string | null; unit?: MeasurementItem['unit'] }) {
 const label = formatMeasurementValue(value) + (unit ? ' ' + unit : '');
 return <Cell title={value ? label : undefined}>{label}</Cell>;
}

export function MeasurementChart({ items, section }: { items: MeasurementItem[]; section?:SectionId }) {
 const [selectedId, setSelectedId] = useState<string | null>(null);
 const [page,setPage] = useState(1);
 const [valueAxis, setValueAxis] = useState<HTMLDivElement | null>(null);
 const animate = useChartMotion();
 const paged = paginateRows(items,page);
 function selectItem(id:string){
   setSelectedId(id);
   const index=items.findIndex(item=>item.rep_top_id===id);
   if(index>=0)setPage(Math.floor(index/15)+1);
 }
 const selected = items.find(item => item.rep_top_id === selectedId);
 const selectedInterpretation=section==='center'&&selected?verifiedStdInterpretation(selected.std_text??'',selected.std_interpretation,Number(selected.min),Number(selected.max)):null;
 const outlierRuns = useMemo(() => buildOutlierRuns(items), [items]);
 const data = useMemo(() => items.map((item, index) => ({
   ...item, actualPlot: chartNumber(item.actual),
   minPlot: item.spec_issue ? null : chartNumber(item.min),
   maxPlot: item.spec_issue ? null : chartNumber(item.max),
   ...Object.fromEntries(outlierRuns.map(run => [run.dataKey, run.values[index]])),
 })), [items, outlierRuns]);
 const units=new Set(items.map(item=>item.unit??null));
 const unit=units.size===1&&units.has('mm')?' (mm)':'';
 const canPlot = canPlotPrecisely(items.flatMap(item => [item.actual, item.min, item.max]).filter((value):value is string=>value!==null && Number.isFinite(Number(value))));
 // Alternating rows give each serial two point intervals of horizontal space.
 const labelWidth = items.reduce((width, {serial}) => Math.max(width, Array.from(serial).length * 8), 0);
 const labelPadding = Math.ceil(labelWidth / 2);
 const pointSpacing = Math.max(28, labelPadding + 6);
 const minPlotWidth = 29 + labelPadding * 2 + Math.max(1, items.length - 1) * pointSpacing;
 return <section className="chart-view measurement-view">
  <header className="chart-heading"><div><span className="chart-eyebrow">MEASUREMENT ANALYSIS</span><h2>Measurement Trend</h2><p>ค่าผลตรวจและขอบเขตของรถแต่ละคัน · STD แสดงเป็นข้อความ</p></div><span className="chart-context">{items.length} คัน</span></header>
  {items.some(item => item.spec_issue) && <p role="status" className="chart-notice">บางคันมีขอบเขตไม่ถูกต้อง (INVALID_BOUNDS) จึงไม่ตัดสินผล</p>}
  <div className="chart-legend" aria-label="คำอธิบายกราฟ"><span><i className="chart-key actual" />Actual</span><span><i className="chart-key min" />MIN</span><span><i className="chart-key max" />MAX</span><span><i className="chart-key outlier" />Outlier</span><span><i className="chart-key outlier-line" />ช่วงเส้นที่เชื่อม Outlier</span></div>
  <div className="measurement-layout"><div className="measurement-plot">
   {items.length === 0 ? <p className="chart-empty">ไม่มีข้อมูลผลตรวจ</p> : canPlot ? <><p className="plot-caption">ค่าผลตรวจ{unit} <span>· แสดงทศนิยม 3 ตำแหน่ง (คำนวณจากค่าเต็ม)</span></p><p className="plot-scroll-hint">เลื่อนกราฟด้านข้างเมื่อแสดงเบอร์รถไม่ครบ</p>
   <div className="measurement-graph">
    <div ref={setValueAxis} className="measurement-value-axis" role="group" aria-label={`แกน Y ค่าผลตรวจ${unit}`} />
    <div className="measurement-canvas" tabIndex={0} role="region" aria-label="กราฟค่าผลตรวจและขอบเขตตามเบอร์รถ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"><div className="measurement-canvas-inner" style={{ minWidth: minPlotWidth }}>
    <ResponsiveContainer width="100%" height="100%"><LineChart data={data} margin={{top:18,right:20,left:8,bottom:5}}><CartesianGrid stroke="#e7eef5" vertical={false}/>
     <XAxis dataKey="serial" type="category" interval={0} height={43} padding={{left:labelPadding,right:labelPadding}} tickLine={false} axisLine={{stroke:'#cbd8e5'}} tick={<SerialTick/>}/>
     <YAxis width={1} tickCount={5} tickFormatter={formatChartTick} tickLine={false} axisLine={false} tick={<ValueTick target={valueAxis}/>} domain={['auto','auto']}/>
     <Line type="linear" dataKey="minPlot" stroke="#8195ba" strokeWidth={1.8} strokeDasharray="7 5" dot={{r:2.5,fill:'#8195ba',strokeWidth:0}} activeDot={false} connectNulls={false} isAnimationActive={animate} animationDuration={650}/><Line type="linear" dataKey="maxPlot" stroke="#b28248" strokeWidth={1.8} strokeDasharray="3 4" dot={{r:2.5,fill:'#b28248',strokeWidth:0}} activeDot={false} connectNulls={false} isAnimationActive={animate} animationDuration={650}/>
     <Line type="linear" dataKey="actualPlot" connectNulls={false} stroke="#1763c7" strokeWidth={3} dot={false} activeDot={false} isAnimationActive={animate} animationDuration={750}/>
     {outlierRuns.map(run => <Line key={run.dataKey} type="linear" dataKey={run.dataKey} stroke="#c53e50" strokeWidth={4} strokeLinecap="round" dot={false} activeDot={false} connectNulls={false} isAnimationActive={animate} animationDuration={750}/>)}
     <Line type="linear" dataKey="actualPlot" stroke="transparent" strokeWidth={0} isAnimationActive={false} activeDot={false} dot={(props: PointProps) => { const {cx,cy,payload}=props; if (typeof cx !== 'number' || typeof cy !== 'number' || !Number.isFinite(cx) || !Number.isFinite(cy) || !payload) return <g/>; const isOutlier=payload.outlier === true && !payload.spec_issue; return <g key={payload.rep_top_id} role="button" tabIndex={0} aria-pressed={selectedId === payload.rep_top_id} aria-label={`เลือกดูรายละเอียด ${payload.serial} ${outcome(payload)}`} onClick={() => selectItem(payload.rep_top_id)} onKeyDown={(event) => { if(event.key === 'Enter' || event.key === ' ') {event.preventDefault(); selectItem(payload.rep_top_id);} }} className="chart-point">{isOutlier ? <path d={`M ${cx} ${cy-7} L ${cx+7} ${cy} L ${cx} ${cy+7} L ${cx-7} ${cy} Z`} fill="#c53e50" stroke="white" strokeWidth="2"/> : <circle cx={cx} cy={cy} r="5" fill="#1763c7" stroke="white" strokeWidth="2"/>}<circle cx={cx} cy={cy} r="12" fill="transparent"/></g>; }}/>
    </LineChart></ResponsiveContainer></div></div>
   </div><p className="axis-caption">เบอร์รถ (Serial)</p></> : <p role="status" className="chart-notice">ไม่สามารถแสดงกราฟได้อย่างแม่นยำ ดูค่าที่แสดงในตาราง</p>}
   </div><aside className="chart-detail" aria-live="polite"><span className="chart-eyebrow">SELECTED VEHICLE</span><h3>รายละเอียดที่เลือก</h3>{selected ? <><strong className="detail-serial">{selected.serial}</strong><p className="detail-time">ลำดับ {selected.ordinal} · {inspectionLabel(selected)}</p><span className={`chart-status ${selected.spec_issue || selected.outlier === null ? 'neutral' : selected.outlier ? 'negative' : ''}`}>{outcome(selected)}</span><dl><div><dt>Actual</dt><MeasurementValue as="dd" value={selected.actual} unit={selected.unit}/></div><div><dt>STD</dt><dd>{selected.std_text??'N/A'}</dd></div>{selectedInterpretation!==null&&selected.std_interpretation&&<div><dt>STD ตีความตาม Sec273</dt><dd title={selected.std_interpretation.evidence}>{selected.std_interpretation.derived} · Nominal {selected.std_interpretation.nominal}</dd></div>}<div><dt>MIN</dt><MeasurementValue as="dd" value={selected.min}/></div><div><dt>MAX</dt><MeasurementValue as="dd" value={selected.max}/></div></dl>{selectedInterpretation!==null&&selected.std_interpretation&&<p className="chart-notice">ค่า STD ที่ตีความได้ใช้หลักฐาน: {selected.std_interpretation.evidence}</p>}</> : <p className="detail-placeholder">เลือกจุดบนกราฟหรือแถวในตารางเพื่อดูรายละเอียด</p>}</aside></div>
  <div className="chart-table-heading"><div><h3>รายละเอียดผลตรวจ</h3><p>เลือกแถวเพื่อดูข้อมูลรถ</p></div><span>{items.length} รายการ</span></div><p className="chart-scroll-hint">เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด</p><div className="chart-table-wrap" tabIndex={0} aria-label="ตารางรายละเอียดผลตรวจ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"><table><thead><tr><th>ลำดับ</th><th>Serial</th><th>วันและเวลาตรวจ</th><th>เวลาลงทะเบียน</th><th>Actual</th><th>STD</th><th>MIN</th><th>MAX</th><th>ผล</th></tr></thead><tbody>{paged.items.map(item => <tr key={item.rep_top_id} className={selectedId === item.rep_top_id ? 'selected' : ''}><td>{item.ordinal}</td><td><button type="button" className="chart-row-button" aria-pressed={selectedId === item.rep_top_id} onClick={() => selectItem(item.rep_top_id)} aria-label={`เลือกดูรายละเอียด ${item.serial}`}>{item.serial}</button></td><td>{inspectionLabel(item)}</td><td><time dateTime={item.registered_at_local??undefined}>{chartTimestamp(item.registered_at_local)}</time></td><MeasurementValue as="td" value={item.actual} unit={item.unit}/><td>{item.std_text??'N/A'}</td><MeasurementValue as="td" value={item.min}/><MeasurementValue as="td" value={item.max}/><td><span className={`chart-status ${item.spec_issue || item.outlier === null ? 'neutral' : item.outlier ? 'negative' : ''}`}>{outcome(item)}</span></td></tr>)}</tbody></table></div>
  <TablePagination total={items.length} page={paged.page} onPageChange={setPage}/>
 </section>;
}
