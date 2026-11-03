import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectTimeline, LiveDefectPage } from '../../src/features/live/LiveDefectPage';
import type { LiveVehicle } from '../../src/features/live/live-types';

const row=(rep_top_id:string,status:LiveVehicle['status']):LiveVehicle=>({
  rep_top_id,serial:`SERIAL-${rep_top_id}`,model:'Model A',
  registered_at_local:'2026-11-03T09:00:00.000000',
  status,defects:status==='ng'?[{point_id:'c1',label:'จุดตรวจ 1'}]:[],invalid_bounds:status==='unknown',
});

it('renders green baseline dots and raised red NG dots without hiding unknown states',()=>{
 const html=renderToStaticMarkup(<DefectTimeline vehicles={[row('1','ok'),row('2','ng'),row('3','unknown')]}/>);
 expect(html).toContain('Timeline 3 คัน: 1 NG, 1 OK');
 expect(html).toContain('fill="#12a660"');
 expect(html).toContain('fill="#e53f42"');
 expect(html).toContain('fill="#d69d29"');
 expect(html).toContain('cy="32"');
 expect(html).toContain('cy="90"');
 expect(html).toContain('SERIAL-2');
 expect(html).toContain('จุดตรวจ 1');
});

it('renders Center and ARM as active lines and BOOM as waiting, without invented numbers',()=>{
 const html=renderToStaticMarkup(<LiveDefectPage onSessionExpired={()=>{}}/>);
 expect(html).toContain('CENTER');
 expect(html).toContain('ARM');
 expect(html).toContain('BOOM');
 expect(html).toContain('Waiting for Data');
 expect(html).toContain('ทุก 15 วินาที');
 expect(html).toContain('รวมทุก Model');
 expect(html).not.toContain('SOURCE CONNECTED');
});
