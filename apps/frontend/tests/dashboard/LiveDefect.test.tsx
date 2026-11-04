import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DefectRanking, LineCard, LiveDefectPage, SelectedVehiclePanel, StatusMatrix, VehicleDetailDrawer, vehiclesForPoint } from '../../src/features/live/LiveDefectPage';
import type { LiveSnapshot, LiveVehicle } from '../../src/features/live/live-types';

const row = (id: string, status: LiveVehicle['status'], defects: LiveVehicle['defects'] = []): LiveVehicle => ({
  rep_top_id: id, serial: `SERIAL-${id}`, model: 'Model A',
  registered_at_local: `2026-11-03T09:${id.padStart(2, '0')}:00.000000`,
  status, defects, invalid_bounds: status === 'unknown',
});
const p1 = { point_id: 'p1', label: 'จุดตรวจ 1' };
const p2 = { point_id: 'p2', label: 'จุดตรวจ 2' };
const snapshots: Record<'center'|'arm', LiveSnapshot | null> = {
  center: {
    section: 'center', count: 3, ok_count: 1, ng_count: 2, unknown_count: 0,
    latest_registered_at_local: '2026-11-03T09:03:00.000000',
    vehicles: [row('1','ok'), row('2','ng',[p1,p2]), row('3','ng',[p1])],
    top_defects: [{...p1,count:2},{...p2,count:1}],
  },
  arm: {
    section: 'arm', count: 1, ok_count: 0, ng_count: 1, unknown_count: 0,
    latest_registered_at_local: '2026-11-03T09:03:00.000000',
    vehicles: [row('4','ng',[p2])],
    top_defects: [{...p2,count:1}],
  },
};

it('shows clickable OK/NG tiles and labels invalid specifications without pending-upload wording', () => {
  const vehicles = [row('1','ok'),row('2','ng',[p1,p2]),row('3','unknown')];
  const html = renderToStaticMarkup(<StatusMatrix section="center" vehicles={vehicles} onSelect={() => {}}/>);
  expect(html.match(/<button /g)).toHaveLength(3);
  expect(html).toContain('CENTER คันที่ 2 Serial SERIAL-2: พบ Defect');
  expect(html).toContain('is-ok');
  expect(html).toContain('is-ng');
  expect(html).toContain('is-unknown');
  expect(html).toContain('ค่ามาตรฐานผิดปกติ');
  expect(html).not.toContain('รอตรวจสอบ');
  expect(html).toContain('>1</span>');
  expect(html).toContain('>3</span>');
  expect(html).toContain('live-tile-status');
  expect(html).toContain('lucide-check');
  expect(html).toContain('lucide-circle-alert');
  expect(html).toContain('lucide-circle-help');
  expect(html).not.toContain('live-bead-stem');
  expect(html.indexOf('SERIAL-1')).toBeLessThan(html.indexOf('SERIAL-2'));
  expect(html.indexOf('SERIAL-2')).toBeLessThan(html.indexOf('SERIAL-3'));
  expect(html).toContain('aria-pressed="false"');
});

it('renders exactly 30 numbered clickable tiles, with no heartbeat stems', () => {
  const vehicles = Array.from({length:30},(_,index)=>row(String(index+1),index===29?'ng':'ok',index===29?[p1]:[]));
  const html = renderToStaticMarkup(<StatusMatrix section="arm" vehicles={vehicles} onSelect={()=>{}}/>);
  expect(html.match(/<button /g)).toHaveLength(30);
  expect(html).toContain('>1</span>');
  expect(html).toContain('>30</span>');
  expect(html).toContain('ARM คันที่ 30 Serial SERIAL-30: พบ Defect');
  expect(html).not.toContain('live-bead-stem');
  expect(html).not.toContain('ค่ามาตรฐานผิดปกติ');
  expect(html).not.toContain('รอตรวจสอบ');
});

it('highlights ranking-matched NG vehicles without removing surrounding OK/NG timeline positions', () => {
  const html=renderToStaticMarkup(<StatusMatrix section="center" vehicles={snapshots.center!.vehicles}
    focusedPointId="p1" selectedId="2" onSelect={()=>{}}/>);
  expect(html.match(/<button /g)).toHaveLength(3);
  expect(html).toContain('is-selected');
  expect(html).toContain('is-dimmed');
  expect(vehiclesForPoint(snapshots.center!.vehicles, 'p1').map(v=>v.serial)).toEqual(['SERIAL-2','SERIAL-3']);
  expect(vehiclesForPoint(snapshots.arm!.vehicles, 'p1')).toHaveLength(0);
});

it('displays all failed inspection points for a selected vehicle and a truthful manual Detailed Analysis link', () => {
  const vehicle=snapshots.center!.vehicles[1];
  const html=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'center',vehicle}}
    position={2} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('SERIAL-2');
  expect(html).toContain('พบ Defect 2 จุด');
  expect(html).toContain('จุดตรวจ 1');
  expect(html).toContain('จุดตรวจ 2');
  expect(html).toContain('เปิด Detailed Analysis');
  expect(html).toContain('ยังต้องเลือก Section / วันที่ / Model / จุดตรวจเอง');
});

it('keeps OK/unknown status honest and does not fabricate defect lists', () => {
  const ok=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'arm',vehicle:row('1','ok')}}
    position={1} onOpenDetailed={()=>{}}/>);
  const unknown=renderToStaticMarkup(<SelectedVehiclePanel selection={{section:'center',vehicle:row('1','unknown')}}
    position={1} onOpenDetailed={()=>{}}/>);
  expect(ok).toContain('ไม่พบ Defect ในจุดตรวจที่มีข้อมูลครบ');
  expect(unknown).toContain('ไม่สามารถสรุปผล OK/NG');
  expect(unknown).toContain('ค่ามาตรฐานผิดปกติ');
  expect(unknown).not.toContain('รอตรวจสอบ');
  expect(ok).not.toContain('พบ Defect 2 จุด');
});

it('ranks distinct affected cars per point within Center, without mixing in ARM', () => {
  const html=renderToStaticMarkup(<DefectRanking snapshots={snapshots} section="center"
    onSection={()=>{}} focusedPoint={{section:'center',pointId:'p1'}} onPoint={()=>{}} onVehicle={()=>{}}/>);
  expect(html).toContain('จุดตรวจ 1');
  expect(html).toContain('2 คัน');
  expect(html).toContain('1 คัน');
  expect(html).toContain('SERIAL-2');
  expect(html).toContain('SERIAL-3');
  expect(html).not.toContain('SERIAL-4');
  expect(html).toContain('ล้างตัวกรอง');
});

it('renders an accessible click-driven right-side detail dialog with full NG points',()=>{
  const html=renderToStaticMarkup(<VehicleDetailDrawer
    item={{section:'center',vehicle:snapshots.center!.vehicles[1]}}
    missing={false} position={2} onClose={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('aria-modal="true"');
  expect(html).toContain('live-drawer');
  expect(html).toContain('aria-label="ปิดรายละเอียด"');
  expect(html).toContain('SERIAL-2');
  expect(html).toContain('จุดตรวจ 1');
  expect(html).toContain('จุดตรวจ 2');
  expect(html).toContain('เปิด Detailed Analysis');
});

it('shows a non-stale replacement message when the selected vehicle leaves latest 30',()=>{
  const html=renderToStaticMarkup(<VehicleDetailDrawer
    item={null} missing={true} position={0} onClose={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('ไม่อยู่ใน Latest 30 แล้ว');
  expect(html).not.toContain('SERIAL-2');
});

it('distinguishes latest inspection timestamp from last successful database fetch', () => {
  const html = renderToStaticMarkup(<LineCard section="center" snapshot={snapshots.center}
    loading={false} error={null} lastSuccessfulFetch={Date.parse('2026-11-04T09:00:00+07:00')} onSelect={()=>{}}/>);
  expect(html).toContain('บันทึกผลตรวจล่าสุด: 2026-11-03 09:03:00');
  expect(html).toContain('ดึงข้อมูลสำเร็จ:');
  expect(html).toContain('NG <strong>2 คัน');
  expect(html).not.toContain('รอตรวจสอบ');
});

it('shows initial load failure separately from an empty complete-inspection result', () => {
  const failed = renderToStaticMarkup(<LineCard section="arm" snapshot={null}
    loading={false} error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSelect={()=>{}}/>);
  expect(failed).toContain('โหลดผลตรวจของ ARM ไม่สำเร็จ');
  expect(failed).not.toContain('ไม่พบคันที่มีข้อมูลครบทุกจุดตรวจ');
  const empty: LiveSnapshot = {...snapshots.arm!, count:0, ng_count:0, vehicles:[], top_defects:[]};
  const emptyHtml = renderToStaticMarkup(<LineCard section="arm" snapshot={empty}
    loading={false} error={null} onSelect={()=>{}}/>);
  expect(emptyHtml).toContain('ไม่พบคันที่มีข้อมูลครบทุกจุดตรวจ');
  expect(emptyHtml).not.toContain('โหลดผลตรวจของ ARM ไม่สำเร็จ');
});

it('does not mistake a failed Ranking request for a clean inspection', () => {
  const emptySnapshots = {center:null,arm:null};
  const failed = renderToStaticMarkup(<DefectRanking snapshots={emptySnapshots} section="center"
    error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSection={()=>{}} focusedPoint={null} onPoint={()=>{}} onVehicle={()=>{}}/>);
  expect(failed).toContain('โหลด Ranking ของ CENTER ไม่สำเร็จ');
  expect(failed).not.toContain('ยังไม่พบ NG');
  const previous = renderToStaticMarkup(<DefectRanking snapshots={snapshots} section="center"
    error="เชื่อมต่อข้อมูลไม่สำเร็จ" onSection={()=>{}} focusedPoint={null} onPoint={()=>{}} onVehicle={()=>{}}/>);
  expect(previous).toContain('แสดง Ranking จากข้อมูลรอบก่อน');
  expect(previous).toContain('จุดตรวจ 1');
});

it('keeps CENTER and ARM separate, BOOM waiting, and all-model 15s auto refresh',()=>{
  const html=renderToStaticMarkup(<LiveDefectPage onSessionExpired={()=>{}} onOpenDetailed={()=>{}}/>);
  expect(html).toContain('CENTER');
  expect(html).toContain('ARM');
  expect(html).toContain('BOOM');
  expect(html).toContain('Waiting for Data');
  expect(html).toContain('15 วินาที');
  expect(html).toContain('รวมทุก Model');
  expect(html).not.toContain('SOURCE CONNECTED');
  expect(html).not.toContain('role="dialog"');
  expect(html).toContain('live-ranking-layout');
});
