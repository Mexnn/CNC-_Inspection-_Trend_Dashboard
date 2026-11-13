import { useCallback, useState } from 'react';
import { ClipboardCopy, Eye, ShieldCheck } from 'lucide-react';
import { SystemErrorDebugModal } from './SystemErrorDebugModal';
import type { SystemErrorRecord } from './system-error-service';
import { diagnoseSystemError, diagnosticContext, formatErrorDebugInfo, errorSeverityLabel, errorSourceLabel } from './system-error-diagnostics';

const priorityLabels={context:'ตรวจสอบบริบท',review:'ควรตรวจสอบ',urgent:'เร่งตรวจ'} as const;
const categoryLabels={authentication:'Authentication',authorization:'Security',database:'Database',worker:'Worker',frontend:'Frontend',application:'Application'} as const;
const thaiTime = (value: string) => new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));

export function SystemErrorDetail({ record, onClose }: {
  record: SystemErrorRecord | null; onClose: () => void;
}) {
  const [copied, setCopied] = useState('');
  const [expanded, setExpanded] = useState(false);
  const closeExpanded = useCallback(() => setExpanded(false), []);
  const diagnosis = record ? diagnoseSystemError(record) : null;
  const context = record ? diagnosticContext(record) : [];

  async function copyDebug() {
    if (!record) return;
    const text = formatErrorDebugInfo(record);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied('คัดลอกข้อมูลสำหรับตรวจสอบแล้ว');
        return;
      }
    } catch { /* HTTP LAN may not expose the secure clipboard API. */ }
    const temporary = document.createElement('textarea');
    temporary.value = text;
    temporary.setAttribute('readonly', '');
    temporary.style.position = 'fixed';
    temporary.style.opacity = '0';    document.body.appendChild(temporary);
    temporary.select();
    const success = document.execCommand('copy');
    temporary.remove();
    setCopied(success ? 'คัดลอกข้อมูลสำหรับตรวจสอบแล้ว' : 'ไม่สามารถคัดลอกอัตโนมัติได้');
  }

  return <>
    <section className="system-error-detail" role="dialog" aria-modal={!expanded} aria-hidden={expanded} aria-label="รายละเอียดข้อผิดพลาด">
    <div className="system-errors-panel-title">
      <strong>รายละเอียดเหตุการณ์</strong>
      <button className="button secondary" onClick={onClose} type="button">ปิด</button>
    </div>
    {!record ? <p role="status">กำลังโหลดรายละเอียด…</p> : <>
      <div className="system-error-evidence">
        <span className="system-error-evidence-label">ERROR CODE · บันทึกจาก PostgreSQL</span>
        <pre aria-label="รหัสข้อผิดพลาด"><code>{record.error_code ?? 'ไม่มีรหัสข้อผิดพลาดในเหตุการณ์นี้'}</code></pre>
        <p>{diagnosis?.meaning}</p>
        <p className="system-health-context-note">ประเภทและลำดับการตรวจสอบไม่ได้หมายความว่าเหตุการณ์ได้รับการแก้ไขหรือปิดแล้ว</p>
        <div className="system-error-evidence-actions">
          <button className="button secondary system-error-view" type="button" onClick={() => setExpanded(true)}>
            <Eye size={15} aria-hidden="true"/> ดูข้อมูลเพิ่มเติม
          </button>
          <button className="button secondary system-error-copy" type="button" onClick={() => { void copyDebug(); }}>
            <ClipboardCopy size={15} aria-hidden="true"/> คัดลอกข้อมูลสำหรับ Debug
          </button>
        </div>
        {copied && <small role="status">{copied}</small>}
      </div>
      <div className="system-error-guidance">
        <h3>เริ่มตรวจสอบจากตรงไหน</h3>
        <p>{diagnosis?.guidance}</p>
        {diagnosis?.emitter && <div><span>ไฟล์ที่ส่งรหัสเหตุการณ์</span><code>{diagnosis.emitter}</code></div>}
        {diagnosis?.componentFile && <div><span>โฟลเดอร์ของส่วนที่รายงาน</span><code>{diagnosis.componentFile}</code></div>}
        <p className="system-error-limit"><ShieldCheck size={16} aria-hidden="true"/> บันทึกนี้ไม่ได้เก็บ Exception Stack หรือบรรทัด Source ที่ผิดพลาด จึงไม่สามารถแสดงโค้ดต้นเหตุที่แน่นอนได้</p>
      </div>      <h3 className="system-error-metadata-title">หลักฐานประกอบเหตุการณ์</h3>
      <dl className="system-error-metadata">
        {([
          ['เลขอ้างอิง', record.error_log_id],
          ['เวลาที่เกิด', thaiTime(record.occurred_at)],
          ['ระดับความรุนแรง', errorSeverityLabel(record.severity)],
          ['ประเภทเหตุการณ์',record.category?categoryLabels[record.category]:'ยังไม่ได้จำแนก'],
          ['แนวทางจัดลำดับ',record.priority?priorityLabels[record.priority]:'ยังไม่ได้จำแนก'],
          ['แหล่งที่มา', errorSourceLabel(record.source)],
          ['Request ID', record.request_id ?? 'ไม่มีข้อมูล'],
          ['เส้นทาง', record.page_path ?? 'ไม่มีข้อมูล'],
          ['HTTP Status', record.http_status?.toString() ?? 'ไม่มีข้อมูล'],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        {context.map(({label,value}) => <div key={label}><dt>{label}</dt><dd><code>{value}</code></dd></div>)}
      </dl>
    </>}
    </section>
    {expanded && record && <SystemErrorDebugModal record={record} onClose={closeExpanded}
      onCopy={() => { void copyDebug(); }} copied={copied}/>}
  </>;
}
