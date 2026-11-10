import assert from 'node:assert/strict';
import { it } from 'node:test';
import { validateImportRows, type DecodedImportRow } from '../../src/modules/user-import/validation.js';

const row = (employee_id: unknown, full_name: unknown = 'ชื่อ ทดสอบ', excel_row_number = 2): DecodedImportRow => ({ employee_id, full_name, excel_row_number });
const validate = (rows: readonly DecodedImportRow[], existing: ReadonlySet<string> = new Set()) => {
  const result = validateImportRows(rows, existing);
  assert.equal(result.total_rows, result.valid_rows + result.invalid_rows);
  assert.ok(result.duplicate_rows <= result.invalid_rows);
  return result;
};

it('combines separately validated first and last names and rejects missing parts', () => {
  const result = validate([
    {excel_row_number:2, employee_id:'001', first_name:' สมชาย ', last_name:' ใจดี '},
    {excel_row_number:3, employee_id:'002', first_name:'Jane', last_name:''},
    {excel_row_number:4, employee_id:'003', first_name:'', last_name:'Doe'},
  ]);
  assert.equal(result.rows[0].full_name, 'สมชาย ใจดี');
  assert.equal(result.rows[0].status, 'valid');
  assert.equal(result.rows[1].status, 'invalid');
  assert.equal(result.rows[2].status, 'invalid');
  assert.equal(result.rows[1].errors[0].column, 'last_name');
  assert.equal(result.rows[2].errors[0].column, 'first_name');
});

it('validates each name separately and enforces the combined length', () => {
  const result=validate([
    {excel_row_number:2,employee_id:'1',first_name:'Jane',last_name:'=unsafe'},
    {excel_row_number:3,employee_id:'2',first_name:'A'.repeat(100),last_name:'B'.repeat(60)},
    {excel_row_number:4,employee_id:'3',first_name:123,last_name:'Smith'},
  ]);
  assert.ok(result.rows.every(row=>row.status==='invalid'));
  assert.equal(result.rows[0].errors[0].code,'FORMULA_NOT_ALLOWED');
  assert.equal(result.rows[1].errors[0].code,'FULL_NAME_TOO_LONG');
  assert.equal(result.rows[2].errors[0].code,'UNSUPPORTED_CELL');
});

it('trims text while preserving leading zeros and Thai Unicode names', () => {
  const result = validate([row(' 00001 ', ' สมชาย ใจดี ')]);
  assert.deepEqual(result.rows[0], { excel_row_number: 2, employee_id: '00001', full_name: 'สมชาย ใจดี', status: 'valid', errors: [] });
  assert.equal(result.valid_rows, 1);
});

it('accepts only nonnegative safe integer numeric IDs without inventing zeros', () => {
  const values = [0, 123, 1000, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity];
  const result = validate(values.map((id, i) => row(id, 'Name', i + 2)));
  assert.deepEqual(result.rows.slice(0, 3).map(r => r.employee_id), ['0', '123', '1000']);
  assert.equal(result.valid_rows, 3); assert.equal(result.invalid_rows, 5);
});

it('rejects nondigit strings, invalid types and formula cells without coercing or evaluating objects', () => {
  const dangerous = Object.freeze({ toString() { throw new Error('Must not coerce'); }, formula: '1+1' });
  const values = ['1e3', '１２３', '-1', '=1+1', dangerous, true, 1n, Symbol('cell'), () => 1, new Date()];
  const result = validate(values.map((id, i) => row(id, 'Name', i + 2)));
  assert.equal(result.invalid_rows, values.length);
  const names = validate([row('1', { formula: 'A1' }, 2), row('2', '=A1', 3), row('3', 42, 4)]);
  assert.equal(names.invalid_rows, 3);
  assert.ok(result.rows.every(r => r.employee_id === null));
});

it('applies digit and PostgreSQL character length limits after trimming', () => {
  const result = validate([row('1'.repeat(100), '😀'.repeat(150), 2), row('2'.repeat(101), 'Name', 3), row('3', '😀'.repeat(151), 4), row('4', ' ', 5), row('5', '\ud800', 6)]);
  assert.equal(result.valid_rows, 1); assert.equal(result.invalid_rows, 4);
  assert.equal(validate([row('1', 'ก้'.repeat(75))]).valid_rows, 1);
  assert.equal(validate([row('1', 'ก้'.repeat(76))]).invalid_rows, 1);
});

it('rejects every occurrence of a file duplicate even when one name is invalid', () => {
  const result = validate([row(' 001 ', '', 2), row('001', 'Name', 9), row('002', 'Other', 10)]);
  assert.deepEqual(result.rows.map(r => r.status), ['duplicate', 'duplicate', 'valid']);
  assert.ok(result.rows[0].errors.some(e => e.code === 'FULL_NAME_REQUIRED'));
  assert.ok(result.rows.slice(0, 2).every(r => r.errors.some(e => e.code === 'DUPLICATE_IN_FILE')));
});

it('marks existing IDs including inactive accounts as duplicates without changing the set', () => {
  const existing = new Set(['00001', '23']);
  const result = validate([row('00001'), row(23, '', 3)], existing);
  assert.equal(result.duplicate_rows, 2);
  assert.ok(result.rows.every(r => r.errors.some(e => e.code === 'DUPLICATE_IN_DATABASE')));
  assert.deepEqual([...existing], ['00001', '23']);
});

it('counts duplicates as invalid exactly once while retaining the duplicate row status', () => {
  const result = validate([
    row('1', 'Valid', 2), row('2', '', 3), row('3', 'Duplicate', 4),
    row('3', '', 5), row('4', 'Existing', 6),
  ], new Set(['3', '4']));
  assert.deepEqual(result.rows.map(r => r.status), ['valid', 'invalid', 'duplicate', 'duplicate', 'duplicate']);
  assert.equal(result.total_rows, 5);
  assert.equal(result.valid_rows, 1);
  assert.equal(result.invalid_rows, 4);
  assert.equal(result.duplicate_rows, 3);
  assert.ok(result.rows[2].errors.some(e => e.code === 'DUPLICATE_IN_FILE'));
  assert.ok(result.rows[2].errors.some(e => e.code === 'DUPLICATE_IN_DATABASE'));
});

it('rejects PostgreSQL-incompatible NUL and unpaired surrogates, while accepting paired Unicode', () => {
  const result = validate([
    row('1', 'A\u0000B', 2), row('2', '\ud800', 3), row('3', '\udfff', 4),
    row('4', 'Name 😀', 5),
  ]);
  assert.equal(result.invalid_rows, 3);
  assert.equal(result.valid_rows, 1);
  assert.ok(result.rows.slice(0, 3).every(r => r.errors.some(e => e.code === 'FULL_NAME_INVALID_TEXT')));
});

it('ignores only fully blank rows and keeps original Excel row numbers', () => {
  const result = validate([{ employee_id: null, full_name: undefined, excel_row_number: 2 }, row(' ', '\t', 3), row('01', 'Name', 12), row(undefined, 'Name', 13), row('02', null, 20)]);
  assert.equal(result.skipped_blank_rows, 2);
  assert.deepEqual(result.rows.map(r => r.excel_row_number), [12, 13, 20]);
  assert.equal(result.invalid_rows, 2);
});

it('reports an empty batch including all-blank input', () => {
  assert.equal(validate([]).batch_errors[0]?.code, 'EMPTY_IMPORT');
  assert.equal(validate([row('', '')]).batch_errors[0]?.code, 'EMPTY_IMPORT');
});

it('accepts 5000 nonblank rows and rejects 5001 as a batch without truncating', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => row(String(i), 'Name', i + 2));
  const accepted = validate([...rows, row('', '', 6000)]);
  assert.equal(accepted.valid_rows, 5000); assert.equal(accepted.batch_errors.length, 0);
  const rejected = validate([...rows, row('5000', 'Name', 6001)]);
  assert.equal(rejected.total_rows, 5001);
  assert.equal(rejected.batch_errors[0]?.code, 'TOO_MANY_ROWS');
  assert.equal(rejected.rows.length, 0); assert.equal(rejected.valid_rows, 0);
  assert.equal(rejected.invalid_rows, 5001);
});

it('is deterministic and never mutates frozen inputs', () => {
  const rows = Object.freeze([Object.freeze(row(' 00001 ', ' Name ')), Object.freeze(row('00001', '', 5))]);
  const existing = new Set(['999']);
  const first = validate(rows, existing), second = validate(rows, existing);
  assert.deepEqual(first, second);
  assert.equal(rows[0].employee_id, ' 00001 ');
  first.rows[0].errors.length = 0;
  assert.ok(validate(rows, existing).rows[0].errors.length > 0);
});

it('fails a batch with invalid or repeated physical row numbers without renumbering it', () => {
  assert.equal(validate([row('1', 'Name', 1)]).batch_errors[0]?.code, 'INVALID_ROW_NUMBER');
  assert.equal(validate([row('1'), row('2')]).batch_errors[0]?.code, 'INVALID_ROW_NUMBER');
});
