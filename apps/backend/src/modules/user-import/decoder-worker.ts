import { parentPort, workerData } from 'node:worker_threads';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import sax from 'sax';
import CRC32 from 'crc-32';
import ExcelJS from 'exceljs';
import type { DecodedImportRow } from './contracts.js';

const MAX_EXPANDED = 50 * 1024 * 1024;
const ALLOWED = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core)\.xml|xl\/(?:workbook|styles|sharedStrings)\.xml|xl\/theme\/theme\d+\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/sheet\d+\.xml|xl\/worksheets\/_rels\/sheet\d+\.xml\.rels|(?:_rels|docProps|xl|xl\/_rels|xl\/worksheets|xl\/worksheets\/_rels|xl\/theme)\/)$/;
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
async function preflight(bytes: Buffer): Promise<void> {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) reject('INVALID_XLSX');
  const zip = await openZip(bytes);
  const names = new Set<string>();
  let expanded = 0;
  let count = 0;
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
      let xmlError: Error | null = null;
      xml.onerror = error => { xmlError = error; };
      xml.ondoctype = () => reject('UNSAFE_XML');
      xml.onprocessinginstruction = instruction => { if (instruction.name.toLowerCase() !== 'xml') reject('UNSAFE_XML'); };
      xml.onopentag = tag => {
        if (++depth > 64 || ++nodes > 200000) reject('UNSAFE_XML');
        const local = 'local' in tag ? tag.local : tag.name;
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
      xml.onclosetag = () => { depth--; };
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
}

async function decode(bytes: Buffer): Promise<DecodedImportRow[]> {
  await preflight(bytes);
  const workbook = new ExcelJS.Workbook();
  // ExcelJS declares Buffer as an ArrayBuffer subtype; Node 24's Buffer types differ.
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  if (workbook.worksheets.length !== 1) reject('INVALID_WORKSHEET_COUNT');
  const sheet = workbook.worksheets[0];
  const header = sheet.getRow(1);
  const legacy = header.getCell(1).value === 'employee_id' && header.getCell(2).value === 'full_name' && header.cellCount === 2;
  const split = header.getCell(1).value === 'employee_id' && header.getCell(2).value === 'first_name' && header.getCell(3).value === 'last_name' && header.cellCount === 3;
  if (!legacy && !split) reject('INVALID_HEADERS');
  const rows: DecodedImportRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    if (number === 1) return;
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
