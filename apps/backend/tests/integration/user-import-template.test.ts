import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { userImportTemplateRouter } from '../../src/modules/user-import/template.js';

const config = { accessSecret: 'synthetic-test-secret-only', issuer: 'test', audience: 'test' };
const lookup = async (userId: string) => ({ userId, employeeId: '1', fullName: 'Synthetic', role: userId === '1' ? 'admin' as const : 'viewer' as const, isActive: true });

for (const mode of ['source', 'compiled'] as const) {
  test(`template download enforces roles and serves the fixed asset (${mode})`, async () => {
    const routerFactory: typeof userImportTemplateRouter = mode === 'source' ? userImportTemplateRouter : (await import(new URL('../../dist/modules/user-import/template.js', import.meta.url).href)).userImportTemplateRouter;
    const server = createApp([routerFactory(config, lookup)]).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const url = `http://127.0.0.1:${address.port}/api/v1/admin/user-import/template`;
      const request = (userId?: string) => fetch(url, { headers: userId ? { cookie: `access_token=${createAccessToken(userId, 'test-session', config)}` } : {} });
      const unauthenticated = await request();
      assert.equal(unauthenticated.status, 401);
      assert.equal(unauthenticated.headers.get('cache-control'), 'no-store');
      assert.equal((await request('2')).status, 403);
      const admin = await request('1');
      assert.equal(admin.status, 200);
      assert.equal(admin.headers.get('cache-control'), 'no-store');
      assert.equal(admin.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      assert.equal(admin.headers.get('content-disposition'), 'attachment; filename="user-import-template.xlsx"');
      assert.deepEqual(Buffer.from(await admin.arrayBuffer()), await readFile(new URL('../../assets/user-import-template.xlsx', import.meta.url)));
    } finally { server.close(); await once(server, 'close'); }
  });
}

test('official Excel template is a visible bordered input grid and contains no user records', async () => {
 const ExcelJS = (await import('exceljs')).default;
 const workbook = new ExcelJS.Workbook();
 await workbook.xlsx.readFile(fileURLToPath(new URL('../../assets/user-import-template.xlsx', import.meta.url)));
 assert.equal(workbook.worksheets.length, 1);
 const sheet=workbook.worksheets[0];
 assert.equal(sheet.name, 'Users');
 assert.equal(sheet.getCell('A1').value, 'employee_id');
 assert.equal(sheet.getCell('B1').value, 'first_name');
 assert.equal(sheet.getCell('C1').value, 'last_name');
 assert.equal(sheet.actualRowCount, 1);
 assert.equal(sheet.getCell('A1').border?.left?.style, 'medium');
 assert.equal(sheet.getCell('A2').border?.right?.style, 'thin');
 assert.equal(sheet.getCell('B2').border?.bottom?.style, 'thin');
 assert.equal(sheet.getCell('A5001').border?.left?.style, 'thin');
 assert.equal(sheet.getCell('B5001').border?.right?.style, 'thin');
 assert.equal(sheet.getCell('C5001').border?.right?.style, 'thin');
 assert.equal(sheet.getCell('A2').numFmt, '@');
 assert.equal(sheet.getCell('B2').numFmt, '@');
 assert.equal(sheet.getCell('C2').numFmt, '@');
 assert.ok((await readFile(new URL('../../assets/user-import-template.xlsx', import.meta.url))).byteLength < 5*1024*1024);
});
