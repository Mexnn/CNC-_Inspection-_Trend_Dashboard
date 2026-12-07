import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileSyncEvidence } from '../../src/config/sync-evidence.js';
import { makeSyncEvidenceFixture } from '../harness/sync-evidence-fixture.js';

test('compiles synthetic evidence for all stations with separately supplied fixture pins', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const { enrollment, pins } = fixture.write();
  const { plans } = compileSyncEvidence(enrollment, pins);
  assert.deepEqual(plans.map(plan => [plan.station, plan.columns.length, plan.points.length]),
    [['CENTER', 36, 14], ['ARM', 79, 35], ['BOOM', 54, 22]]);
  assert.throws(() => compileSyncEvidence(enrollment), /INVENTORY_EVIDENCE_MISMATCH/);
});

test('requires externally supplied trust and refuses a different target, version or manifest digest', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const { enrollment, pins } = fixture.write();
  assert.throws(() => compileSyncEvidence({ directory: fixture.directory }, pins), /CONFIG_REQUIRED/);
  assert.throws(() => compileSyncEvidence({ ...enrollment, target: 'different-instance' }, pins), /MANIFEST_INVALID/);
  assert.throws(() => compileSyncEvidence({ ...enrollment, manifestSha256: 'f'.repeat(64) }, pins), /MANIFEST_DIGEST/);
  assert.throws(() => compileSyncEvidence(fixture.write(2).enrollment, pins), /MANIFEST_INVALID/);
});

test('refuses changed or missing artifacts even with a trusted manifest', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const { enrollment, pins } = fixture.write();
  writeFileSync(join(fixture.directory, 'latest-columns.json'), '{}');
  assert.throws(() => compileSyncEvidence(enrollment, pins), /ARTIFACT_DIGEST/);
  unlinkSync(join(fixture.directory, 'latest-columns.json'));
  assert.throws(() => compileSyncEvidence(enrollment, pins), /FILE_REFUSED/);
});

test('refuses a bundle in the checkout and an unexpected release mapping digest', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const { enrollment, pins } = fixture.write();
  const directory = fileURLToPath(new URL('../../../../', import.meta.url));
  assert.throws(() => compileSyncEvidence({ ...enrollment, directory }, pins), /DIRECTORY_REFUSED/);
  assert.throws(() => compileSyncEvidence(enrollment, { ...pins, mapping: 'f'.repeat(64) }), /MAPPING_DRIFT/);
});

test('checks the linked receipts and point bindings even when each artifact digest matches', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const assertRefusal = (code: RegExp) => {
    const { enrollment, pins } = fixture.write();
    assert.throws(() => compileSyncEvidence(enrollment, pins), code);
  };
  const central = fixture.input['central-schema'];
  const originalCentralDigest = central.sourceReceiptSha256;
  central.sourceReceiptSha256 = 'f'.repeat(64);
  assertRefusal(/SEC533_RECEIPT_INVALID/);
  central.sourceReceiptSha256 = originalCentralDigest;
  const discovery = fixture.input['discovery-verification'];
  const originalInventoryDigest = discovery.receiptSha256;
  discovery.receiptSha256 = 'f'.repeat(64);
  assertRefusal(/INVENTORY_EVIDENCE_MISMATCH/);
  discovery.receiptSha256 = originalInventoryDigest;
  const mapping = fixture.input['check-sheet-mapping'];
  const originalRevision = mapping.mapping.forms[0].formRevision;
  mapping.mapping.forms[0].formRevision++;
  assertRefusal(/WEBSITE_LATEST_BINDING_EVIDENCE_MISMATCH/);
  mapping.mapping.forms[0].formRevision = originalRevision;
  mapping.mapping.forms[0].points[0].actual.clusterId++;
  assertRefusal(/WEBSITE_POINT_DISPLAY_BINDING_MISMATCH/);
});

const blockSockets = 'data:text/javascript,' + encodeURIComponent(
  "import {Socket} from 'node:net'; Socket.prototype.connect = () => { throw Error('TEST_SOCKET_CONNECT_ATTEMPTED'); };",
);
const nodeArgs = ['--import', 'tsx', '--import', blockSockets];
const backend = fileURLToPath(new URL('../../', import.meta.url));
function childEnv(extra: NodeJS.ProcessEnv = {}) {
  const keys = ['SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP'];
  return { ...Object.fromEntries(keys.map(key => [key, process.env[key]])), ...extra };
}

test('the manual entrypoint rejects missing and bad evidence before configuration or lease acquisition', t => {
  const fixture = makeSyncEvidenceFixture();
  t.after(fixture.close);
  const { enrollment } = fixture.write();
  const cases: [NodeJS.ProcessEnv, string][] = [
    [{}, 'WEBSITE_SYNC_EVIDENCE_CONFIG_REQUIRED'],
    [{ CNC_SYNC_EVIDENCE_DIR: enrollment.directory, CNC_SYNC_EVIDENCE_TARGET: enrollment.target,
      CNC_SYNC_EVIDENCE_MANIFEST_SHA256: 'f'.repeat(64) }, 'WEBSITE_SYNC_EVIDENCE_MANIFEST_DIGEST'],
  ];
  for (const [env, error] of cases) {
    const result = spawnSync(process.execPath, [...nodeArgs, 'src/commands/sync-website.ts', '--sync-approved-website'],
      { cwd: backend, env: childEnv(env), encoding: 'utf8', timeout: 12_000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).error, error);
    assert.equal(result.stdout, '');
  }
});

test('the managed worker refuses before ownership, recovery, or scheduler startup', { timeout: 12_000 }, async t => {
  const worker = fork('src/sync-worker.ts', ['--controls-approved'], {
    cwd: backend, execArgv: nodeArgs, env: childEnv({ CNC_MANAGED_CONFIG_FINGERPRINT: 'synthetic-parent' }),
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  t.after(() => { if (worker.exitCode === null) worker.kill(); });
  const messages: unknown[] = [];
  worker.on('message', message => messages.push(message));
  const status = await new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', resolve);
  });
  assert.equal(status, 1);
  assert.deepEqual(messages, [{ kind: 'failed', error: 'WEBSITE_SYNC_EVIDENCE_CONFIG_REQUIRED' }]);
});
