import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { SystemErrorTable, shortRequestId, copyIncidentRequestId } from '../../src/features/system-errors/SystemErrorTable';
import type { SystemErrorRecord } from '../../src/features/system-errors/system-error-service';

afterEach(() => vi.unstubAllGlobals());

const item: SystemErrorRecord = {
  error_log_id: '17',
  occurred_at: '2026-11-11T03:07:00.000Z',
  severity: 'critical',
  source: 'worker',
  error_code: 'WORKER_RUNTIME_FAILED',
  message_th: 'พบข้อผิดพลาดในการทำงานของระบบ',
  request_id: '35587377-ecf0-4b30-b078-1caf63a1c916',
  page_path: '/api/v1/admin/system-errors',
  http_status: 500,
  safe_context: null,
};

it('prioritizes event + Thai meaning in five-column report with Thai date and local Bangkok time', () => {
  const markup = renderToStaticMarkup(<SystemErrorTable items={[item]} onOpen={() => {}} />);
  expect(markup.match(/<th\s+scope="col"/g)).toHaveLength(5);
  for (const heading of ['วันและเวลา', 'เหตุการณ์และคำอธิบาย', 'ระดับ', 'แหล่งที่มา', 'การดำเนินการ']) {
    expect(markup).toContain(heading);
  }
  expect(markup).toContain('WORKER_RUNTIME_FAILED');
  expect(markup).toContain('Worker หยุดทำงานจากข้อผิดพลาดในกระบวนการ');
  expect(markup).toContain('11 พ.ย. 2569');
  expect(markup).toContain('10:07');
  expect(markup).toContain('ร้ายแรง');
  expect(markup).toContain('ตัวประมวลผล');
  expect(markup).toContain('Worker');
  expect(markup).toContain('ดูรายละเอียด');
});

it('shortens request IDs visually but retains full value for copy and title', () => {
  const markup = renderToStaticMarkup(<SystemErrorTable items={[item]} onOpen={() => {}} />);
  expect(shortRequestId(item.request_id)).toBe('35587377…c916');
  expect(shortRequestId('req_1')).toBe('req_1');
  expect(shortRequestId(null)).toBeNull();
  expect(markup).toContain('35587377…c916');
  expect(markup).toContain('title="' + item.request_id + '"');
  expect(markup).toContain('คัดลอก Request ID เต็ม');
  expect(markup).toContain('aria-label="คัดลอก Request ID ของ WORKER_RUNTIME_FAILED"');
});

it('uses modern clipboard when available', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', {clipboard:{writeText}});
  expect(await copyIncidentRequestId('req_123')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('req_123');
});

it('falls back to user-initiated copy when LAN HTTP has no navigator.clipboard', async () => {
  const textarea = {
    value: '', readOnly: false, style: {position:'',left:'',opacity:''},
    focus: vi.fn(), select: vi.fn(), remove: vi.fn(),
  };
  const appendChild = vi.fn();
  const execCommand = vi.fn().mockReturnValue(true);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('document', {body:{appendChild},createElement:vi.fn().mockReturnValue(textarea),execCommand});
  expect(await copyIncidentRequestId('req_456')).toBe(true);
  expect(textarea.value).toBe('req_456');
  expect(textarea.readOnly).toBe(true);
  expect(appendChild).toHaveBeenCalledWith(textarea);
  expect(textarea.select).toHaveBeenCalledOnce();
  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(textarea.remove).toHaveBeenCalledOnce();
});

it('handles missing Request ID and shows warning without fabricating technical evidence', () => {
  const unknown = {...item,error_log_id:'18',request_id:null,severity:'warning',source:'backend',error_code:'UNAUTHENTICATED'};
  const markup = renderToStaticMarkup(<SystemErrorTable items={[unknown]} onOpen={() => {}} />);
  expect(markup).toContain('ไม่มี Request ID');
  expect(markup).toContain('เฝ้าระวัง');
  expect(markup).toContain('Session หมดอายุ');
  expect(markup).not.toContain('คัดลอก Request ID ของ UNAUTHENTICATED');
});
