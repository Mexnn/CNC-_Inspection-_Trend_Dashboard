import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MeasurementChart } from '../../src/features/dashboard/MeasurementChart';
import { ChoiceChart } from '../../src/features/dashboard/ChoiceChart';
import type { MeasurementItem } from '../../src/features/dashboard/dashboard-types';
const item:MeasurementItem={ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T23:59:59',actual:'0.0000000000',min:'1.0000000000',max:'0.0000000000',std_text:'STD (0,+0.1)',outlier:null,spec_issue:'INVALID_BOUNDS'};
it('shows four displayed decimal places without changing raw invalid-bounds provenance',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[item]}/>);
 expect(html).toContain('title="0.0000000000">0.0000</td>');expect(html).toContain('STD (0,+0.1)');expect(html).toContain('ขอบเขตไม่ถูกต้อง');expect(html).not.toContain('อยู่ในขอบเขต');
});
it('shows a text outcome for outliers',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[{...item,min:'0',max:'1',actual:'2',outlier:true,spec_issue:null}]}/>);
 expect(html).toContain('Outlier');expect(html).toContain('S1');
});
it('explains horizontal navigation for both result tables',()=>{
 const measurement=renderToStaticMarkup(<MeasurementChart items={[item]}/>);
 const choice=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'p',count:1,kind:'choice',summary:{ok_count:1,ng_count:0,valid_count:1,ok_percent:100,ng_percent:0},items:[{ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T12:00:00',value:0}]}}/>);
 expect(measurement).toContain('เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด');
 expect(choice).toContain('เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด');
});
it('renders choice vehicle detail from the supplied selected pool',()=>{
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'arm',date:'2026-10-27',model:'M',point_id:'p',count:1,kind:'choice',summary:{ok_count:0,ng_count:1,valid_count:1,ok_percent:0,ng_percent:100},items:[{ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T12:00:00',value:1}]}}/>);
 expect(html).toContain('S1');expect(html).toContain('NG');expect(html).toContain('100.0%');
});

it('offers a fixed detail region and accessible selection controls',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[item]}/>);
 expect(html).toContain('รายละเอียดที่เลือก'); expect(html).toContain('เลือกดูรายละเอียด'); expect(html).toContain('aria-pressed="false"');
});
it('explains empty choice data without drawing a fake ring',()=>{
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'arm',date:'2026-10-27',model:'M',point_id:'p',count:0,kind:'choice',summary:{ok_count:0,ng_count:0,valid_count:0,ok_percent:null,ng_percent:null},items:[]}}/>);
 expect(html).toContain('ไม่มีข้อมูลผลตรวจ'); expect(html).not.toContain('choice-ring');
});
it('preserves exact values when coordinates cannot be represented distinctly',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[{...item, actual:'9007199254740992', min:'9007199254740993',max:'9007199254740994',spec_issue:null}]} />);
 expect(html).toContain('ไม่สามารถแสดงกราฟได้อย่างแม่นยำ'); expect(html).toContain('9007199254740993');
});

it('keeps nearby axis tick labels distinct and shortens the displayed time', async()=>{
 const { formatChartTick, chartTimestamp } = await import('../../src/features/dashboard/chart-display');
 expect(formatChartTick(380.004)).not.toBe(formatChartTick(380.005));
 expect(chartTimestamp('2026-10-27T23:59:59.123456')).toBe('27/10/2569 23:59:59');
});

it('renders exactly the first 15 of 30 measurement records and preserves the second page',()=>{
 const rows=Array.from({length:30},(_,index)=>({...item,ordinal:index+1,rep_top_id:String(index+1),serial:'S'+(index+1),spec_issue:null,min:'0',max:'1',outlier:false}));
 const html=renderToStaticMarkup(<MeasurementChart items={rows}/>);
 const tbody=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((tbody.match(/<tr\b/g)??[]).length).toBe(15);
 expect(tbody).toContain('S15');
 expect(tbody).not.toContain('S16<');
 expect(html).toContain('หน้า 1 / 2');
 expect(html).toContain('แสดง 1–15 จาก 30 รายการ');
});
it('renders 15 choice records per page without a focused Recharts selection rectangle',()=>{
 const rows=Array.from({length:30},(_,index)=>({ordinal:index+1,rep_top_id:String(index+1),serial:'S'+(index+1),registered_at_local:'2026-10-27T12:00:00',value:(index<20?0:1) as 0|1}));
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'p',count:30,kind:'choice',summary:{ok_count:20,ng_count:10,valid_count:30,ok_percent:66.6667,ng_percent:33.3333},items:rows}}/>);
 const tbody=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((tbody.match(/<tr\b/g)??[]).length).toBe(15);
 expect(html).toContain('หน้า 1 / 2');
 expect(html).toContain('แสดง 1–15 จาก 30 รายการ');
 expect(html).toContain('aria-label="เลือกดู OK 20 คัน"');
 expect(html).toContain('aria-label="เลือกดู NG 10 คัน"');
 expect(html).not.toContain('recharts-wrapper');
});
it('formats Actual, MIN and MAX at exactly four decimals in the measurement table', () => {
 const html=renderToStaticMarkup(<MeasurementChart items={[{...item,actual:'12.340056',min:'12.33',max:'12.35',spec_issue:null,outlier:false}]} />);
 expect(html).toContain('title="12.340056">12.3401</td>');
 expect(html).toContain('title="12.33">12.3300</td>');
 expect(html).toContain('title="12.35">12.3500</td>');
 expect(html).toContain('STD (0,+0.1)');
});
it('shows CENTER raw and verified Sec273 STD separately, suppressing invalid interpretation metadata',()=>{
 const source={...item,min:'66.5',max:'67',actual:'66.8',std_text:'67 (-5,+0)',outlier:false,spec_issue:null,
  std_interpretation:{derived:'67 (-0.5,+0)',nominal:'67',discrepancy:true,evidence:'Sec273 source evidence'}};
 const html=renderToStaticMarkup(<MeasurementChart items={[source]} section="center"/>);
 expect(html).toContain('<th>STD ดิบ</th><th>STD Sec273</th>');
 expect(html).toContain('67 (-5,+0)');
 expect(html).toContain('67 (-0.5,+0)');
 const bad=renderToStaticMarkup(<MeasurementChart items={[{...source,std_interpretation:{...source.std_interpretation,derived:'67 (-1,+0)'}}]} section="center"/>);
 expect(bad).toContain('>—</td>');
 expect(bad).not.toContain('67 (-1,+0)');
 const arm=renderToStaticMarkup(<MeasurementChart items={[source]} section="arm"/>);
 expect(arm).not.toContain('STD Sec273');
 expect(arm).not.toContain('67 (-0.5,+0)');
});

it('never replaces inspection measurements with presentation-only Outlier examples',()=>{
 const sourceRow={...item,actual:'0.5000000000',min:'0.0000000000',max:'1.0000000000',outlier:false,spec_issue:null};
 const html=renderToStaticMarkup(<MeasurementChart items={[sourceRow]}/>);
 expect(html).not.toContain('แสดงตัวอย่าง Outlier สำหรับนำเสนอ');
 expect(html).not.toContain('ปิดตัวอย่าง Outlier');
 expect(html).not.toContain('measurement-demo-toolbar');
 expect(html).toContain('title="0.5000000000">0.5000</td>');
 expect(html).toContain('อยู่ในขอบเขต');
});

it('keeps the daily measurement layout but lets 360 unique Serials scroll horizontally without truncating the table',()=>{
 const rows=Array.from({length:360},(_,i)=>({...item,
  ordinal:i+1,rep_top_id:String(i+1),serial:'RANGE-'+(i+1),
  actual:'0.5',min:'0',max:'1',outlier:false,spec_issue:null,
 }));
 const html=renderToStaticMarkup(<MeasurementChart items={rows}/>);
 expect(html).toContain('Measurement Trend');
 expect(html).toContain('min-width:10080px');
 expect(html).toContain('aria-label="กราฟค่าผลตรวจและขอบเขตตามลำดับรถ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"');
 expect(html).toContain('360 คัน');
 const table=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((table.match(/<tr\b/g)??[]).length).toBe(15);
 expect(table).toContain('RANGE-15');
 expect(table).not.toContain('RANGE-16<');
 expect(html).toContain('หน้า 1 / 24');
 expect(html).toContain('แสดง 1–15 จาก 360 รายการ');
 const small=renderToStaticMarkup(<MeasurementChart items={rows.slice(0,30)}/>);
 expect(small).not.toContain('min-width:10080px');
});
