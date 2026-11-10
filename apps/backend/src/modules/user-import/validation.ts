import type { DecodedImportRow, ImportColumn, ImportRowErrorCode, ImportRowError, ImportValidationResult } from './contracts.js';
export type { DecodedImportRow, ImportColumn, ImportRowErrorCode, ImportRowError, ValidatedImportRow, ImportValidationResult } from './contracts.js';

const isBlank = (value: unknown): boolean => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

function normalizeCell(value: unknown, column: ImportColumn): { value: string | null; errors: ImportRowError[] } {
  const reject = (code: ImportRowErrorCode) => ({ value: null, errors: [{ column, code }] });
  if (isBlank(value)) return reject(column === 'employee_id' ? 'EMPLOYEE_ID_REQUIRED' : 'FULL_NAME_REQUIRED');
  let text: string;
  if (typeof value === 'string') text = value.trim();
  else if (column === 'employee_id' && typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return reject('EMPLOYEE_ID_INVALID');
    text = String(value);
  } else return reject('UNSUPPORTED_CELL');
  if (text.startsWith('=')) return reject('FORMULA_NOT_ALLOWED');
  if (column === 'employee_id') {
    if (!/^[0-9]{1,100}$/.test(text)) return reject('EMPLOYEE_ID_INVALID');
  } else {
    // PostgreSQL UTF-8 text cannot store NUL or unpaired UTF-16 surrogates.
    if (text.includes('\0') || /[\ud800-\udfff]/u.test(text)) return reject('FULL_NAME_INVALID_TEXT');
    if ([...text].length > 150) return reject('FULL_NAME_TOO_LONG');
  }
  return { value: text, errors: [] };
}

export function validateImportRows(rows: readonly DecodedImportRow[], existingEmployeeIdsReadonlySet: ReadonlySet<string>): ImportValidationResult {
  const nonblank = rows.filter(row => !isBlank(row.employee_id) || !isBlank(row.full_name) || !isBlank(row.first_name) || !isBlank(row.last_name));
  const result: ImportValidationResult = {
    rows: [], total_rows: nonblank.length, skipped_blank_rows: rows.length - nonblank.length,
    valid_rows: 0, invalid_rows: nonblank.length, duplicate_rows: 0, batch_errors: [],
  };
  if (nonblank.length === 0) result.batch_errors.push({ code: 'EMPTY_IMPORT' });
  else if (nonblank.length > 5000) result.batch_errors.push({ code: 'TOO_MANY_ROWS' });
  else if (nonblank.some(row => !Number.isSafeInteger(row.excel_row_number) || row.excel_row_number < 2) || new Set(nonblank.map(row => row.excel_row_number)).size !== nonblank.length) result.batch_errors.push({ code: 'INVALID_ROW_NUMBER' });
  if (result.batch_errors.length) return result;

  const frequencies = new Map<string, number>();
  result.rows = nonblank.map(row => {
    const id = normalizeCell(row.employee_id, 'employee_id');
    const separate = 'first_name' in row || 'last_name' in row;
    const first = separate ? normalizeCell(row.first_name, 'first_name') : null;
    const last = separate ? normalizeCell(row.last_name, 'last_name') : null;
    const name = separate
      ? first?.value && last?.value
        ? normalizeCell(`${first.value} ${last.value}`, 'full_name')
        : {value:null, errors:[...(first?.errors ?? []), ...(last?.errors ?? [])]}
      : normalizeCell(row.full_name, 'full_name');
    if (id.value !== null) frequencies.set(id.value, (frequencies.get(id.value) ?? 0) + 1);
    return { excel_row_number: row.excel_row_number, employee_id: id.value, full_name: name.value, status: 'valid', errors: [...id.errors, ...name.errors] };
  });
  for (const row of result.rows) {
    if (row.employee_id !== null) {
      if ((frequencies.get(row.employee_id) ?? 0) > 1) row.errors.push({ column: 'employee_id', code: 'DUPLICATE_IN_FILE' });
      if (existingEmployeeIdsReadonlySet.has(row.employee_id)) row.errors.push({ column: 'employee_id', code: 'DUPLICATE_IN_DATABASE' });
    }
    const duplicate = row.errors.some(error => error.code === 'DUPLICATE_IN_FILE' || error.code === 'DUPLICATE_IN_DATABASE');
    row.status = duplicate ? 'duplicate' : row.errors.length ? 'invalid' : 'valid';
    if (row.status === 'valid') {
      result.valid_rows++;
      result.invalid_rows--;
    } else if (row.status === 'duplicate') result.duplicate_rows++;
  }
  return result;
}
