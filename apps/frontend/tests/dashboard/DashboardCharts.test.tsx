import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MeasurementChart } from '../../src/features/dashboard/charts/MeasurementChart';
import { ChoiceChart } from '../../src/features/dashboard/charts/ChoiceChart';
import type { MeasurementItem } from '../../src/features/dashboard/dashboard-types';
const item:MeasurementItem={ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T23:59:59',actual:'0.0000000000',min:'1.0000000000',max:'0.0000000000',std_text:'STD (0,+0.1)',outlier:null,spec_issue:'INVALID_BOUNDS'};
it('shows three decimal places and retains the invalid-bounds outcome',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[item]}/>);
 expect(html).toContain('title="0.000">0.000</td>');expect(html).toContain('STD (0,+0.1)');expect(html).toContain('ขอบเขตไม่ถูกต้อง');expect(html).not.toContain('อยู่ในขอบเขต');
});
it('shows a text outcome for outliers',()=>{
 const html=renderToStaticMarkup(<MeasurementChart items={[{...item,min:'0',max:'1',actual:'2',outlier:true,spec_issue:null}]}/>);
 expect(html).toContain('Outlier');expect(html).toContain('S1');
});
it('explains horizontal navigation for both result tables',()=>{
 const measurement=renderToStaticMarkup(<MeasurementChart items={[item]}/>);
 const choice=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'p',count:1,kind:'choice',summary:{ok_count:1,ng_count:0,valid_count:1,ok_percent:100,ng_percent:0},items:[{ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T12:00:00',value:1}]}}/>);
 expect(measurement).toContain('เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด');
 expect(choice).toContain('เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด');
});
it('renders choice vehicle detail from the supplied selected pool',()=>{
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'arm',date:'2026-10-27',model:'M',point_id:'p',count:1,kind:'choice',summary:{ok_count:0,ng_count:1,valid_count:1,ok_percent:0,ng_percent:100},items:[{ordinal:1,rep_top_id:'1',serial:'S1',registered_at_local:'2026-10-27T12:00:00',value:0}]}}/>);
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
 const { formatChartTick, chartTimestamp, inspectionLabel } = await import('../../src/features/dashboard/charts/chart-display');
 expect(formatChartTick(380.004)).not.toBe(formatChartTick(380.005));
 expect(chartTimestamp('2026-10-27T23:59:59.123456')).toBe('27/10/2569 23:59');
 expect(inspectionLabel({...item,inspection_date:'2026-10-27',inspection_times:['08:15:32',' 9:45:00.123 ',null,'10:30']})).toBe('27/10/2569 08:15 / 9:45 / 10:30');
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
 const rows=Array.from({length:30},(_,index)=>({ordinal:index+1,rep_top_id:String(index+1),serial:'S'+(index+1),registered_at_local:'2026-10-27T12:00:00',value:(index<20?1:0) as 0|1}));
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'p',count:30,kind:'choice',summary:{ok_count:20,ng_count:10,valid_count:30,ok_percent:66.6667,ng_percent:33.3333},items:rows}}/>);
 const tbody=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((tbody.match(/<tr\b/g)??[]).length).toBe(15);
 expect(html).toContain('หน้า 1 / 2');
 expect(html).toContain('แสดง 1–15 จาก 30 รายการ');
 expect(html).toContain('aria-label="เลือกดู OK 20 คัน"');
 expect(html).toContain('aria-label="เลือกดู NG 10 คัน"');
 expect(html).not.toContain('recharts-wrapper');
});
it('uses the displayed three-place values in Actual, MIN and MAX tooltips', () => {
 const html=renderToStaticMarkup(<MeasurementChart items={[{...item,actual:'85.0020',min:'12.33049',max:'85.3505',spec_issue:null,outlier:false}]} />);
 expect(html).toContain('title="85.002">85.002</td>');
 expect(html).toContain('title="12.330">12.330</td>');
 expect(html).toContain('title="85.351">85.351</td>');
 expect(html).toContain('STD (0,+0.1)');
});
it('shows only the source STD in the measurement table and omits the aggregate notice',()=>{
 const source={...item,min:'66.5',max:'67',actual:'66.8',std_text:'67 (-5,+0)',outlier:false,spec_issue:null,
  std_interpretation:{derived:'67 (-0.5,+0)',nominal:'67',discrepancy:true,evidence:'Sec273 source evidence'}};
 const html=renderToStaticMarkup(<MeasurementChart items={[source]} section="center"/>);
 expect(html).toContain('<th>STD</th><th>MIN</th>');
 expect(html).toContain('<td>67 (-5,+0)</td>');
 expect(html).not.toContain('67 (-0.5,+0)');
 expect(html).not.toContain('OK 1 · NG 0');
});

it('never replaces inspection measurements with presentation-only Outlier examples',()=>{
 const sourceRow={...item,actual:'0.5000000000',min:'0.0000000000',max:'1.0000000000',outlier:false,spec_issue:null};
 const html=renderToStaticMarkup(<MeasurementChart items={[sourceRow]}/>);
 expect(html).not.toContain('แสดงตัวอย่าง Outlier สำหรับนำเสนอ');
 expect(html).not.toContain('ปิดตัวอย่าง Outlier');
 expect(html).not.toContain('measurement-demo-toolbar');
 expect(html).toContain('title="0.500">0.500</td>');
 expect(html).toContain('อยู่ในขอบเขต');
});

it('labels the measurement axis by Serial and sizes the scrollable plot for the selected vehicles',()=>{
 const rows=Array.from({length:360},(_,i)=>({...item,
  ordinal:i+1,rep_top_id:String(i+1),serial:'RANGE-'+(i+1),
  actual:'0.5',min:'0',max:'1',outlier:false,spec_issue:null,
 }));
 const html=renderToStaticMarkup(<MeasurementChart items={rows}/>);
 expect(html).toContain('Measurement Trend');
 expect(html).toMatch(/class="measurement-value-axis" role="group" aria-label="แกน Y ค่าผลตรวจ"><\/div><div class="measurement-canvas"/);
 expect(html).toContain('aria-label="กราฟค่าผลตรวจและขอบเขตตามเบอร์รถ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม"');
 expect(html).toContain('>เบอร์รถ (Serial)</p>');
 expect(html).toContain('360 คัน');
 const table=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((table.match(/<tr\b/g)??[]).length).toBe(15);
 expect(table).toContain('RANGE-15');
 expect(table).not.toContain('RANGE-16<');
 expect(html).toContain('หน้า 1 / 24');
 expect(html).toContain('แสดง 1–15 จาก 360 รายการ');
 const small=renderToStaticMarkup(<MeasurementChart items={rows.slice(0,30)}/>);
 const plotWidth=(markup:string)=>Number(markup.match(/measurement-canvas-inner" style="min-width:(\d+)px/)?.[1]);
 expect(plotWidth(html)).toBeGreaterThan(360*28);
 expect(plotWidth(small)).toBeLessThan(plotWidth(html));
});
