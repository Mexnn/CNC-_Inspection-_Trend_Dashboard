import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectTrendChart, defectValue } from '../../src/features/live/DefectTrendChart';
import { DefectRanking, LineCard, LiveDefectPage, RankingPointSerialDetails, SelectedVehiclePanel, VehicleDetailDrawer, chartPointNavigation, resolveRankingGraphSelection, toggleRankingGraphSelection, vehiclesForRankingPoint } from '../../src/features/live/LiveDefectPage';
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

it('shows a neutral refresh state before the first successful fetch',()=>{
  const html=renderToStaticMarkup(<LiveDefectPage onSessionExpired={()=>{}}/>);
  expect(html).toContain('กำลังตรวจสอบเวลาอัปเดต');
});

it('shows exactly 30 actual Serial buttons and labels in the supplied order',()=>{
  const rows=Array.from({length:30},(_,i)=>vehicle(30-i,i===29?'ng':'ok',i===29?[point]:[]));
  const html=renderToStaticMarkup(<DefectTrendChart section="arm" vehicles={rows} onSelect={()=>{}}/>);
  expect([...html.matchAll(/data-rep-top-id="([^"]+)"/g)].map(match=>match[1])).toEqual(rows.map(row=>row.rep_top_id));
  expect([...html.matchAll(/class="live-trend-serial"[^>]*>([^<]+)</g)].map(match=>match[1])).toEqual(rows.map(row=>row.serial));
  expect(html).toContain('class="live-trend-frame"');
  expect(html).not.toContain('live-trend-scroll');
  expect(html).not.toContain('เลื่อนแนวนอนได้');
  expect(html).toContain('ARM เบอร์รถ S-NO-001: NG พบ Defect');
  expect(html).toContain('ARM เบอร์รถ S-NO-030: OK ปกติ');
  expect(html).toContain('OK 29 คัน');
  expect(html).toContain('NG 1 คัน');
  expect(html).not.toContain('แสดง 30 เบอร์รถ');
});

it('preserves the internal OK/NG/unknown mapping',()=>{
  expect(defectValue('ok')).toBe(0);
  expect(defectValue('ng')).toBe(1);
  expect(defectValue('unknown')).toBeNull();
});

it('omits unknowns without reclassifying, replacing or mutating snapshot rows',()=>{
  const longSerial='LONG-SERIAL-20261210-ASSEMBLY-A-1234567890-987654321';
  const rows=Object.freeze([
    Object.freeze(vehicle(9,'ng',[point])),
    Object.freeze(vehicle(5,'unknown')),
    Object.freeze({...vehicle(3,'ok'),serial:longSerial}),
    Object.freeze(vehicle(2,'ok')),
  ]);
  const snapshot: LiveSnapshot={...snapshots.center!,count:4,ok_count:2,ng_count:1,unknown_count:1,vehicles:[...rows]};
  const html=renderToStaticMarkup(<LineCard section="center" snapshot={snapshot} loading={false} error={null} onSelect={()=>{}}/>);
  expect([...html.matchAll(/data-rep-top-id="([^"]+)"/g)].map(match=>match[1])).toEqual(['9','3','2']);
  expect(html).toContain('Latest 4 / 30');
  expect(html).toContain('แสดง 3 เบอร์รถ');
  expect(html).toContain('OK 2 คัน');
  expect(html).toContain('NG 1 คัน');
  expect(html).toContain('>'+longSerial+'</span>');
  expect(html).toContain('CENTER เบอร์รถ '+longSerial+': OK ปกติ');
  expect(html).toContain('title="'+longSerial+' · Model A · OK"');
  expect(html).not.toContain('S-NO-005');
  expect(html).not.toContain('is-unknown');
  expect(html).not.toContain('ข้อมูลการตรวจผิดปกติ');
  expect(snapshot.vehicles).toEqual(rows);
  expect(snapshot.vehicles[1]).toBe(rows[1]);
  expect(snapshot.unknown_count).toBe(1);
});

it('shows an empty confirmed state for an all-unknown snapshot',()=>{
  const snapshot: LiveSnapshot={...snapshots.arm!,ok_count:0,unknown_count:1,vehicles:[vehicle(7,'unknown')]};
  const html=renderToStaticMarkup(<LineCard section="arm" snapshot={snapshot} loading={false} error={null} onSelect={()=>{}}/>);
  expect(html).toContain('Latest 1 / 30');
  expect(html).toContain('แสดง 0 เบอร์รถ');
  expect(html).toContain('ไม่มีผลตรวจ OK/NG ในรอบนี้');
  expect(html).not.toContain('data-rep-top-id');
  expect(html).not.toContain('S-NO-007');
  expect(html).not.toContain('ข้อมูลการตรวจผิดปกติ');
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

it('resolves a ranked Serial by Line + report ID + Point ID without confusing different defects',()=>{
  const correct=resolveRankingGraphSelection(snapshots,{section:'center',repTopId:'2',pointId:'p1'});
  expect(correct?.vehicle.serial).toBe('S-NO-002');
  expect(correct?.point.label).toBe('ตรวจสอบจุด 1');
  const other=resolveRankingGraphSelection(snapshots,{section:'center',repTopId:'2',pointId:'p2'});
  expect(other?.point.label).toBe('ตรวจสอบจุด 2');
  expect(resolveRankingGraphSelection(snapshots,{section:'arm',repTopId:'2',pointId:'p1'})).toBeNull();
  expect(resolveRankingGraphSelection(snapshots,{section:'center',repTopId:'1',pointId:'p1'})).toBeNull();
  expect(resolveRankingGraphSelection(snapshots,{section:'center',repTopId:'2',pointId:'missing'})).toBeNull();
  expect(resolveRankingGraphSelection(snapshots,null)).toBeNull();
});

it('renders clickable Serial choices for ranking navigation without nested Drawer buttons',()=>{
  const matches=vehiclesForRankingPoint(centerVehicles,'p1');
  const html=renderToStaticMarkup(<RankingPointSerialDetails vehicles={matches} reportedCount={2}
    onSelect={()=>{}} selectedRepTopId="2"/>);
  expect(html.match(/class="live-rank-serial-button/g)).toHaveLength(2);
  expect(html).not.toContain('aria-label="ดูเบอร์รถ S-NO-002 บนกราฟ"');
  expect(html).toContain('aria-label="ดูเบอร์รถ S-NO-003 บนกราฟ"');
  expect(html).toContain('class="live-rank-serial-button is-active"');
  expect(html).toContain('aria-label="ยกเลิกการเลือกเบอร์รถ S-NO-002"');
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain('aria-pressed="false"');
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html).not.toContain('role="dialog"');
});

it('toggles the exact same Serial and Inspection Point off on second click',()=>{
  const first = {section:'center' as const, repTopId:'2', pointId:'p1'};
  const selected = toggleRankingGraphSelection(null, first);
  expect(selected).toEqual(first);
  const cleared = toggleRankingGraphSelection(selected, first);
  expect(cleared).toBeNull();
  expect(resolveRankingGraphSelection(snapshots,cleared)).toBeNull();
  expect(toggleRankingGraphSelection(cleared, first)).toEqual(first);
});

it('switches the focused target when another Serial, point or Line is clicked',()=>{
  const current = {section:'center' as const, repTopId:'2', pointId:'p1'};
  expect(toggleRankingGraphSelection(current,{...current,repTopId:'3'})).toEqual({...current,repTopId:'3'});
  expect(toggleRankingGraphSelection(current,{...current,pointId:'p2'})).toEqual({...current,pointId:'p2'});
  expect(toggleRankingGraphSelection(current,{...current,section:'arm'})).toEqual({...current,section:'arm'});
});

it('releases active Ranking Focus on a direct chart point click and opens that point in Drawer',()=>{
  const focused = {section:'center' as const, repTopId:'2', pointId:'p1'};
  expect(resolveRankingGraphSelection(snapshots,focused)?.vehicle.serial).toBe('S-NO-002');
  const clicked = chartPointNavigation('center',centerVehicles[0]); // a different OK point
  expect(clicked.rankingGraphSelection).toBeNull();
  expect(clicked.drawerSelection).toEqual({section:'center',repTopId:'1'});
  expect(clicked.rankingSection).toBe('center');
  const html = renderToStaticMarkup(<LineCard section="center" snapshot={snapshots.center}
    selectedId={clicked.drawerSelection.repTopId}
    rankingSelection={resolveRankingGraphSelection(snapshots,clicked.rankingGraphSelection)}
    loading={false} error={null} onSelect={()=>{}}/>);
  expect(html).toContain('class="live-trend-wrap"');
  expect(html).not.toContain('is-ranking-focused');
  expect(html).not.toContain('live-ranking-chart-summary');
  expect(html).toContain('class="live-trend-point is-ok is-selected"');
  const drawer = renderToStaticMarkup(<VehicleDetailDrawer
    item={{section:'center',vehicle:centerVehicles[0]}} missing={false}
    position={1} onClose={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(drawer).toContain('S-NO-001');
  expect(drawer).toContain('role="dialog"');
});

it('unlocks Ranking focus even when navigating to another line or clicking the same chart point',()=>{
  const anotherLine=chartPointNavigation('arm',snapshots.arm!.vehicles[0]);
  expect(anotherLine.rankingGraphSelection).toBeNull();
  expect(anotherLine.drawerSelection).toEqual({section:'arm',repTopId:'4'});
  expect(anotherLine.rankingSection).toBe('arm');
  const samePoint=chartPointNavigation('center',centerVehicles[1]);
  expect(samePoint.rankingGraphSelection).toBeNull();
  expect(samePoint.drawerSelection).toEqual({section:'center',repTopId:'2'});
  expect(toggleRankingGraphSelection(null,{section:'center',repTopId:'2',pointId:'p1'}))
    .toEqual({section:'center',repTopId:'2',pointId:'p1'}); // can reselect Ranking later
});

it('highlights exactly the selected real Serial point and X label without changing its NG status',()=>{
  const html=renderToStaticMarkup(<DefectTrendChart section="center" vehicles={centerVehicles}
    rankingHighlightedId="2" rankingPointLabel="ตรวจสอบจุด 1" onSelect={()=>{}}/>);
  expect(html).toContain('class="live-trend-wrap is-ranking-focused"');
  expect(html.match(/is-rank-highlighted/g)).toHaveLength(2);
  expect(html).toContain('data-rep-top-id="2"');
  expect(html).toContain('aria-current="true"');
  expect(html).toContain('เลือกจาก Ranking จุดตรวจ ตรวจสอบจุด 1');
  expect(html).toContain('NG พบ Defect');
  expect(html).toContain('class="live-trend-point is-ng is-rank-highlighted"');
});

it('does not dim the normal graph when no Ranking Serial was selected',()=>{
  const normal=renderToStaticMarkup(<DefectTrendChart section="center" vehicles={centerVehicles} onSelect={()=>{}}/>);
  expect(normal).toContain('class="live-trend-wrap"');
  expect(normal).not.toContain('is-ranking-focused');
  expect(normal).not.toContain('is-rank-highlighted');
  expect(normal.match(/class="live-trend-point /g)).toHaveLength(centerVehicles.length);
});

it('does not dim or highlight a different or missing report ID',()=>{
  const unrelated=renderToStaticMarkup(<DefectTrendChart section="arm"
    vehicles={[vehicle(20,'ok'),vehicle(21,'ng',[point])]}
    rankingHighlightedId="2" onSelect={()=>{}}/>);
  expect(unrelated).not.toContain('is-ranking-focused');
  expect(unrelated).not.toContain('is-rank-highlighted');
  expect(unrelated).toContain('OK 1 คัน');
  expect(unrelated).toContain('NG 1 คัน');
});

it('shows the exact selected inspection point beneath the Line chart without a Drawer',()=>{
  const found=resolveRankingGraphSelection(snapshots,{section:'center',repTopId:'2',pointId:'p2'});
  const html=renderToStaticMarkup(<LineCard section="center" snapshot={snapshots.center}
    loading={false} error={null} rankingSelection={found} onSelect={()=>{}}/>);
  expect(html).toContain('เบอร์รถที่เลือก: S-NO-002');
  expect(html).toContain('จุดตรวจที่พบ Defect:');
  expect(html).toContain('ตรวจสอบจุด 2');
  expect(html).toContain('Model:');
  expect(html).toContain('is-rank-highlighted');
  expect(html).not.toContain('role="dialog"');
});

it('removes ranking highlight when the Serial leaves latest-30 and shows a truthful warning',()=>{
  const removed: LiveSnapshot = {...snapshots.center!,vehicles:[centerVehicles[0],centerVehicles[2]]};
  const current={...snapshots,center:removed};
  expect(resolveRankingGraphSelection(current,{section:'center',repTopId:'2',pointId:'p1'})).toBeNull();
  const html=renderToStaticMarkup(<LineCard section="center" snapshot={removed} loading={false}
    error={null} rankingExpired onSelect={()=>{}}/>);
  expect(html).toContain('ไม่อยู่ใน 30 เบอร์ล่าสุด');
  expect(html).not.toContain('is-rank-highlighted');
});

it('offers the detail panel for any graph point, not only NG',()=>{
  const html=renderToStaticMarkup(<SelectedVehiclePanel selection={null} position={0} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('กดจุดบนกราฟเพื่อดูรายละเอียดผลตรวจของเบอร์รถ');
  expect(html).not.toContain('กดจุด NG สีแดงบนกราฟ');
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
  expect(invalid).toContain('ข้อมูลการตรวจบางจุดผิดปกติ');
  expect(invalid).not.toContain('ค่า MIN/MAX ของบางจุดไม่ถูกต้อง');
  expect(invalid).not.toContain('รอตรวจสอบ');
  const invalidActual:LiveVehicle={...vehicle(6,'unknown'),invalid_bounds:false};
  const actualHtml=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'center',vehicle:invalidActual}}
    position={6} onOpenDetailed={()=>{}}/>);
  expect(actualHtml).toContain('ข้อมูลการตรวจบางจุดผิดปกติ');
  expect(actualHtml).not.toContain('ค่า MIN/MAX ของบางจุดไม่ถูกต้อง');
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

it('shows fetch time and confirmed counts without a last inspection time',()=>{
  for (const section of ['center','arm'] as const) {
    const html=renderToStaticMarkup(<LineCard section={section} snapshot={snapshots[section]}
      loading={false} error={null} lastSuccessfulFetch={Date.parse('2026-11-04T09:00:00+07:00')} onSelect={()=>{}}/>);
    expect(html).not.toContain('บันทึกผลตรวจล่าสุด:');
    expect(html).toContain('NG ' + snapshots[section]!.ng_count + ' คัน');
    expect(html).toContain('ดึงข้อมูลสำเร็จ:');
    expect(html).toContain('Defect Monitoring · ผลตรวจตามเบอร์รถ');
  }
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

it('shows BOOM with the other stations and explains the confirmed sync refresh',()=>{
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
  expect(page).not.toContain('Waiting for Data');
  expect(page).toContain('เมื่อยืนยันการซิงค์สำเร็จ');
  expect(page).toContain('รวมทุก Model');
  expect(page).toContain('แสดงสูงสุด 30 คู่ Model และ Serial ล่าสุดต่อไลน์');
  expect(page).not.toContain('เลือกผลตรวจล่าสุดต่อเบอร์รถ (Serial)');
  expect(page).not.toContain('role="dialog"');
});
