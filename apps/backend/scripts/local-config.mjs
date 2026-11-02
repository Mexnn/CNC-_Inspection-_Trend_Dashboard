import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { z } from 'zod';

const aclCommand = `
$ErrorActionPreference='Stop'
try {
 $p=$env:CNC_SETUP_PRIVATE_FILE
 $acl=Get-Acl -LiteralPath $p
 $who=[Security.Principal.WindowsIdentity]::GetCurrent().User
 if($env:CNC_SETUP_PRIVATE_OPERATION -eq 'restrict') {
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($who,'FullControl','Allow'))
  Set-Acl -LiteralPath $p -AclObject $acl
  $acl=Get-Acl -LiteralPath $p
 }
 $found=$false
 foreach($rule in $acl.Access) {
  if($rule.AccessControlType -eq 'Allow') {
   if($rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -cne $who.Value){exit 1}
   $found=$true
  }
 }
 if(-not $found){exit 1}
 if($env:CNC_SETUP_REQUIRE_PROTECTED -eq 'true' -and -not $acl.AreAccessRulesProtected){exit 1}
} catch {exit 1}
`;

function checkAcl(path, operation = 'verify', protectedAcl = false) {
  if (process.platform !== 'win32') {
    if ((statSync(path).mode & 0o077) !== 0) throw new Error('Private file permissions are unsafe');
    return;
  }
  const args = ['-NoProfile', '-NonInteractive', '-Command', aclCommand];
  const options = { windowsHide: true, stdio: 'ignore', timeout: 15_000, env: { ...process.env, CNC_SETUP_PRIVATE_FILE: path, CNC_SETUP_PRIVATE_OPERATION: operation, CNC_SETUP_REQUIRE_PROTECTED: String(protectedAcl) } };
  let result = spawnSync('pwsh', args, options);
  // Windows PowerShell remains a valid ACL verifier on machines without PowerShell 7.
  if (result.error?.code === 'ENOENT') result = spawnSync('powershell.exe', args, options);
  if (result.status !== 0) throw new Error('Private file ACL could not be verified');
}

export function assertPrivateFile(path, protectedAcl = false) {
  if (!isAbsolute(path) || !existsSync(path) || !lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error('A private regular file is required');
  checkAcl(path, 'verify', protectedAcl);
}

export function writePrivateFile(path, contents) {
  closeSync(openSync(path, 'wx', 0o600));
  try {
    checkAcl(path, 'restrict', true);
    writeFileSync(path, contents, { encoding: 'utf8', mode: 0o600 });
    assertPrivateFile(path, true);
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}

export function defaultPrivateFiles(localAppData = process.env.LOCALAPPDATA) {
  if (!localAppData || !isAbsolute(localAppData)) throw new Error('Known local mock metadata is unavailable');
  const candidates = ['cnc-dashboard-mock-20261027-ready', 'cnc-dashboard-mock'].map((name) => join(localAppData, name)).filter((root) => existsSync(join(root, 'connection.private.xml')));
  if (candidates.length !== 1) throw new Error('Exactly one known local mock target is required');
  return { root: candidates[0], connectionFile: join(candidates[0], 'connection.private.xml'), passwordFile: join(candidates[0], 'phase03-shared-login.private') };
}

export function assertIgnoredDestination(codeRoot, output) {
  const path = relative(codeRoot, output);
  if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('Configuration destination is outside the expected workspace');
  const options = { stdio: 'ignore', windowsHide: true };
  if (spawnSync('git', ['-C', codeRoot, 'check-ignore', '--quiet', '--no-index', '--', path], options).status !== 0 || spawnSync('git', ['-C', codeRoot, 'ls-files', '--error-unmatch', '--', path], options).status === 0) throw new Error('Secret destination must be ignored and untracked');
}

const localSchema = z.object({
  JWT_ACCESS_SECRET: z.string().min(32), CSRF_SIGNING_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1), JWT_AUDIENCE: z.string().min(1),
  PUBLIC_APP_ORIGIN: z.string().url(), COOKIE_SECURE: z.literal('false'),
  SHARED_LOGIN_PASSWORD_FILE: z.string().min(1), NODE_ENV: z.literal('development'),
  PORT: z.coerce.number().int().min(1024).max(65535),
}).passthrough();

function validatePassword(path) {
  assertPrivateFile(path);
  const password = readFileSync(path, 'utf8');
  if (!password || Buffer.byteLength(password, 'utf8') > 72) throw new Error('Existing shared password file is invalid');
}

function buildAppConfig(passwordFile) {
  const normalizedPath = passwordFile.replaceAll('\\', '/');
  if (/[\r\n"]/.test(normalizedPath)) throw new Error('Unsupported private password-file path');
  return [
    `JWT_ACCESS_SECRET=${randomBytes(32).toString('hex')}`,
    `CSRF_SIGNING_SECRET=${randomBytes(32).toString('hex')}`,
    'JWT_ISSUER=cnc-dashboard', 'JWT_AUDIENCE=cnc-dashboard-browser',
    'PUBLIC_APP_ORIGIN=http://localhost:5173', 'COOKIE_SECURE=false',
    `SHARED_LOGIN_PASSWORD_FILE="${normalizedPath}"`, 'NODE_ENV=development', 'PORT=3000',
  ].join('\n') + '\n';
}

export function ensureLocalConfig({ output, passwordFile, dryRun = false }) {
  validatePassword(passwordFile);
  if (existsSync(output)) {
    assertPrivateFile(output, true);
    const text = readFileSync(output, 'utf8');
    const names = text.split(/\r?\n/).filter((line) => line && !line.trim().startsWith('#')).map((line) => /^([A-Z_]+)=/.exec(line)?.[1]);
    if (names.some((name) => !name) || new Set(names).size !== names.length) throw new Error('Existing local configuration is invalid');
    const existing = parseEnv(text);
    if (Object.keys(existing).length === 1 && existing.DATABASE_URL) {
      if (!['postgres:', 'postgresql:'].includes(new URL(existing.DATABASE_URL).protocol)) throw new Error('Invalid database-only configuration');
      if (dryRun) return 'database-only';
      writeFileSync(output, text.trimEnd() + '\n' + buildAppConfig(passwordFile));
      assertPrivateFile(output, true);
      return 'completed';
    }
    const parsed = localSchema.safeParse(existing);
    if (!parsed.success) throw new Error('Existing local configuration is invalid');
    const env = parsed.data;
    const origin = new URL(env.PUBLIC_APP_ORIGIN);
    const storedPath = resolve(env.SHARED_LOGIN_PASSWORD_FILE), requestedPath = resolve(passwordFile);
    if (env.JWT_ACCESS_SECRET === env.CSRF_SIGNING_SECRET || origin.origin !== env.PUBLIC_APP_ORIGIN || origin.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(origin.hostname) || (process.platform === 'win32' ? storedPath.toLowerCase() !== requestedPath.toLowerCase() : storedPath !== requestedPath)) throw new Error('Existing local configuration conflicts with the approved setup');
    return 'reused';
  }
  if (dryRun) return 'missing';
  const contents = buildAppConfig(passwordFile);
  writePrivateFile(output, contents);
  return 'created';
}
