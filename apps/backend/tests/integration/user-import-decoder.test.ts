import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { decodeUserImportWorkbook, InvalidImportWorkbook } from '../../src/modules/user-import/decoder.js';

async function workbook(rows: unknown[][], headers: unknown[] = ['employee_id', 'full_name'], extraSheet = false) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Users');
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(row);
  if (extraSheet) book.addWorksheet('Other');
  return Buffer.from(await book.xlsx.writeBuffer());
}
async function failure(bytes: Buffer, code: string) {
  await assert.rejects(decodeUserImportWorkbook(bytes), error => error instanceof InvalidImportWorkbook && error.code === code);
}

test('reads text IDs and physical row numbers from a valid XLSX', async () => {
  const bytes = await workbook([['0001', 'สมชาย'], [], ['2', 'Jane']]);
  const rows = await decodeUserImportWorkbook(bytes);
  assert.deepEqual(rows.map(r => [r.excel_row_number, r.employee_id, r.full_name]), [[2, '0001', 'สมชาย'], [4, '2', 'Jane']]);
});

test('template roundtrip is a valid empty workbook', async () => {
  await failure(await readFile(new URL('../../assets/user-import-template.xlsx', import.meta.url)), 'EMPTY_IMPORT');
});

test('rejects invalid headers, formulas, extra sheets, and excess nonblank rows', async () => {
  await failure(await workbook([['1', 'Name']], ['full_name', 'employee_id']), 'INVALID_HEADERS');
  await failure(await workbook([['1', { formula: '1+1', result: 2 }]]), 'FORMULA_NOT_ALLOWED');
  await failure(await workbook([['1', 'Name']], undefined, true), 'INVALID_WORKSHEET_COUNT');
  await failure(await workbook(Array.from({ length: 5001 }, (_, i) => [String(i), 'Name'])), 'TOO_MANY_ROWS');
});

test('rejects malformed ZIP, input limit, expanded-byte bomb, and macro parts', async () => {
  await failure(Buffer.from('not a ZIP'), 'INVALID_XLSX');
  const valid = await workbook([['1', 'Name']]);
  await failure(valid.subarray(0, valid.length - 20), 'INVALID_XLSX');
  await failure(Buffer.alloc(5 * 1024 * 1024 + 1), 'FILE_TOO_LARGE_OR_EMPTY');
  const zip = await JSZip.loadAsync(valid);
  zip.file('xl/sharedStrings.xml', '<x>' + 'a'.repeat(51 * 1024 * 1024) + '</x>');
  await failure(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), 'XLSX_TOO_LARGE');
  const macro = await JSZip.loadAsync(valid);
  macro.file('xl/vbaProject.bin', 'macro');
  await failure(await macro.generateAsync({ type: 'nodebuffer' }), 'UNSAFE_XLSX');
});

test('rejects XML DTD, external relationships, and excessive XML nesting', async () => {
  const valid = await workbook([['1', 'Name']]);
  const dtd = await JSZip.loadAsync(valid);
  dtd.file('xl/sharedStrings.xml', '<!DOCTYPE x><x/>');
  await failure(await dtd.generateAsync({ type: 'nodebuffer' }), 'UNSAFE_XML');
  const external = await JSZip.loadAsync(valid);
  external.file('xl/worksheets/_rels/sheet1.xml.rels', '<?xml version="1.0"?><Relationships><Relationship TargetMode="External" Target="https://example.test"/></Relationships>');
  await failure(await external.generateAsync({ type: 'nodebuffer' }), 'EXTERNAL_LINK_NOT_ALLOWED');
  const deep = await JSZip.loadAsync(valid);
  deep.file('xl/sharedStrings.xml', '<x>'.repeat(65) + '</x>'.repeat(65));
  await failure(await deep.generateAsync({ type: 'nodebuffer' }), 'UNSAFE_XML');
});

test('rejects traversal names and encrypted ZIP entries', async () => {
  const original = await workbook([['1', 'Name']]);
  const traversal = Buffer.from(original);
  const oldName = Buffer.from('xl/workbook.xml');
  const newName = Buffer.from('../evilfile.xml');
  assert.equal(oldName.length, newName.length);
  let matches = 0;
  for (let offset = 0; (offset = traversal.indexOf(oldName, offset)) !== -1; offset += oldName.length) {
    newName.copy(traversal, offset);
    matches++;
  }
  assert.ok(matches >= 2);
  await failure(traversal, 'INVALID_XLSX');
  const encrypted = Buffer.from(original);
  const central = encrypted.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.ok(central > 0);
  encrypted.writeUInt16LE(encrypted.readUInt16LE(6) | 1, 6);
  encrypted.writeUInt16LE(encrypted.readUInt16LE(central + 8) | 1, central + 8);
  await failure(encrypted, 'UNSAFE_XLSX');
});

test('rejects duplicate ZIP paths and forged uncompressed size', async () => {
  const original = await workbook([['1', 'Name']]);
  const zip = await JSZip.loadAsync(original);
  zip.file('xl/unsafeee.xml', '<x/>');
  const duplicate = await zip.generateAsync({ type: 'nodebuffer' });
  const oldName = Buffer.from('xl/unsafeee.xml');
  const newName = Buffer.from('xl/workbook.xml');
  assert.equal(oldName.length, newName.length);
  let matches = 0;
  for (let offset = 0; (offset = duplicate.indexOf(oldName, offset)) !== -1; offset += oldName.length) {
    newName.copy(duplicate, offset);
    matches++;
  }
  assert.ok(matches >= 2);
  await failure(duplicate, 'UNSAFE_XLSX');
  const forged = Buffer.from(original);
  const central = forged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.ok(central > 0);
  forged.writeUInt32LE(forged.readUInt32LE(central + 24) + 1, central + 24);
  await failure(forged, 'INVALID_XLSX');
});

test('terminates a worker at its parse deadline', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const pending = decodeUserImportWorkbook(await workbook([['1', 'Name']]));
    mock.timers.tick(10_001);
    await assert.rejects(pending, error => error instanceof InvalidImportWorkbook && error.code === 'PARSE_TIMEOUT');
  } finally { mock.timers.reset(); }
});
