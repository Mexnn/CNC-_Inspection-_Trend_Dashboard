import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { assertIgnoredDestination, assertPrivateFile, writePrivateFile } from '../../scripts/local-config.mjs';

test('private configuration files cannot overwrite existing secret bytes', t => {
  const parent = realpathSync(tmpdir());
  const directory = mkdtempSync(join(parent, 'cnc-local-config-test-'));
  t.after(() => {
    assert.ok(realpathSync(directory).startsWith(join(parent, 'cnc-local-config-test-')));
    rmSync(directory, { recursive: true });
  });
  const file = join(directory, 'private.env');
  assert.throws(() => assertPrivateFile(file), /private regular file/);
  assert.throws(() => assertPrivateFile(directory), /private regular file/);
  writePrivateFile(file, 'fixture=original\n');
  assert.doesNotThrow(() => assertPrivateFile(file, true));
  assert.throws(() => writePrivateFile(file, 'fixture=replacement\n'), { code: 'EEXIST' });
  assert.equal(readFileSync(file, 'utf8'), 'fixture=original\n');
});

test('a tracked destination is never accepted for secret storage', () => {
  const code = fileURLToPath(new URL('../../../../', import.meta.url));
  assert.throws(() => assertIgnoredDestination(code, join(code, 'package.json')), /ignored and untracked/);
});
