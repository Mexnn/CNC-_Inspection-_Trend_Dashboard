import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { createImportAdmission, readImportUpload, UploadRejected } from '../../src/modules/user-import/upload.js';

test('multipart intake accepts one file and rejects extra fields, wrong fields and oversized data', async () => {
  const server = createServer(async (req, res) => {
    try { const bytes = await readImportUpload(req); res.writeHead(200).end(String(bytes.length)); }
    catch (error) { res.writeHead(error instanceof UploadRejected && error.code === 'FILE_TOO_LARGE' ? 413 : 400).end(); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/`;
    const valid = new FormData(); valid.append('file', new Blob(['hello']), '../name.xlsx');
    const accepted = await fetch(url, { method: 'POST', body: valid });
    assert.equal(accepted.status, 200); assert.equal(await accepted.text(), '5');
    const wrong = new FormData(); wrong.append('other', new Blob(['x']), 'x');
    assert.equal((await fetch(url, { method: 'POST', body: wrong })).status, 400);
    const extra = new FormData(); extra.append('file', new Blob(['x']), 'x'); extra.append('other', 'value');
    assert.equal((await fetch(url, { method: 'POST', body: extra })).status, 400);
    const two = new FormData(); two.append('file', new Blob(['x']), 'x'); two.append('file', new Blob(['y']), 'y');
    assert.equal((await fetch(url, { method: 'POST', body: two })).status, 400);
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=broken' }, body: '--broken\r\n' })).status, 400);
    const large = new FormData(); large.append('file', new Blob([new Uint8Array(5 * 1024 * 1024 + 1)]), 'x');
    assert.equal((await fetch(url, { method: 'POST', body: large })).status, 413);
  } finally { server.close(); await once(server, 'close'); }
});

function fakeRequest() {
  const stream = new PassThrough();
  return Object.assign(stream, { headers: { 'content-type': 'multipart/form-data; boundary=test' } }) as unknown as IncomingMessage;
}
test('aborted and errored requests clean up, and admission is released', async () => {
  for (const event of ['aborted', 'error'] as const) {
    const request = fakeRequest();
    const run = createImportAdmission();
    const pending = run(() => readImportUpload(request));
    if (event === 'error') request.emit('error', new Error('synthetic'));
    else request.emit('aborted');
    await assert.rejects(pending, (e: unknown) => e instanceof UploadRejected && e.code === 'INVALID_MULTIPART');
    assert.equal(request.listenerCount('aborted'), 0);
    assert.equal(request.listenerCount('error'), 1);
    request.emit('error', new Error('late reset'));
    request.emit('close');
    assert.equal(request.listenerCount('error'), 0);
    assert.equal(await run(async () => 1), 1);
  }
});

test('upload deadline rejects stalled streams without waiting', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const request = fakeRequest();
    const pending = readImportUpload(request);
    mock.timers.tick(30_001);
    await assert.rejects(pending, (e: unknown) => e instanceof UploadRejected && e.code === 'UPLOAD_TIMEOUT');
    assert.equal(request.listenerCount('aborted'), 0);
    assert.equal(request.listenerCount('error'), 1);
    request.emit('error', new Error('late reset'));
    request.emit('close');
    assert.equal(request.listenerCount('error'), 0);
  } finally { mock.timers.reset(); }
});

test('abort guards errors even when the request is already marked destroyed', async () => {
  const request = fakeRequest();
  const pending = readImportUpload(request);
  Object.defineProperty(request, 'destroyed', { value: true, configurable: true });
  request.emit('aborted');
  await assert.rejects(pending, (e: unknown) => e instanceof UploadRejected && e.code === 'INVALID_MULTIPART');
  request.emit('error', new Error('late reset'));
  request.emit('close');
  assert.equal(request.listenerCount('error'), 0);
});

test('admission rejects concurrent work and releases after success or failure', async () => {
  const run = createImportAdmission();
  let release!: () => void;
  const active = run(() => new Promise<void>(resolve => { release = resolve; }));
  await assert.rejects(run(async () => 1), (e: unknown) => e instanceof UploadRejected && e.code === 'IMPORT_BUSY');
  release(); await active;
  await assert.rejects(run(async () => { throw new Error('synthetic'); }));
  assert.equal(await run(async () => 42), 42);
});
