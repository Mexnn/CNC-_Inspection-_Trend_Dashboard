import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import type { MeasurementItem } from './dashboard-types';
import { canPlotPrecisely } from './chart-precision';
import { thaiLocalTimestamp } from './DashboardFilters';
export function MeasurementChart({items}:{items:MeasurementItem[]}) {
 const data=items.map(item=>({...item,actualPlot:Number(item.actual),outlierPlot:item.outlier === true ? Number(item.actual) : null,minPlot:item.spec_issue ? null : Number(item.min),maxPlot:item.spec_issue ? null : Number(item.max)}));
 const canPlot=canPlotPrecisely(items.flatMap(item=>[item.actual,item.min,item.max]));
 return <><h2>Measurement Trend</h2><p className="muted">ค่าผลตรวจและขอบเขตของรถแต่ละคัน • STD แสดงในตาราง</p>
 {items.some(item=>item.spec_issue) && <p role="status" className="error">บางคันมีขอบเขตไม่ถูกต้อง (INVALID_BOUNDS) จึงไม่ตัดสินผล</p>}
 <div className="chart-legend" aria-label="คำอธิบายกราฟ">
  <span><i aria-hidden="true" className="legend-swatch legend-actual" />Actual</span>
  <span><i aria-hidden="true" className="legend-swatch legend-min" />MIN</span>
  <span><i aria-hidden="true" className="legend-swatch legend-max" />MAX</span>
  <span><i aria-hidden="true" className="legend-swatch legend-outlier" />Outlier (ดูสถานะในตาราง)</span>
 </div>
 {canPlot ? <div className="chart-container" role="img" aria-label="กราฟค่าผลตรวจและขอบเขตตามลำดับรถ รายละเอียดอยู่ในตารางด้านล่าง"><ResponsiveContainer width="100%" height="100%"><LineChart data={data} margin={{top:15,right:25,left:12,bottom:10}}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="ordinal" /><YAxis width={100} domain={['auto','auto']} /><Line type="linear" dataKey="actualPlot" stroke="#3265e9" isAnimationActive={false} /><Line dataKey="outlierPlot" stroke="none" dot={{fill:"#e84d61",r:5}} isAnimationActive={false}/><Line type="linear" dataKey="minPlot" stroke="#10a876" strokeDasharray="5 4" connectNulls={false} isAnimationActive={false}/><Line type="linear" dataKey="maxPlot" stroke="#d69023" strokeDasharray="5 4" connectNulls={false} isAnimationActive={false}/></LineChart></ResponsiveContainer></div> : <p role="status" className="error">ไม่สามารถแสดงกราฟได้อย่างแม่นยำ โปรดดูค่าต้นฉบับในตาราง</p>}
 <h3>รายละเอียดผลตรวจ</h3><div className="table-wrap" tabIndex={0} aria-label="ตารางรายละเอียดผลตรวจ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"><table><thead><tr><th>ลำดับ</th><th>Serial</th><th>เวลาลงทะเบียน</th><th>Actual</th><th>STD</th><th>MIN</th><th>MAX</th><th>ผล</th></tr></thead><tbody>{items.map(item=><tr key={item.rep_top_id}><td>{item.ordinal}</td><td>{item.serial}</td><td>{thaiLocalTimestamp(item.registered_at_local)}</td><td>{item.actual}</td><td>{item.std_text}</td><td>{item.min}</td><td>{item.max}</td><td>{item.spec_issue ? 'ขอบเขตไม่ถูกต้อง' : item.outlier === null ? 'ไม่สามารถตัดสิน' : item.outlier ? 'Outlier' : 'อยู่ในขอบเขต'}</td></tr>)}</tbody></table></div></>;
}
