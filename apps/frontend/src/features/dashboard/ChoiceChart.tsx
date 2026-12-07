import { useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import type { DashboardResult, RangeResult } from './dashboard-types';
import { chartTimestamp, inspectionLabel } from './chart-display';
import { TablePagination, paginateRows } from './TablePagination';
import './charts.css';

type Choice = Extract<DashboardResult, {kind:'choice'}> | Extract<RangeResult, {kind:'choice'}>;
type Outcome = 'OK' | 'NG';
const outcome=(value:0|1|null)=>value===1?'OK':value===0?'NG':'N/A';

export function ChoiceChart({ result }: { result: Choice }) {
  const [selection, setSelection] = useState<Outcome | null>(null);
  const [page, setPage] = useState(1);
  const { ok_count, ng_count, valid_count, ng_percent } = result.summary;
  const ok_percent = result.summary && 'ok_percent' in result.summary && result.summary.ok_percent!==undefined ? result.summary.ok_percent : valid_count ? 100 * ok_count / valid_count : null;
  const rows = selection ? result.items.filter(item => outcome(item.value) === selection) : result.items;
  const paged = paginateRows(rows, page);
  const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
  const radius = 82;
  const circumference = 2 * Math.PI * radius;
  const okLength = valid_count ? circumference * ok_count / valid_count : 0;
  const ngLength = valid_count ? circumference * ng_count / valid_count : 0;
  function select(next: Outcome) {
    setSelection(previous => previous === next ? null : next);
    setPage(1);
  }
  function onRingKey(event: KeyboardEvent<SVGCircleElement>, next: Outcome) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select(next);
    }
  }

  return <section className="chart-view choice-view">
    <header className="chart-heading">
      <div><span className="chart-eyebrow">INSPECTION RESULTS</span><h2>สรุปผลการตรวจ OK / NG</h2><p>เปรียบเทียบสัดส่วนผลตรวจ พร้อมเลือกดูรถแต่ละกลุ่มได้</p></div>
      <span className="chart-context">{result.items.length} คัน · N/A {result.items.length-valid_count}</span>
    </header>
    {valid_count > 0 ? <div className="choice-layout">
      <div className="choice-donut-area">
        <div className="choice-ring">
          <svg viewBox="0 0 240 240" role="group" aria-label={`ผลตรวจทั้งหมด ${valid_count} คัน OK ${ok_count} คัน NG ${ng_count} คัน`}>
            <circle cx="120" cy="120" r={radius} stroke="#e7edf6" strokeWidth="23" fill="none"/>
            {ok_count > 0 && <circle className={`donut-segment donut-ok ${selection === 'NG' ? 'dimmed' : ''}`} style={{'--arc-length':`${okLength}px`, '--arc-gap':`${circumference-okLength}px`, '--arc-total':`${circumference}px`} as CSSProperties} cx="120" cy="120" r={radius} fill="none" stroke="#18865a" strokeWidth="23" strokeDasharray={`${okLength} ${circumference - okLength}`} transform="rotate(-90 120 120)" role="button" tabIndex={0} aria-pressed={selection === 'OK'} aria-label={`เลือกดู OK ${ok_count} คัน`} onClick={() => select('OK')} onKeyDown={event => onRingKey(event,'OK')}/>}
            {ng_count > 0 && <circle className={`donut-segment donut-ng ${selection === 'OK' ? 'dimmed' : ''}`} style={{'--arc-length':`${ngLength}px`, '--arc-gap':`${circumference-ngLength}px`, '--arc-total':`${circumference}px`} as CSSProperties} cx="120" cy="120" r={radius} fill="none" stroke="#c43b50" strokeWidth="23" strokeDasharray={`${ngLength} ${circumference - ngLength}`} strokeDashoffset={-okLength} transform="rotate(-90 120 120)" role="button" tabIndex={0} aria-pressed={selection === 'NG'} aria-label={`เลือกดู NG ${ng_count} คัน`} onClick={() => select('NG')} onKeyDown={event => onRingKey(event,'NG')}/>}
          </svg>
          <div className="ring-center" aria-hidden="true"><span>ตรวจทั้งหมด</span><strong>{valid_count}</strong><small>คัน</small></div>
        </div>
        <span className="choice-ring-hint">เลือกส่วนของวงกลมหรือการ์ดด้านข้าง</span>
      </div>
      <div className="choice-legend">
        <div className="choice-legend-heading"><strong>ผลการตรวจแยกประเภท</strong><span>จำนวน / สัดส่วน</span></div>
        <button type="button" className="choice-option" aria-pressed={selection === 'OK'} onClick={() => select('OK')}>
          <span className="choice-label"><i className="choice-mark ok"/><span>OK <small>ผ่านการตรวจ</small></span></span>
          <span className="choice-option-metric"><strong>{ok_count}</strong><small>คัน</small><b>{percent(ok_percent)}</b></span>
        </button>
        <button type="button" className="choice-option" aria-pressed={selection === 'NG'} onClick={() => select('NG')}>
          <span className="choice-label"><i className="choice-mark ng"/><span>NG <small>ไม่ผ่านการตรวจ</small></span></span>
          <span className="choice-option-metric"><strong>{ng_count}</strong><small>คัน</small><b>{percent(ng_percent)}</b></span>
        </button>
        <div className="choice-summary-track" aria-hidden="true">
          <span style={{width:`${valid_count ? ok_count / valid_count * 100 : 0}%`}}/>
          <span style={{width:`${valid_count ? ng_count / valid_count * 100 : 0}%`}}/>
        </div>
        <button type="button" className="choice-reset" disabled={selection===null} onClick={()=>{setSelection(null);setPage(1);}}>แสดงผลตรวจทั้งหมด</button>
      </div>
    </div> : <p className="chart-empty">ไม่มีข้อมูลผลตรวจ</p>}
    <div className="chart-table-heading">
      <div><h3>รายละเอียดผลตรวจ</h3><p>{selection ? `กำลังกรองรายการ ${selection}` : 'ข้อมูลรถตามลำดับล่าสุด'}</p></div>
      <span>{rows.length} รายการ</span>
    </div>
    {rows.length ? <>
      <p className="chart-scroll-hint">เลื่อนตารางไปด้านข้างเพื่อดูข้อมูลทั้งหมด</p>
      <div className="chart-table-wrap" tabIndex={0} aria-label="ตารางรายละเอียดผลตรวจ เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม">
        <table><thead><tr><th>ลำดับ</th><th>Serial</th><th>วันและเวลาตรวจ</th><th>เวลาลงทะเบียน</th><th>ผล</th></tr></thead>
          <tbody>{paged.items.map(item => <tr key={item.rep_top_id}>
            <td>{item.ordinal}</td><td>{item.serial}</td>
            <td>{inspectionLabel(item)}</td><td><time dateTime={item.registered_at_local??undefined} title={item.registered_at_local??undefined}>{chartTimestamp(item.registered_at_local)}</time></td>
            <td><span className={`chart-status ${item.value === 0 ? 'negative' : item.value === null ? 'neutral' : ''}`}>{outcome(item.value)}</span>{item.value_issue && <small> {item.value_issue==='MISSING_CHOICE'?'ไม่มีค่าผลตรวจ':'ค่าผลตรวจไม่ถูกต้อง'}</small>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <TablePagination total={rows.length} page={paged.page} onPageChange={setPage}/>
    </> : valid_count > 0 && <p className="chart-empty">ไม่มีรายการสำหรับผลตรวจที่เลือก</p>}
  </section>;
}
