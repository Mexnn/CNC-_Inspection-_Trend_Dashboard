import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectTrendChart, defectValue } from '../../src/features/live/DefectTrendChart';
import { DefectRanking, LineCard, LiveDefectPage, RankingPointSerialDetails, SelectedVehiclePanel, VehicleDetailDrawer, vehiclesForRankingPoint } from '../../src/features/live/LiveDefectPage';
import type { LiveSnapshot, LiveVehicle } from '../../src/features/live/live-types';

const point = { point_id: 'p1', label: 'ตรวจสอบจุด 1' };
const point2 = { point_id: 'p2', label: 'ตรวจสอบจุด 2' };
const vehicle = (id: number, status: LiveVehicle['status'], defects: LiveVehicle['defects'] = []): LiveVehicle => ({
  rep_top_id: String(id), serial: `S-NO-${String(id).padStart(3,'0')}`, model:'Model A',
  registered_at_local:'2026-11-03T09:03:00.000000',status,defects,invalid_bounds:status==='unknown',
});
const centerVehicles=[vehicle(1,'ok'),vehicle(2,'ng',[point,point2]),vehicle(3,'ng',[point])];
const snapshots:Record<'center'|'arm',LiveSnapshot|null>={
  center:{section:'center',count:3,ok_count:1,ng_count:2,unknown_count:0,
    latest_registered_at_local:'2026-11-03T09:03:00.000000',
    vehicles:centerVehicles,top_defects:[{...point,count:2},{...point2,count:1}]},
  arm:{section:'arm',count:1,ok_count:1,ng_count:0,unknown_count:0,
    latest_registered_at_local:'2026-11-03T09:03:00.000000',
    vehicles:[vehicle(4,'ok')],top_defects:[]},
};

it('uses real Serial IDs on x axis, shows only 0 and 1 y ticks and does not use numbered tiles',()=>{
  const html=renderToStaticMarkup(<DefectTrendChart section="center" vehicles={centerVehicles} onSelect={()=>{}}/>);
  expect(html).toContain('แกน Y: 0 ปกติ / 1 พบ Defect');
  expect(html).toContain('เบอร์รถ (Serial)');
  expect(html).toContain('>S-NO-001</span>');
  expect(html).toContain('>S-NO-002</span>');
  expect(html).toContain('>S-NO-003</span>');
  expect(html).toContain('>1</span>');
  expect(html).toContain('>0</span>');
  expect(html.indexOf('>S-NO-001</span>')).toBeLessThan(html.indexOf('>S-NO-003</span>'));
  expect(html).not.toContain('live-bead-cell');
});

it('plots 30 clickable real Serial points, with first and newest in chronological order',()=>{
  const rows=Array.from({length:30},(_,i)=>vehicle(i+1,i===29?'ng':'ok',i===29?[point]:[]));
  const html=renderToStaticMarkup(<DefectTrendChart section="arm" vehicles={rows} onSelect={()=>{}}/>);
  expect(html.match(/class="live-trend-point/g)).toHaveLength(30);
  expect(html.match(/class="live-trend-serial"/g)).toHaveLength(30);
  expect(html).toContain('>S-NO-001</span>');
  expect(html).toContain('>S-NO-030</span>');
  expect(html).toContain('class="live-trend-frame"');
  expect(html).toContain('width="100%"');
  expect(html).not.toContain('live-trend-scroll');
  expect(html).not.toContain('เลื่อนแนวนอนได้');
  const buttons = [...html.matchAll(new RegExp('<button[^>]*>(.*?)</button>', 'gs'))];
  expect(buttons).toHaveLength(30);
  expect(buttons.every((match) => match[1].trim() === '')).toBe(true);
  expect(html).toContain('ARM เบอร์รถ S-NO-030: 1 พบ Defect');
  expect(html).toContain('ARM เบอร์รถ S-NO-001: 0 ปกติ');
});

it('rises to 1 for NG and returns to 0 without reclassifying valid results',()=>{
  const html=renderToStaticMarkup(<DefectTrendChart section="center"
    vehicles={[vehicle(1,'ok'),vehicle(2,'ng',[point]),vehicle(3,'ok'),vehicle(4,'ok')]} onSelect={()=>{}}/>);
  expect(defectValue('ok')).toBe(0);
  expect(defectValue('ng')).toBe(1);
  expect(html.match(/live-trend-edge is-ng/g)).toHaveLength(2);
  expect(html.match(/live-trend-edge is-ok/g)).toHaveLength(1);
});

it('leaves malformed MIN/MAX out of 0/1 and breaks chart lines across it',()=>{
  const html=renderToStaticMarkup(<DefectTrendChart section="center"
    vehicles={[vehicle(1,'ok'),vehicle(2,'unknown'),vehicle(3,'ng',[point])]} onSelect={()=>{}}/>);
  expect(defectValue('unknown')).toBeNull();
  expect(html).toContain('! = ค่ามาตรฐานผิดปกติ (ไม่ใช่ 0/1)');
  expect(html).toContain('CENTER เบอร์รถ S-NO-002: ค่ามาตรฐานผิดปกติ');
  expect(html).not.toContain('live-trend-edge is-ng');
});

it('renders clickable per-line Ranking rows, initially collapsed without opening a Drawer',()=>{
  const html=renderToStaticMarkup(<DefectRanking snapshots={snapshots} section="center" onSection={()=>{}}/>);
  expect(html).toContain('ตรวจสอบจุด 1');
  expect(html).toContain('2 เบอร์รถ');
  expect(html).toContain('1 เบอร์รถ');
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
  expect(html.match(/class="live-ranking-item"/g)).toHaveLength(2);
  expect(html.match(/<button /g)).toHaveLength(4); // CENTER/ARM switch + 2 Ranking rows
  expect(html).not.toContain('S-NO-002');
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain('live-related-chips');
});

it('extracts exactly the three real Serial IDs for one ranked point from the current CENTER latest-30',()=>{
  const center = [vehicle(1,'ok'),vehicle(2,'ng',[point,point2]),vehicle(3,'ng',[point]),
    vehicle(4,'ng',[point2]),vehicle(5,'ng',[point])];
  const arm = [vehicle(7,'ng',[point])];
  expect(vehiclesForRankingPoint(center, 'p1').map(v=>v.serial))
    .toEqual(['S-NO-002','S-NO-003','S-NO-005']);
  expect(vehiclesForRankingPoint(center, 'p2').map(v=>v.serial))
    .toEqual(['S-NO-002','S-NO-004']);
  expect(vehiclesForRankingPoint(arm, 'p1').map(v=>v.serial)).toEqual(['S-NO-007']);
  expect(vehiclesForRankingPoint(center, 'missing')).toEqual([]);
  expect(center).toHaveLength(5); // no mutation
});

it('reveals the matching Serial list inline, with three distinct numbers and no extra detail buttons',()=>{
  const matches=vehiclesForRankingPoint([
    vehicle(1,'ok'),vehicle(2,'ng',[point]),vehicle(3,'ng',[point]),vehicle(5,'ng',[point])], 'p1');
  const html=renderToStaticMarkup(<RankingPointSerialDetails vehicles={matches} reportedCount={3}/>);
  expect(html).toContain('เบอร์รถที่พบ Defect');
  expect(html).toContain('S-NO-002');
  expect(html).toContain('S-NO-003');
  expect(html).toContain('S-NO-005');
  expect(html.match(/<li/g)).toHaveLength(3);
  expect(html).not.toContain('S-NO-001');
  expect(html).not.toContain('<button');
  expect(html).not.toContain('จำนวนเบอร์รถไม่ตรงกับ');
});

it('does not silently hide a count mismatch or fabricate missing Serial IDs',()=>{
  const html=renderToStaticMarkup(<RankingPointSerialDetails vehicles={[vehicle(2,'ng',[point])]} reportedCount={3}/>);
  expect(html).toContain('S-NO-002');
  expect(html).toContain('จำนวนเบอร์รถไม่ตรงกับข้อมูลสรุป');
  expect(html.match(/<li/g)).toHaveLength(1);
});

it('keeps CENTER and ARM ranked point data separate even with identical point IDs',()=>{
  const armSnapshot:LiveSnapshot={
    ...snapshots.arm!, vehicles:[vehicle(7,'ng',[point])],
    count:1, ok_count:0, ng_count:1,
    top_defects:[{...point,count:1}],
  };
  const html=renderToStaticMarkup(<DefectRanking snapshots={{center:snapshots.center, arm:armSnapshot}}
    section="arm" onSection={()=>{}}/>);
  expect(html).toContain('1 เบอร์รถ');
  expect(html).not.toContain('2 เบอร์รถ');
  expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
});

it('shows all failed inspection points for one clicked Serial',()=>{
  const html=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'center',vehicle:centerVehicles[1]}}
    position={2} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('S-NO-002');
  expect(html).toContain('พบ Defect 2 จุด');
  expect(html).toContain('ตรวจสอบจุด 1');
  expect(html).toContain('ตรวจสอบจุด 2');
  expect(html).toContain('ยังต้องเลือก Section / วันที่ / Model / จุดตรวจเอง');
});

it('keeps OK and abnormal specifications distinct instead of fabricating NG',()=>{
  const ok=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'arm',vehicle:vehicle(4,'ok')}}
    position={1} onOpenDetailed={()=>{}}/>);
  const invalid=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'center',vehicle:vehicle(5,'unknown')}}
    position={5} onOpenDetailed={()=>{}}/>);
  expect(ok).toContain('ไม่พบ Defect ในจุดตรวจที่มีข้อมูลครบ');
  expect(invalid).toContain('ไม่สามารถสรุปผล OK/NG');
  expect(invalid).not.toContain('รอตรวจสอบ');
});

it('keeps an accessible click-triggered Side Drawer with the actual Serial',()=>{
  const html=renderToStaticMarkup(<VehicleDetailDrawer item={{section:'center',vehicle:centerVehicles[1]}}
    missing={false} position={2} onClose={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('aria-modal="true"');
  expect(html).toContain('aria-label="ปิดรายละเอียด"');
  expect(html).toContain('S-NO-002');
  expect(html).toContain('ตรวจสอบจุด 1');
});

it('prevents stale Defect details when a selected Serial leaves the latest window',()=>{
  const html=renderToStaticMarkup(<VehicleDetailDrawer item={null} missing position={0}
    onClose={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('ไม่อยู่ใน Latest 30 แล้ว');
  expect(html).not.toContain('S-NO-002');
});

it('labels saved inspection time separately from successful fetch and displays trend',()=>{
  const html=renderToStaticMarkup(<LineCard section="center" snapshot={snapshots.center}
    loading={false} error={null} lastSuccessfulFetch={Date.parse('2026-11-04T09:00:00+07:00')} onSelect={()=>{}}/>);
  expect(html).toContain('บันทึกผลตรวจล่าสุด: 2026-11-03 09:03:00');
  expect(html).toContain('ดึงข้อมูลสำเร็จ:');
  expect(html).toContain('NG <strong>2 เบอร์รถ');
  expect(html).toContain('Defect Monitoring · ผลตรวจตามเบอร์รถ');
});

it('differentiates API failure from an empty valid snapshot',()=>{
  const failed=renderToStaticMarkup(<LineCard section="arm" snapshot={null}
    loading={false} error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSelect={()=>{}}/>);
  expect(failed).toContain('โหลดผลตรวจของ ARM ไม่สำเร็จ');
  const empty:LiveSnapshot={...snapshots.arm!,count:0,vehicles:[],top_defects:[]};
  const emptyHtml=renderToStaticMarkup(<LineCard section="arm" snapshot={empty}
    loading={false} error={null} onSelect={()=>{}}/>);
  expect(emptyHtml).toContain('ไม่พบเบอร์รถที่มีข้อมูลตรวจครบทุกจุด');
  expect(emptyHtml).not.toContain('โหลดผลตรวจของ ARM ไม่สำเร็จ');
});

it('keeps Ranking failure messages, BOOM waiting and 15-second polling separate',()=>{
  const failed=renderToStaticMarkup(<DefectRanking snapshots={{center:null,arm:null}} section="center"
    error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSection={()=>{}}/>);
  expect(failed).toContain('โหลด Ranking ของ CENTER ไม่สำเร็จ');
  const previous=renderToStaticMarkup(<DefectRanking snapshots={snapshots} section="center"
    error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSection={()=>{}}/>);
  expect(previous).toContain('แสดง Ranking จากข้อมูลรอบก่อน');
  const page=renderToStaticMarkup(<LiveDefectPage onSessionExpired={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(page).toContain('CENTER');
  expect(page).toContain('ARM');
  expect(page).toContain('BOOM');
  expect(page).toContain('Waiting for Data');
  expect(page).toContain('15 วินาที');
  expect(page).toContain('รวมทุก Model');
  expect(page).not.toContain('role="dialog"');
});
