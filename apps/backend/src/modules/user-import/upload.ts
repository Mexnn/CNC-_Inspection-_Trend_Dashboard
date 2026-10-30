import type { IncomingMessage } from 'node:http';
import Busboy from 'busboy';

const MAX_FILE = 5 * 1024 * 1024;
const MAX_REQUEST = MAX_FILE + 64 * 1024;

export class UploadRejected extends Error {
  constructor(public readonly code: 'INVALID_MULTIPART' | 'FILE_TOO_LARGE' | 'IMPORT_BUSY' | 'UPLOAD_TIMEOUT') { super(code); }
}

/** A single active parser per API process; distributed admission needs a shared lock. */
export function createImportAdmission() {
  let busy = false;
  return async function run<T>(operation: () => Promise<T>): Promise<T> {
    if (busy) throw new UploadRejected('IMPORT_BUSY');
    busy = true;
    try { return await operation(); } finally { busy = false; }
  };
}

/** Parse exactly one file field. The caller must authenticate and enforce CSRF first. */
export async function readImportUpload(request: IncomingMessage): Promise<Buffer> {
  return (await readImportUploadFile(request)).bytes;
}

export function readImportUploadFile(request: IncomingMessage): Promise<{ bytes: Buffer; fileName: string }> {
  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>;
    try {
      if (!request.headers['content-type']?.toLowerCase().startsWith('multipart/form-data;')) throw new Error();
      parser = Busboy({ headers: request.headers, defParamCharset: 'utf8', limits: { files: 1, fields: 0, parts: 2, fileSize: MAX_FILE + 1, headerPairs: 32 } });
    } catch { reject(new UploadRejected('INVALID_MULTIPART')); return; }

    let fileCount = 0, size = 0, total = 0;
    let fileName = 'upload.xlsx';
    let problem: UploadRejected | undefined;
    const chunks: Buffer[] = [];
    let settled = false;
    const onAborted = () => finish(new UploadRejected('INVALID_MULTIPART'));
    const onRequestError = () => finish(new UploadRejected('INVALID_MULTIPART'));
    const timer = setTimeout(() => finish(new UploadRejected('UPLOAD_TIMEOUT')), 30_000);
    const finish = (error?: UploadRejected) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.off('data', countRequest);
      request.off('aborted', onAborted);
      request.off('error', onRequestError);
      request.unpipe(parser);
      if (error && !parser.destroyed) parser.destroy();
      if (error && !request.closed) {
        const ignoreLateError = () => {};
        request.on('error', ignoreLateError);
        request.once('close', () => request.off('error', ignoreLateError));
      }
      if (error && !request.destroyed) request.resume();
      if (error) reject(error); else resolve({ bytes: Buffer.concat(chunks, size), fileName });
    };
    const countRequest = (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST) {
        finish(new UploadRejected('FILE_TOO_LARGE'));
      }
    };
    request.on('data', countRequest);
    request.once('aborted', onAborted);
    request.once('error', onRequestError);
    parser.on('file', (field, stream, info) => {
      fileCount++;
      const baseName = (info.filename ?? '').replace(/\\/g, '/').split('/').at(-1) ?? '';
      fileName = [...baseName].filter(character => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127 && !'<>:"|?*'.includes(character)).join('').slice(0, 200) || 'upload';
      if (field !== 'file') problem = new UploadRejected('INVALID_MULTIPART');
      stream.on('limit', () => { problem = new UploadRejected('FILE_TOO_LARGE'); });
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_FILE) problem = new UploadRejected('FILE_TOO_LARGE');
        if (!problem) chunks.push(chunk);
      });
      stream.on('error', () => { problem = new UploadRejected('INVALID_MULTIPART'); });
    });
    parser.on('fieldsLimit', () => { problem = new UploadRejected('INVALID_MULTIPART'); });
    parser.on('filesLimit', () => { problem = new UploadRejected('INVALID_MULTIPART'); });
    parser.on('partsLimit', () => { problem = new UploadRejected('INVALID_MULTIPART'); });
    parser.on('error', () => finish(new UploadRejected('INVALID_MULTIPART')));
    parser.on('close', () => finish(problem ?? (fileCount !== 1 || size === 0 ? new UploadRejected('INVALID_MULTIPART') : undefined)));
    request.pipe(parser);
  });
}
