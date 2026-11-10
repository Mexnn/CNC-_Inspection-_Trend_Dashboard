/**
 * Input from a trusted decoder, not an XLSX/file validation boundary.
 * The adapter must retain physical worksheet row numbers (header is row 1),
 * preserve text IDs, and reject unsafe workbook content before calling validation.
 */
export interface DecodedImportRow {
  readonly excel_row_number: number;
  readonly employee_id: unknown;
  readonly full_name?: unknown;
  readonly first_name?: unknown;
  readonly last_name?: unknown;
}

export type ImportColumn = 'employee_id' | 'full_name' | 'first_name' | 'last_name';
export type ImportRowErrorCode = 'UNSUPPORTED_CELL' | 'FORMULA_NOT_ALLOWED' | 'EMPLOYEE_ID_REQUIRED' | 'EMPLOYEE_ID_INVALID' | 'FULL_NAME_REQUIRED' | 'FULL_NAME_TOO_LONG' | 'FULL_NAME_INVALID_TEXT' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_IN_DATABASE';
export interface ImportRowError { column: ImportColumn; code: ImportRowErrorCode }
export interface ValidatedImportRow {
  excel_row_number: number;
  employee_id: string | null;
  full_name: string | null;
  status: 'valid' | 'invalid' | 'duplicate';
  errors: ImportRowError[];
}

/**
 * Fully blank rows are excluded from total_rows and counted separately.
 * total_rows = valid_rows + invalid_rows for every result.
 * invalid_rows includes duplicate rows; duplicate_rows is a subset, counted once
 * per row even if it has both duplicate reasons or other validation errors.
 * On a batch error every nonblank row is unusable: invalid_rows = total_rows,
 * rows is empty, and duplicate_rows is zero because row validation did not run.
 * This is a validation result, not a persisted batch or HTTP response contract.
 */
export interface ImportValidationResult {
  rows: ValidatedImportRow[];
  total_rows: number;
  skipped_blank_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  batch_errors: { code: 'EMPTY_IMPORT' | 'TOO_MANY_ROWS' | 'INVALID_ROW_NUMBER' }[];
}

export type ImportStatus = 'validating' | 'awaiting_confirmation' | 'importing' | 'success' | 'partial' | 'validation_failed' | 'failed' | 'cancelled';
export interface ImportBatchDto {
  batch_id: string; uploaded_by_user_id: string; uploaded_by_employee_id: string | null; file_name: string; status: ImportStatus;
  started_at: string; preview_ready_at: string | null; last_activity_at: string;
  confirmed_at: string | null; finished_at: string | null; cancel_reason: string | null;
  total_rows: number; valid_rows: number; invalid_rows: number;
  inserted_count: number; skipped_count: number; failed_count: number; unprocessed_count: number;
  error_summary: string | null;
}
export interface ImportErrorDto {
  excel_row_number: number | null; employee_id_raw: string | null; column_name: string | null;
  error_stage: string; error_code: string; error_message_th: string;
}
export interface ImportPagination { page: number; page_size: number; total_rows: number; total_pages: number }
export class ImportProblem extends Error {
  constructor(public readonly code: string, public readonly httpStatus: number, public readonly batch?: ImportBatchDto) { super(code); }
}
