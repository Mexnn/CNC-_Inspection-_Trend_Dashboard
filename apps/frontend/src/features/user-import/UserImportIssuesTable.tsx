import type { ImportErrorRow } from './user-import-types';

/** Explain the human-readable cause first; preserve every original technical field. */
export function UserImportIssuesTable({ rows }: { rows: ImportErrorRow[] }) {
 return <div className="table-wrap import-detail-issues-table" tabIndex={0} aria-label="ตารางรายการปัญหาจาก Excel เลื่อนแนวนอน">
  <table>
   <thead><tr>
    <th scope="col">แถวใน Excel / พนักงาน</th>
    <th scope="col">สาเหตุที่ระบบแจ้ง</th>
    <th scope="col">จุดที่พบปัญหา</th>
   </tr></thead>
   <tbody>{rows.map((row, index) => <tr key={row.excel_row_number + '-' + row.error_code + '-' + index}>
    <td><span className="import-detail-row-number">แถว {row.excel_row_number ?? '—'}</span>
     <span className="import-detail-row-subtle">รหัสพนักงาน: {row.employee_id_raw ?? '—'}</span></td>
    <td><span className="import-detail-reason">{row.error_message_th}</span>
     <code className="import-detail-reason-code">{row.error_code}</code></td>
    <td><span className="import-detail-column-name">{row.column_name || 'ไม่ระบุคอลัมน์'}</span>
     <span className="import-detail-row-subtle">ขั้นตอน: {row.error_stage}</span></td>
   </tr>)}</tbody>
  </table>
 </div>;
}
