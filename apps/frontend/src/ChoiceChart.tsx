import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import type { DashboardResult } from './dashboard-types';
import { thaiLocalTimestamp } from './DashboardFilters';
type Choice=Extract<DashboardResult,{kind:'choice'}>;
export function ChoiceChart({result}:{result:Choice}) {
 const {ok_count,ng_count,valid_count,ok_percent,ng_percent}=result.summary;
 const percent=(n:number|null)=>n===null?'—':`${n.toFixed(1)}%`;
 return <><h2>ผลตรวจ OK / NG</h2><p>จำนวนรถที่ใช้ {valid_count} คัน</p>{valid_count>0 && <div className="chart-container" role="img" aria-label={`OK ${ok_count} คัน NG ${ng_count} คัน`}><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={[{name:'OK',value:ok_count},{name:'NG',value:ng_count}]} dataKey="value" innerRadius="55%" outerRadius="80%" isAnimationActive={false}><Cell fill="#10a876"/><Cell fill="#e84d61"/></Pie></PieChart></ResponsiveContainer></div>}<p>OK: {ok_count} คัน ({percent(ok_percent)}) · NG: {ng_count} คัน ({percent(ng_percent)})</p>{result.items.length>0 && <div className="table-wrap" tabIndex={0} aria-label="ตารางรายละเอียดผลตรวจ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"><table><thead><tr><th>ลำดับ</th><th>Serial</th><th>เวลาลงทะเบียน</th><th>ผล</th></tr></thead><tbody>{result.items.map(item=><tr key={item.rep_top_id}><td>{item.ordinal}</td><td>{item.serial}</td><td>{thaiLocalTimestamp(item.registered_at_local)}</td><td>{item.value === 0 ? 'OK' : 'NG'}</td></tr>)}</tbody></table></div>}</>;
}
