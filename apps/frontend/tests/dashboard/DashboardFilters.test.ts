import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardFilters, thaiDate, thaiLocalTimestamp } from '../../src/features/dashboard/DashboardFilters';
it('formats Bangkok wall dates as Buddhist years without shifting the day',()=>{
 expect(thaiDate('2026-10-27')).toBe('27/10/2569');
 expect(thaiLocalTimestamp('2026-10-27T23:59:59.000000')).toBe('27/10/2569 23:59:59.000000');
 expect(thaiLocalTimestamp('2026-10-28T00:00:00.000000')).toBe('28/10/2569 00:00:00.000000');
});

it('keeps native accessible filters and the unavailable BOOM choice after picker restyling',()=>{
 const callbacks={onSection:()=>{},onDate:()=>{},onModel:()=>{},onPoint:()=>{}};
 const sections=[{id:'center' as const,label:'CENTER',available:true},
                 {id:'arm' as const,label:'ARM',available:true},
                 {id:'boom' as const,label:'BOOM',available:false}];
 const empty=renderToStaticMarkup(createElement(DashboardFilters,{
   ...callbacks,sections,section:'',dates:[],date:'',models:[],model:'',points:[],point:'',
 }));
 expect(empty.match(/<select /g)).toHaveLength(4);
 expect(empty).toContain('aria-label="Section"');
 expect(empty).toContain('value="center"');
 expect(empty).toContain('value="arm"');
 expect(empty).toMatch(/<option(?=[^>]*value="boom")(?=[^>]*disabled)[^>]*>BOOM · ยังไม่พร้อม<\/option>/);
 expect(empty.match(/<select[^>]*disabled/g)).toHaveLength(3);
 const selected=renderToStaticMarkup(createElement(DashboardFilters,{
   ...callbacks,sections,section:'center',dates:['2026-10-27'],date:'2026-10-27',
   models:['Model A'],model:'Model A',points:[{point_id:'c1',label:'จุดตรวจงาน 1',kind:'choice'}],point:'c1',
 }));
 expect(selected.match(/<select /g)).toHaveLength(4);
 expect(selected).toContain('27/10/2569');
 expect(selected).toContain('Model A');
 expect(selected).toContain('จุดตรวจงาน 1');
 expect(selected).not.toMatch(/<select[^>]*disabled/);
});

it('anchors the enhanced picker at the select left edge without overflowing its width',()=>{
 const css=readFileSync(new URL('../../src/features/dashboard/dashboard-modern.css',import.meta.url),'utf8');
 const picker=css.match(/\.dashboard \.dashboard-filters select::picker\(select\)\s*\{([^}]*)\}/g);
 expect(picker).toBeTruthy();
 const positioning=picker!.find(rule=>rule.includes('left:anchor(left)'));
 expect(positioning).toBeTruthy();
 expect(positioning).toMatch(/position-area:none/);
 expect(positioning).toMatch(/top:anchor\(bottom\)/);
 expect(positioning).toMatch(/left:anchor\(left\)/);
 expect(positioning).toMatch(/width:anchor-size\(width\)/);
 expect(positioning).toMatch(/box-sizing:border-box/);
 expect(positioning).toMatch(/position-try-fallbacks:flip-block/);
 expect(css).toContain('@supports (appearance: base-select)');
});
