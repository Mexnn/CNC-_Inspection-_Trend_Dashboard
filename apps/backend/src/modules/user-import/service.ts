import { createHash } from 'node:crypto';
import type { DecodedImportRow, ImportErrorDto, ImportValidationResult } from './contracts.js';
import { ImportProblem } from './contracts.js';
import { decodeUserImportWorkbook, InvalidImportWorkbook } from './decoder.js';
import { importBatchDto, type ImportRepository } from './repository.js';
import type { ImportStorage } from './storage.js';
import { validateImportRows } from './validation.js';

export const publicImportCode = (code: string) => code === 'DUPLICATE_IN_DATABASE' ? 'DUPLICATE_IN_DB' : code;
export function importMessage(code: string, column?: string): string {
  if (code === 'UNAUTHENTICATED') return 'กรุณาเข้าสู่ระบบอีกครั้ง';
  if (code === 'CSRF_REJECTED') return 'คำขอหมดอายุหรือมาจากแหล่งที่ไม่อนุญาต กรุณาเปิดหน้าใหม่';
  if (code === 'SERVICE_UNAVAILABLE') return 'ระบบยังไม่พร้อมใช้งาน กรุณาลองใหม่ภายหลัง';
  if (code === 'IMPORT_WORKER_UNAVAILABLE') return 'ตัวประมวลผลงานยังไม่พร้อม กรุณาลองใหม่ภายหลัง';
  if (code === 'IMPORT_FILE_INTEGRITY_FAILED') return 'ไฟล์นำเข้าไม่ตรงกับพรีวิว กรุณายกเลิกและอัปโหลดใหม่';
  if (code === 'INVALID_REQUEST') return 'คำขอไม่ถูกต้อง';
  if (code === 'INVALID_MULTIPART') return 'กรุณาอัปโหลดไฟล์เพียงหนึ่งไฟล์ในช่อง file';
  if (code === 'EMPTY_IMPORT') return 'ไฟล์ Excel ยังไม่มีรายชื่อ กรุณากรอกข้อมูลตั้งแต่แถวที่ 6 ในเทมเพลตภาษาไทย หรือแถวที่ 2 ในเทมเพลตภาษาอังกฤษเดิม';
  if (code === 'INVALID_HEADERS') return 'กรุณาใช้เทมเพลตภาษาไทยที่มีหัวตาราง รหัสพนักงาน / ชื่อ / นามสกุล ในแถวที่ 5 หรือเทมเพลตภาษาอังกฤษเดิมที่มีหัวตาราง employee_id / full_name หรือ employee_id / first_name / last_name ในแถวที่ 1';
  if (code === 'INVALID_WORKSHEET_COUNT') return 'ไฟล์ต้องมีชีต Users เพียงหนึ่งชีต';
  if (code === 'FORMULA_NOT_ALLOWED') return 'ไฟล์มีสูตร Excel กรุณากรอกข้อมูลเป็นข้อความหรือค่าปกติเท่านั้น';
  if (code === 'UPLOAD_TIMEOUT') return 'หมดเวลารับไฟล์ กรุณาลองใหม่';
  if (code === 'DUPLICATE_IN_FILE') return 'รหัสพนักงานซ้ำภายในไฟล์ ทุกแถวของรหัสนี้ไม่ผ่าน';
  if (code === 'DUPLICATE_IN_DB' || code === 'DUPLICATE_IN_DATABASE') return 'รหัสพนักงานมีอยู่ในระบบแล้ว รวมบัญชีที่ปิดใช้งาน';
  if (code.startsWith('EMPLOYEE_ID')) return 'รหัสพนักงานต้องเป็นตัวเลข 1–100 หลัก';
  if (code === 'FULL_NAME_REQUIRED' && column === 'first_name') return 'กรุณากรอกชื่อ';
  if (code === 'FULL_NAME_REQUIRED' && column === 'last_name') return 'กรุณากรอกนามสกุล';
  if (code.startsWith('FULL_NAME')) return 'ชื่อ-นามสกุลต้องเป็นข้อความที่ไม่ว่างและยาวไม่เกิน 150 ตัวอักษร';
  if (code === 'IMPORT_STATE_CONFLICT') return 'สถานะงานเปลี่ยนแล้ว หรือพ้นระยะเวลารอ กรุณาตรวจสอบประวัติ';
  if (code === 'FORBIDDEN') return 'คุณไม่มีสิทธิ์ดำเนินการกับงานนี้';
  if (code === 'NOT_FOUND') return 'ไม่พบงานนำเข้าที่ระบุ';
  if (code === 'IMPORT_BUSY' || code === 'RATE_LIMITED') return 'ระบบกำลังรับไฟล์ กรุณาลองใหม่ภายหลัง';
  if (code === 'FILE_TOO_LARGE') return 'ขนาดไฟล์ต้องไม่เกิน 5 MiB';
  if (code === 'IMPORT_PREVIEW_UNAVAILABLE') return 'ไม่สามารถอ่านพรีวิวได้ กรุณาตรวจสอบประวัติหรือติดต่อผู้ดูแล';
  if (code === 'IMPORT_STORAGE_FAILED' || code === 'IMPORT_PROCESSING_FAILED') return 'ไม่สามารถเตรียมไฟล์นำเข้าได้ กรุณาลองใหม่';
  return 'ข้อมูลหรือรูปแบบไฟล์ไม่ถูกต้อง กรุณาใช้ไฟล์แม่แบบ .xlsx ที่มีไม่เกิน 5,000 แถว';
}
const pagination = (page: number, size: number, total: number) => ({ page, page_size: size, total_rows: total, total_pages: Math.ceil(total / size) });

export function createImportService(repo: ImportRepository, storage: ImportStorage, decode: typeof decodeUserImportWorkbook = decodeUserImportWorkbook) {
  const batch = async (id: string) => { const result = await repo.get(id); if (!result) throw new ImportProblem('NOT_FOUND', 404); return result; };
  return {
    async confirm(id: string, actor: string) {
      const current = await batch(id);
      if (current.uploadedByUserId.toString() !== actor) throw new ImportProblem('FORBIDDEN', 403);
      if (current.status !== 'awaiting_confirmation') throw new ImportProblem('IMPORT_STATE_CONFLICT', 409, importBatchDto(current));
      try { await storage.read(id, current.fileSha256 ?? ''); }
      catch {
        // Another confirm may already have completed and cleaned the snapshot.
        const latest = await batch(id);
        if (latest.status !== 'awaiting_confirmation') throw new ImportProblem('IMPORT_STATE_CONFLICT', 409, importBatchDto(latest));
        throw new ImportProblem('IMPORT_FILE_INTEGRITY_FAILED', 503);
      }
      try { return { batch: importBatchDto(await repo.confirm(id, actor, current.fileSha256 ?? '')) }; }
      catch (error) {
        if (error instanceof ImportProblem && error.batch?.status === 'cancelled') await storage.remove(id);
        throw error;
      }
    },
    async upload(actor: string, file: { bytes: Buffer; fileName: string }) {
      const created = await repo.create(actor, file.fileName), id = created.userImportBatchId.toString();
      let snapshotWritten = false;
      try {
        let rows: DecodedImportRow[] = [], result: ImportValidationResult;
        const fileErrors: ImportErrorDto[] = [];
        try {
          if (!/\.xlsx$/i.test(file.fileName)) throw new InvalidImportWorkbook('INVALID_FILE_EXTENSION');
          rows = await decode(file.bytes);
          const ids = rows.map(row => typeof row.employee_id === 'number' ? String(row.employee_id) : typeof row.employee_id === 'string' ? row.employee_id.trim() : '').filter(id => /^[0-9]{1,100}$/.test(id));
          result = validateImportRows(rows, await repo.existingIds([...new Set(ids)]));
        } catch (error) {
          if (!(error instanceof InvalidImportWorkbook)) throw error;
          result = { rows: [], total_rows: 0, valid_rows: 0, invalid_rows: 0, duplicate_rows: 0, skipped_blank_rows: 0, batch_errors: [] };
          fileErrors.push({ excel_row_number: null, employee_id_raw: null, column_name: null, error_stage: 'FILE', error_code: error.code, error_message_th: importMessage(error.code) });
        }
        const rawIds = new Map(rows.map(row => [row.excel_row_number, typeof row.employee_id === 'string' || typeof row.employee_id === 'number' ? [...String(row.employee_id)].filter(character => character !== String.fromCharCode(0) && !(character.length === 1 && character.charCodeAt(0) >= 0xd800 && character.charCodeAt(0) <= 0xdfff)).join('').slice(0, 200) : null]));
        const errors: ImportErrorDto[] = [...fileErrors, ...result.batch_errors.map(error => ({ excel_row_number: null, employee_id_raw: null, column_name: null, error_stage: 'FILE', error_code: error.code, error_message_th: importMessage(error.code) })), ...result.rows.flatMap(row => row.errors.map(error => ({ excel_row_number: row.excel_row_number, employee_id_raw: rawIds.get(row.excel_row_number) ?? null, column_name: error.column, error_stage: 'VALIDATE', error_code: publicImportCode(error.code), error_message_th: importMessage(error.code, error.column) })))];
        const counts = new Map<string, number>(); errors.forEach(error => counts.set(error.error_code, (counts.get(error.error_code) ?? 0) + 1));
        const summary = counts.size ? [...counts].map(([code, count]) => `${code}:${count}`).join('; ') : null;
        const hash = createHash('sha256').update(file.bytes).digest('hex');
        if (result.valid_rows) {
          try { await storage.write(id, file.bytes, result); snapshotWritten = true; } catch { throw new ImportProblem('IMPORT_STORAGE_FAILED', 503); }
        }
        const completed = await repo.complete(id, result, hash, errors, summary);
        if (completed.status !== 'awaiting_confirmation' && snapshotWritten) { await storage.remove(id); snapshotWritten = false; }
        return { batch: importBatchDto(completed) };
      } catch (error) {
        const code = error instanceof ImportProblem ? error.code : 'IMPORT_PROCESSING_FAILED';
        // If DB is unavailable the validating row remains owned for Task3 crash reconciliation.
        try { await repo.fail(id, code); } finally { if (snapshotWritten) await storage.remove(id); }
        throw new ImportProblem(code, 503);
      }
    },
    async detail(id: string) { return { batch: importBatchDto(await batch(id)) }; },
    async list(page: number) { const result = await repo.list(page); return { batches: result.batches.map(importBatchDto), pagination: pagination(page, 20, result.total) }; },
    async preview(id: string, page: number) {
      const current = await batch(id);
      if (current.status !== 'awaiting_confirmation') throw new ImportProblem('IMPORT_STATE_CONFLICT', 409);
      let snapshot: ImportValidationResult;
      try { snapshot = await storage.read(id, current.fileSha256 ?? ''); } catch { throw new ImportProblem('IMPORT_PREVIEW_UNAVAILABLE', 503); }
      return { batch: importBatchDto(current), rows: snapshot.rows.slice((page - 1) * 50, page * 50).map(row => ({ ...row, errors: row.errors.map(error => ({ ...error, code: publicImportCode(error.code), message_th: importMessage(error.code, error.column) })) })), pagination: pagination(page, 50, snapshot.total_rows), duplicate_rows: snapshot.duplicate_rows, skipped_blank_rows: snapshot.skipped_blank_rows };
    },
    async errors(id: string, page: number) {
      const current = await batch(id), result = await repo.errors(id, page);
      return { batch: importBatchDto(current), errors: result.errors, pagination: pagination(page, 50, result.total), details_expired: result.total === 0 && current.errorSummary !== null && current.startedAt.getTime() < Date.now() - 90 * 86_400_000 };
    },
    async cancel(id: string, actor: string) {
      const current = await repo.cancel(id, actor);
      try { await storage.remove(id); } catch { throw new ImportProblem('IMPORT_STORAGE_FAILED', 503); }
      return { batch: importBatchDto(current) };
    },
    async activity(id: string, actor: string) { return { batch: importBatchDto(await repo.activity(id, actor)) }; },
  };
}
export type ImportService = ReturnType<typeof createImportService>;
