import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ChoiceChart } from '../../src/features/dashboard/ChoiceChart';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';

test('OK uses green and NG red in the donut and legends',()=>{
 const html=renderToStaticMarkup(<ChoiceChart result={{section:'center',date:'2026-10-27',model:'M',point_id:'c1',count:2,kind:'choice',summary:{ok_count:1,ng_count:1,valid_count:2,ok_percent:50,ng_percent:50},items:[
 {ordinal:1,rep_top_id:'1',serial:'T1',registered_at_local:'2026-10-27T08:00:00',value:0},
 {ordinal:2,rep_top_id:'2',serial:'T2',registered_at_local:'2026-10-27T08:01:00',value:1}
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
