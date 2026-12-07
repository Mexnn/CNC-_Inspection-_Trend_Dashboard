import { closeSync, existsSync, lstatSync, openSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';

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

export function assertIgnoredDestination(codeRoot, output) {
  const path = relative(codeRoot, output);
  if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('Configuration destination is outside the expected workspace');
  const options = { stdio: 'ignore', windowsHide: true };
  if (spawnSync('git', ['-C', codeRoot, 'check-ignore', '--quiet', '--no-index', '--', path], options).status !== 0 || spawnSync('git', ['-C', codeRoot, 'ls-files', '--error-unmatch', '--', path], options).status === 0) throw new Error('Secret destination must be ignored and untracked');
}
