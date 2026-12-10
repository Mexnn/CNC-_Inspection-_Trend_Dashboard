import { parentPort, workerData } from 'node:worker_threads';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import sax from 'sax';
import CRC32 from 'crc-32';
import ExcelJS, { type Row, type Worksheet } from 'exceljs';
import type { DecodedImportRow } from './contracts.js';

const MAX_EXPANDED = 50 * 1024 * 1024;
const ALLOWED = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core)\.xml|xl\/(?:workbook|styles|sharedStrings)\.xml|xl\/theme\/theme\d+\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/sheet\d+\.xml|xl\/worksheets\/_rels\/sheet\d+\.xml\.rels|(?:_rels|docProps|xl|xl\/_rels|xl\/worksheets|xl\/worksheets\/_rels|xl\/theme)\/)$/;
const THAI_HEADERS = ['รหัสพนักงาน', 'ชื่อ', 'นามสกุล'];
const THAI_PREAMBLE = [
  ['A1:C1', 'แบบฟอร์มเพิ่มพนักงาน'],
  ['A2:C2', 'กรอกข้อมูลตั้งแต่แถวที่ 6  •  1 คนต่อแถว  •  กรอกครบทั้ง 3 ช่อง'],
  ['A3:C3', 'รหัสพนักงานใช้ตัวเลขเท่านั้น  |  บัญชีใหม่ได้รับสิทธิ์ Viewer'],
] as const;
function reject(code: string): never { throw new Error(code); }

function openZip(bytes: Buffer): Promise<ZipFile> {
  return new Promise((resolve, rejectOpen) => yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => error ? rejectOpen(error) : resolve(zip)));
}
function nextEntry(zip: ZipFile): Promise<Entry | null> {
  return new Promise((resolve, rejectNext) => {
    const clean = () => { zip.off('entry', onEntry); zip.off('end', onEnd); zip.off('error', onError); };
    const onEntry = (entry: Entry) => { clean(); resolve(entry); };
    const onEnd = () => { clean(); resolve(null); };
    const onError = (error: Error) => { clean(); rejectNext(error); };
    zip.once('entry', onEntry); zip.once('end', onEnd); zip.once('error', onError); zip.readEntry();
  });
}
function openEntry(zip: ZipFile, entry: Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, rejectOpen) => zip.openReadStream(entry, (error, stream) => error ? rejectOpen(error) : resolve(stream)));
}
async function preflight(bytes: Buffer): Promise<boolean> {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) reject('INVALID_XLSX');
  const zip = await openZip(bytes);
  const names = new Set<string>();
  let expanded = 0;
  let count = 0;
  let hiddenPreambleData = false;
  try {
    for (;;) {
      const entry = await nextEntry(zip);
      if (!entry) break;
      const name = entry.fileName;
      if (++count > 100 || name.length > 180 || !ALLOWED.test(name) || names.has(name) || entry.isEncrypted() || (entry.generalPurposeBitFlag & 1) || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) reject('UNSAFE_XLSX');
      names.add(name);
      if (entry.uncompressedSize > MAX_EXPANDED - expanded) reject('XLSX_TOO_LARGE');
      const xml = sax.parser(true, { xmlns: true });
      let depth = 0;
      let nodes = 0;
      let preambleCellDepth = 0;
      let preambleValueDepth = 0;
      const worksheet = /^xl\/worksheets\/sheet\d+\.xml$/.test(name);
      let xmlError: Error | null = null;
      xml.onerror = error => { xmlError = error; };
      xml.ondoctype = () => reject('UNSAFE_XML');
      xml.onprocessinginstruction = instruction => { if (instruction.name.toLowerCase() !== 'xml') reject('UNSAFE_XML'); };
      xml.onopentag = tag => {
        if (++depth > 64 || ++nodes > 200000) reject('UNSAFE_XML');
        const local = 'local' in tag ? tag.local : tag.name;
        // ExcelJS restores merged aliases and can hide separate values in subordinate cells.
        if (worksheet && local === 'c' && !hiddenPreambleData) {
          const address = tag.attributes.r;
          if (typeof address !== 'string' && address && /^[BC][1-3]$/.test(address.value)) preambleCellDepth = depth;
        }
        if (preambleCellDepth && (local === 'v' || local === 't')) preambleValueDepth = depth;
        if (local === 'f') reject('FORMULA_NOT_ALLOWED');
        if (local === 'Relationship') {
          for (const attr of Object.values(tag.attributes)) {
            if (typeof attr !== 'string' && attr.local === 'TargetMode' && attr.value === 'External') reject('EXTERNAL_LINK_NOT_ALLOWED');
          }
        }
        if (local === 'dimension' && name.startsWith('xl/worksheets/')) {
          const ref = Object.values(tag.attributes).find(attr => typeof attr !== 'string' && attr.local === 'ref');
          if (ref && typeof ref !== 'string' && /(?:[D-Z]|[A-Z]{2,})\d+|\d{7,}/.test(ref.value)) reject('UNSAFE_DIMENSION');
        }
      };
      const checkPreambleData = (value: string) => {
        if (preambleValueDepth && value.length) hiddenPreambleData = true;
      };
      xml.ontext = checkPreambleData;
      xml.oncdata = checkPreambleData;
      xml.onclosetag = () => {
        if (depth === preambleValueDepth) preambleValueDepth = 0;
        if (depth === preambleCellDepth) preambleCellDepth = 0;
        depth--;
      };
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let crc = 0;
      const stream = await openEntry(zip, entry);
      for await (const chunk of stream) {
        const data = Buffer.from(chunk);
        expanded += data.length;
        if (expanded > MAX_EXPANDED) reject('XLSX_TOO_LARGE');
        crc = CRC32.buf(data as Buffer<ArrayBuffer>, crc);
        xml.write(decoder.decode(data, { stream: true }));
        if (xmlError) throw xmlError;
      }
      xml.write(decoder.decode()); xml.close();
      if (xmlError) throw xmlError;
      if ((crc >>> 0) !== (entry.crc32 >>> 0)) reject('INVALID_XLSX');
    }
  } finally { zip.close(); }
  if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) reject('INVALID_XLSX');
  if ([...names].filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length !== 1) reject('INVALID_WORKSHEET_COUNT');
  return hiddenPreambleData;
}

function matchesHeader(row: Row, labels: string[]): boolean {
  return row.cellCount === labels.length && labels.every((label, index) => row.getCell(index + 1).value === label);
}

function importLayout(sheet: Worksheet, hiddenPreambleData: boolean) {
  if (matchesHeader(sheet.getRow(5), THAI_HEADERS)) {
    const merges = sheet.model.merges ?? [];
    if (hiddenPreambleData || merges.length !== THAI_PREAMBLE.length ||
        !THAI_PREAMBLE.every(([range, label], index) => {
          const row = sheet.getRow(index + 1);
          return merges.includes(range) && row.cellCount === 3 && row.getCell(1).value === label;
        }) || sheet.getRow(4).actualCellCount !== 0 || sheet.getRow(4).cellCount > 3) {
      reject('INVALID_HEADERS');
    }
    return { firstDataRow: 6, split: true };
  }
  const header = sheet.getRow(1);
  if (matchesHeader(header, ['employee_id', 'full_name'])) return { firstDataRow: 2, split: false };
  if (matchesHeader(header, ['employee_id', 'first_name', 'last_name'])) return { firstDataRow: 2, split: true };
  reject('INVALID_HEADERS');
}

async function decode(bytes: Buffer): Promise<DecodedImportRow[]> {
  const hiddenPreambleData = await preflight(bytes);
  const workbook = new ExcelJS.Workbook();
  // ExcelJS declares Buffer as an ArrayBuffer subtype; Node 24's Buffer types differ.
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  if (workbook.worksheets.length !== 1) reject('INVALID_WORKSHEET_COUNT');
  const sheet = workbook.worksheets[0];
  const { firstDataRow, split } = importLayout(sheet, hiddenPreambleData);
  const rows: DecodedImportRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    if (number < firstDataRow) return;
    if (row.cellCount > (split ? 3 : 2)) reject('UNSUPPORTED_CELL');
    const employee_id = row.getCell(1).value;
    const first = row.getCell(2).value;
    const last = split ? row.getCell(3).value : null;
    if ([employee_id, first, last].some(value => typeof value === 'string' && value.length > 1000)) reject('UNSUPPORTED_CELL');
    const blank = (value: unknown) => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
    if (blank(employee_id) && blank(first) && blank(last)) return;
    rows.push(split ? {excel_row_number:number, employee_id, first_name:first, last_name:last} : {excel_row_number:number, employee_id, full_name:first});
    if (rows.length > 5000) reject('TOO_MANY_ROWS');
  });
  if (rows.length === 0) reject('EMPTY_IMPORT');
  return rows;
}

const knownErrors = new Set(['INVALID_XLSX', 'UNSAFE_XLSX', 'XLSX_TOO_LARGE', 'UNSAFE_XML', 'FORMULA_NOT_ALLOWED', 'EXTERNAL_LINK_NOT_ALLOWED', 'UNSAFE_DIMENSION', 'INVALID_WORKSHEET_COUNT', 'INVALID_HEADERS', 'UNSUPPORTED_CELL', 'TOO_MANY_ROWS', 'EMPTY_IMPORT']);
void decode(Buffer.from(workerData as Uint8Array)).then(rows => parentPort?.postMessage({ rows }), (error: unknown) => parentPort?.postMessage({ error: error instanceof Error && knownErrors.has(error.message) ? error.message : 'INVALID_XLSX' }));
