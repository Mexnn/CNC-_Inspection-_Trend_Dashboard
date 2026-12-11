import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ChoiceChart } from '../../src/features/dashboard/charts/ChoiceChart';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';

test('OK uses green and NG red in the donut and legends',()=>{
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'c1',count:2,kind:'choice',summary:{ok_count:1,ng_count:1,valid_count:2,ok_percent:50,ng_percent:50},items:[
 {ordinal:1,rep_top_id:'1',serial:'T1',registered_at_local:'2026-10-27T08:00:00',value:1},
 {ordinal:2,rep_top_id:'2',serial:'T2',registered_at_local:'2026-10-27T08:01:00',value:0}
 ]}}/>);
 expect(html).toMatch(/donut-ok[^>]*stroke="#18865a"/);
 expect(html).toMatch(/donut-ng[^>]*stroke="#c43b50"/);
 const css=readFileSync(new URL('../../src/features/dashboard/dashboard-modern.css',import.meta.url),'utf8');
 expect(css).toContain('.choice-mark { flex:none;width:11px;height:11px;border-radius:50%;background:#18865a;');
 expect(css).toContain('.choice-mark.ng { background:#c43b50;');
 expect(css).toContain('.choice-summary-track span:first-child { background:#18865a;');
 expect(css).toContain('.choice-summary-track span:last-child { background:#c43b50;');
});

test('the previous synthetic-data badge is removed but the demo footer remains',()=>{
 const html=renderToStaticMarkup(<DashboardPage onSessionExpired={()=>{}}/>);
 expect(html).not.toContain('ข้อมูลจำลองสำหรับทดสอบระบบ');
 expect(html).toContain('DEMO MODE');
});

test('the Factory dashboard can omit the demo footer while source status is loading or imported',()=>{
 const html=renderToStaticMarkup(<DashboardPage onSessionExpired={()=>{}} showDemoFooter={false}/>);
 expect(html).toContain('DATA FROM SELECTED PERIOD');
 expect(html).not.toContain('DEMO MODE');
});

test('multi-day Choice reuses the exact daily ring, status filter and 15-row table for all 360 Serials',()=>{
 const items=Array.from({length:360},(_,i)=>({
  ordinal:i+1,rep_top_id:String(i+1),serial:'DEMO-'+(i+1),
  registered_at_local:'2026-10-27T08:00:00',value:(i<324?1:0) as 0|1,
 }));
 const result={
  kind:'choice' as const,section:'center' as const,from:'2026-10-01',to:'2026-10-31',
  model:'20T_B195',point_id:'c1',count:360,
  summary:{ok_count:324,ng_count:36,unknown_count:0,valid_count:360,total_count:360,ng_percent:10},
  trend:[],items,
 };
 const html=renderToStaticMarkup(<ChoiceChart result={result}/>);
 expect(html).toContain('สรุปผลการตรวจ OK / NG');
 expect(html).toContain('choice-ring');
 expect(html).toContain('aria-label="เลือกดู OK 324 คัน"');
 expect(html).toContain('aria-label="เลือกดู NG 36 คัน"');
 expect(html).toContain('90.0%');
 expect(html).toContain('10.0%');
 expect(html).toContain('รายละเอียดผลตรวจ');
 const table=html.split('<tbody>')[1]?.split('</tbody>')[0]??'';
 expect((table.match(/<tr\b/g)??[]).length).toBe(15);
 expect(table).toContain('DEMO-15');
 expect(table).not.toContain('DEMO-16<');
 expect(html).toContain('หน้า 1 / 24');
 expect(html).toContain('แสดง 1–15 จาก 360 รายการ');
});

test('Detailed Analysis does not replace daily chart with the independent Period Analysis component',()=>{
 const source=readFileSync(new URL('../../src/features/dashboard/DashboardPage.tsx',import.meta.url),'utf8');
 expect(source).not.toContain('RangeOverview');
 expect(source).not.toContain('showSummary');
 expect(source).toContain('<ChoiceChart');
 expect(source).toContain('<MeasurementChart');
});
