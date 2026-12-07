import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import { assertPrivateFile } from '../apps/backend/scripts/local-config.mjs';
import {
  defaultEnvFile, isManagedConfiguration, lockConfiguration, projectWebsiteEnvFile,
  readRuntimeEnv, statePathFor, writeAtomic,
} from './central-config.mjs';

const comparable = path => process.platform === 'win32' ? path.toLowerCase() : path;
const checksum = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

class Refusal extends Error {}
function refuse(code) { throw new Refusal(code); }

function assertCanonicalFile(path) {
  if (comparable(realpathSync.native(path)) !== comparable(path) || lstatSync(path).nlink !== 1) {
    refuse('CONFIG_PATH_REFUSED');
  }
  assertPrivateFile(path, true);
}

// Compare the Windows owner, group and DACL on the existing and staged files.
// No ACL text or spawned-process output leaves this command.
function assertSameAccess(left, right) {
  assertPrivateFile(left, true);
  assertPrivateFile(right, true);
  if (process.platform !== 'win32') {
    const a = lstatSync(left), b = lstatSync(right);
    if (a.mode !== b.mode || a.uid !== b.uid || a.gid !== b.gid) refuse('STATE_ACCESS_MISMATCH');
    return;
  }
  const script = `
$ErrorActionPreference='Stop'
try {
  $a=Get-Acl -LiteralPath $env:CNC_PROFILE_COMPARE_LEFT
  $b=Get-Acl -LiteralPath $env:CNC_PROFILE_COMPARE_RIGHT
  $sections=[Security.AccessControl.AccessControlSections]'Owner,Group,Access'
  if($a.GetSecurityDescriptorSddlForm($sections) -cne $b.GetSecurityDescriptorSddlForm($sections)){exit 1}
}catch{exit 1}
`;
  const args = ['-NoProfile', '-NonInteractive', '-Command', script];
  const options = { windowsHide: true, stdio: 'ignore', timeout: 15_000, env: {
    ...process.env, CNC_PROFILE_COMPARE_LEFT: left, CNC_PROFILE_COMPARE_RIGHT: right,
  } };
  let result = spawnSync('pwsh', args, options);
  if (result.error?.code === 'ENOENT') result = spawnSync('powershell.exe', args, options);
  if (result.status !== 0) refuse('STATE_ACCESS_MISMATCH');
}

function maintain(apply) {
  const filename = projectWebsiteEnvFile();
  // No path/target arguments, even for fixtures. Tests mirror this layout under an owned root.
  if (filename !== defaultEnvFile) refuse('CONFIG_PATH_REFUSED');
  if (process.env.NODE_ENV !== undefined && process.env.NODE_ENV !== 'production' ||
      process.env.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== undefined && process.env.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== 'false') {
    refuse('AMBIENT_PROFILE_OR_EXCEPTION_REFUSED');
  }
  const statePath = statePathFor(filename);
  if (comparable(realpathSync.native(dirname(statePath))) !== comparable(dirname(statePath))) refuse('CONFIG_PATH_REFUSED');
  assertCanonicalFile(filename);
  assertCanonicalFile(statePath);

  return lockConfiguration(filename, () => {
    const primaryBytes = readFileSync(filename);
    const stateBytes = readFileSync(statePath);
    if (!primaryBytes.toString('utf8').trimStart().startsWith('# CNC Phase 00') || !isManagedConfiguration(filename)) {
      refuse('MANAGED_PRIMARY_REQUIRED');
    }
    // Existing loader verifies integrity, private auth, enrollment consistency
    // and that Factory Sync remains off. No DB code is imported.
    const resolved = readRuntimeEnv(filename, {});
    const record = JSON.parse(stateBytes.toString('utf8'));
    const { payload } = record;
    if (Object.getPrototypeOf(payload.env) !== Object.prototype || typeof payload.query !== 'string' ||
        payload.version !== 1 || record.checksum !== checksum(payload)) refuse('STATE_INVALID');
    const assertScope = expectedState => {
      assertCanonicalFile(filename);
      assertCanonicalFile(statePath);
      if (!readFileSync(filename).equals(primaryBytes) || !readFileSync(statePath).equals(expectedState)) {
        refuse('CONFIG_CHANGED_DURING_MAINTENANCE');
      }
    };
    assertScope(stateBytes);
    if (resolved.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== undefined && resolved.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== 'false' ||
        payload.env.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== undefined && payload.env.WEBSITE_DB_ALLOW_LOCAL_ADMIN !== 'false') {
      refuse('ADMIN_EXCEPTION_PRESENT');
    }
    const mode = payload.env.NODE_ENV;
    if (mode === undefined || mode === 'production') return { result: 'NO_CHANGE' };
    if (mode !== 'development') refuse('UNREVIEWED_PROFILE');
    if (!apply) return { result: 'DRY_RUN_WOULD_RETIRE_PROFILE' };

    const env = { ...payload.env };
    delete env.NODE_ENV;
    const update = { ...payload, env };
    const nextBytes = Buffer.from(JSON.stringify({ ...record, payload: update, checksum: checksum(update) }) + '\n');
    const backupId = randomUUID();
    const backup = statePath + '.before-profile-' + backupId + '.bak';
    // Backup uses the same private writer and atomic creation as target maintenance.
    // The original snapshot is kept in memory for confirmed same-operation rollback.
    writeAtomic(backup, stateBytes, false, staged => {
      assertSameAccess(statePath, staged);
      assertScope(stateBytes);
    });

    let published = false;
    try {
      if (!readFileSync(backup).equals(stateBytes)) refuse('BACKUP_READBACK_MISMATCH');
      writeAtomic(statePath, nextBytes, true, staged => {
        assertSameAccess(backup, staged);
        assertSameAccess(backup, statePath);
        assertScope(stateBytes);
      });
      published = true;
      assertScope(nextBytes);
      assertSameAccess(backup, statePath);
      // Verify the same canonical settings and integrity using the original loader.
      const actual = readRuntimeEnv(filename, {});
      delete resolved.NODE_ENV;
      delete actual.NODE_ENV;
      if (JSON.stringify(actual) !== JSON.stringify(resolved)) refuse('LOADER_READBACK_MISMATCH');
      assertScope(nextBytes);
      return { result: 'PROFILE_RETIRED', backupId };
    } catch (error) {
      if (!published) {
        const result = error instanceof Refusal ? error.message : 'PUBLISH_REFUSED';
        return { result, backupId, exit: 1 };
      }
      try {
        writeAtomic(statePath, stateBytes, true, staged => {
          assertSameAccess(backup, staged);
          assertSameAccess(backup, statePath);
          assertScope(nextBytes);
        });
        assertScope(stateBytes);
        assertSameAccess(backup, statePath);
        return { result: 'APPLY_FAILED_ROLLBACK_VERIFIED', backupId, exit: 1 };
      } catch {
        return { result: 'APPLY_FAILED_STATE_REQUIRES_CUSTODIAN', backupId, exit: 1 };
      }
    }
  });
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length === 1 && !['--dry-run', '--apply'].includes(args[0])) refuse('ARGUMENTS_REFUSED');
  const { exit = 0, ...receipt } = maintain(args[0] === '--apply');
  process.stdout.write(JSON.stringify(receipt) + '\n');
  process.exitCode = exit;
} catch (error) {
  const result = error instanceof Refusal ? error.message : 'PROTECTED_CONFIGURATION_REFUSED';
  process.stdout.write(JSON.stringify({ result }) + '\n');
  process.exitCode = 1;
}
