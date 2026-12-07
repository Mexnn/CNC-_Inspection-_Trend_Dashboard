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
 const callbacks={onSection:()=>{},onRange:()=>{},onModel:()=>{},onPoint:()=>{},onSessionExpired:()=>{}};
 const sections=[{id:'center' as const,label:'CENTER',available:true},
                 {id:'arm' as const,label:'ARM',available:true},
                 {id:'boom' as const,label:'BOOM',available:false}];
 const empty=renderToStaticMarkup(createElement(DashboardFilters,{
   ...callbacks,sections,section:'',months:[],from:'',to:'',period:'day',models:[],model:'',points:[],point:'',
 }));
 expect(empty.match(/<select /g)).toHaveLength(3);
 expect(empty).toContain('aria-label="เลือกช่วงเวลาการตรวจ"');
 expect(empty).toContain('disabled');
 expect(empty).toContain('aria-label="Section"');
 expect(empty).toContain('value="center"');
 expect(empty).toContain('value="arm"');
 expect(empty).toMatch(/<option(?=[^>]*value="boom")(?=[^>]*disabled)[^>]*>BOOM · ยังไม่พร้อม<\/option>/);
 expect(empty.match(/<select[^>]*disabled/g)).toHaveLength(2);
 const selected=renderToStaticMarkup(createElement(DashboardFilters,{
   ...callbacks,sections,section:'center',months:['2026-10'],from:'2026-10-27',to:'2026-10-27',period:'day',
   models:['Model A'],model:'Model A',points:[{point_id:'c1',label:'จุดตรวจงาน 1',kind:'choice'}],point:'c1',
 }));
 expect(selected.match(/<select /g)).toHaveLength(3);
 expect(selected).toContain('27/10/2569');
 expect(selected).toContain('Model A');
 expect(selected).toContain('จุดตรวจงาน 1');
 expect(selected).not.toMatch(/<select[^>]*disabled/);
});

it('anchors the enhanced picker at the select left edge without overflowing its width',()=>{
 const css=readFileSync(new URL('../../src/components/filter-select.css',import.meta.url),'utf8');
 const picker=css.match(/\.filter-select::picker\(select\)\s*\{([^}]*)\}/g);
 expect(picker).toBeTruthy();
 const positioning=picker!.find(rule=>rule.includes('left:anchor(left)'));
 expect(positioning).toBeTruthy();
 // Without position-anchor:auto, anchor(left/bottom) can resolve to viewport (0,0).
 expect(positioning).toMatch(/position-anchor:auto/);
 expect(positioning).toMatch(/position-area:none/);
 expect(positioning).toMatch(/top:anchor\(bottom\)/);
 expect(positioning).toMatch(/left:anchor\(left\)/);
 expect(positioning).toMatch(/width:anchor-size\(width\)/);
 expect(positioning).toMatch(/box-sizing:border-box/);
 expect(positioning).toMatch(/position-try-fallbacks:flip-block/);
 expect(css).toContain('@supports (appearance: base-select)');
});

it('left-aligns every native picker label without letting the selected checkmark push text to the right',()=>{
 const css=readFileSync(new URL('../../src/components/filter-select.css',import.meta.url),'utf8');
 const option=css.match(/\.filter-select option\s*\{([^}]*)\}/)?.[1];
 const checkmark=css.match(/\.filter-select option::checkmark\s*\{([^}]*)\}/)?.[1];
 expect(option).toBeDefined();
 expect(option).toMatch(/justify-content:flex-start/);
 expect(option).toMatch(/text-align:left/);
 expect(option).toMatch(/position:relative/);
 expect(option).not.toMatch(/justify-content:space-between/);
 expect(checkmark).toBeDefined();
 expect(checkmark).toMatch(/position:absolute/);
 expect(checkmark).toMatch(/right:12px/);
 expect(checkmark).toMatch(/margin:0/);
 expect(checkmark).not.toMatch(/margin-left:auto/);
});

it('keeps the calendar popup above the analysis section without clipping the dates',()=>{
 const css=readFileSync(new URL('../../src/features/dashboard/dashboard-modern.css',import.meta.url),'utf8');
 expect(css).toMatch(/\.dashboard-workspace\s*\{[^}]*z-index:2;[^}]*overflow:visible/);
 expect(css).toMatch(/\.dashboard-analysis\s*\{[^}]*z-index:1;[^}]*overflow:hidden/);
 expect(css).toMatch(/\.dashboard \.calendar-popover\s*\{[^}]*position:absolute;z-index:90/);
});

it('sizes the mobile calendar to the viewport and keeps dates reachable on a short screen',()=>{
 const css=readFileSync(new URL('../../src/features/dashboard/dashboard-modern.css',import.meta.url),'utf8');
 expect(css).toMatch(/@media\(max-width:760px\),\(max-height:640px\)\{\s*\.dashboard \.calendar-popover\{[^}]*position:fixed;[^}]*width:min\(390px,calc\(100vw - 24px\)\);max-height:calc\(100dvh - 24px\);overflow-y:auto/);
});
