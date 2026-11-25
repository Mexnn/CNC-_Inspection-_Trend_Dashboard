import { execFileSync } from 'node:child_process';
import { basename, dirname, isAbsolute, join } from 'node:path';

const readEnrollment=String.raw`
$ErrorActionPreference='Stop'
$trusted=@('S-1-5-18','S-1-5-32-544')
function Assert-ProtectedAcl($acl,$property,$forbidden){
  $sidType=[Security.Principal.SecurityIdentifier]
  if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner($sidType).Value -notin $trusted){throw 'ACL'}
  foreach($rule in $acl.GetAccessRules($true,$true,$sidType)){
    if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted -and
       -not ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
       ([int]$rule.$property -band [int]$forbidden)){throw 'ACL'}
  }
}
$hklm=[Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine','Registry64')
$key=$hklm.OpenSubKey('SOFTWARE\DashBoard-I-Reporter\FactoryAudit',$false)
if($readDashboard){
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  if($null -eq $key -or 'DashboardRelease' -notin $key.GetValueNames()){[Console]::Write('null');return}
  $registryWrites=[Security.AccessControl.RegistryRights]'SetValue,CreateSubKey,Delete,ChangePermissions,TakeOwnership'
  Assert-ProtectedAcl ($key.GetAccessControl()) 'RegistryRights' $registryWrites
  if($key.GetValueKind('DashboardRelease') -ne 'String'){throw 'DASHBOARD_RELEASE'}
  [Console]::Write($key.GetValue('DashboardRelease',$null,'DoNotExpandEnvironmentNames'));return
}
if($null -eq $key -or $key.GetValueKind('BudgetAnchor') -ne 'String' -or
   $key.GetValueKind('ActiveGrants') -ne 'String'){throw 'ENROLLMENT'}
$registryWrites=[Security.AccessControl.RegistryRights]'SetValue,CreateSubKey,Delete,ChangePermissions,TakeOwnership'
Assert-ProtectedAcl ($key.GetAccessControl()) 'RegistryRights' $registryWrites
$anchor=$key.GetValue('BudgetAnchor',$null,'DoNotExpandEnvironmentNames')
$grants=$key.GetValue('ActiveGrants',$null,'DoNotExpandEnvironmentNames')
$path=($anchor | ConvertFrom-Json).journalPath
if($path -notmatch '^[a-zA-Z]:\\' -or ([IO.DriveInfo]::new($path.Substring(0,3))).DriveType -ne 'Fixed'){throw 'PATH'}
$journal=Get-Item -LiteralPath $path -Force
$directory=$journal.Directory
if($journal.PSIsContainer -or ($journal.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
   ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'PATH'}
$directoryWrites=[Security.AccessControl.FileSystemRights]'Delete,DeleteSubdirectoriesAndFiles,ChangePermissions,TakeOwnership,WriteAttributes,WriteExtendedAttributes,CreateDirectories'
# NTFS shares the AppendData/CreateDirectories bit. Node's append handle also
# requests attribute writes, so enforce the file's data and replacement rights.
$journalWrites=[Security.AccessControl.FileSystemRights]'WriteData,Delete,DeleteSubdirectoriesAndFiles,ChangePermissions,TakeOwnership'
Assert-ProtectedAcl (Get-Acl -LiteralPath $directory.FullName) 'FileSystemRights' $directoryWrites
Assert-ProtectedAcl (Get-Acl -LiteralPath $path) 'FileSystemRights' $journalWrites
$runtime=$null
if($readRecurring){
  if($key.GetValueKind('RecurringRuntime') -ne 'String'){throw 'RECURRING_ENROLLMENT'}
  $runtime=$key.GetValue('RecurringRuntime',$null,'DoNotExpandEnvironmentNames')
  $r=$runtime | ConvertFrom-Json
  $recurringJournal=Get-Item -LiteralPath $r.journalPath -Force
  if($recurringJournal.PSIsContainer -or ($recurringJournal.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    $recurringJournal.Directory.FullName -ine $directory.FullName){throw 'RECURRING_PATH'}
  Assert-ProtectedAcl (Get-Acl -LiteralPath $recurringJournal.FullName) 'FileSystemRights' $journalWrites
  $secret=Get-Item -LiteralPath $r.writerPasswordPath -Force
  if($secret.PSIsContainer -or ($secret.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    $secret.Length -lt 1 -or $secret.Length -gt 4096 -or
    ([IO.DriveInfo]::new($secret.FullName.Substring(0,3))).DriveType -ne 'Fixed'){throw 'WRITER_SECRET_PATH'}
  $secretAcl=Get-Acl -LiteralPath $secret.FullName
  $secretWrites=[Security.AccessControl.FileSystemRights]'WriteData,AppendData,Delete,ChangePermissions,TakeOwnership,WriteAttributes,WriteExtendedAttributes'
  Assert-ProtectedAcl $secretAcl 'FileSystemRights' $secretWrites
  $readers=$trusted+@([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
  foreach($rule in $secretAcl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
    if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $readers -and
      -not ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
      ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadData)){throw 'WRITER_SECRET_ACL'}
  }
}
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::Write((@{anchor=$anchor;grants=$grants;runtime=$runtime} | ConvertTo-Json -Compress))
`;

/** Read the single machine enrollment from the native registry view. The
 * shell is resolved from a loaded OS module, outside caller PATH/env/cwd. */
function readMachineEnrollment(readRecurring:boolean,readDashboard=false):unknown {
  if(process.platform!=='win32')throw Error('AUDIT_BUDGET_HOST_UNSUPPORTED');
  try{
    const report=process.report.getReport() as {sharedObjects?:string[]};
    const dll=report.sharedObjects?.find(path=>isAbsolute(path)&&basename(path).toLowerCase()==='ntdll.dll'&&
      basename(dirname(path)).toLowerCase()==='system32');
    if(!dll)throw Error('SYSTEM_DIRECTORY');
    const system=dirname(dll);
    const shell=join(system,'WindowsPowerShell','v1.0');
    const exe=join(shell,'powershell.exe');
    const value=execFileSync(exe,['-NoProfile','-NonInteractive','-Command',(readRecurring?'$readRecurring=$true;':'$readRecurring=$false;')+(readDashboard?'$readDashboard=$true;':'$readDashboard=$false;')+readEnrollment],
      {encoding:'utf8',timeout:8000,maxBuffer:readRecurring?4_000_000:256_000,windowsHide:true,stdio:['ignore','pipe','pipe'],
        env:{SystemRoot:dirname(system),WINDIR:dirname(system),PATH:system,PSModulePath:join(shell,'Modules')}});
    const payload=JSON.parse(value);
    if(readDashboard)return payload;
    const anchor=JSON.parse(payload.anchor);
    if(!anchor||typeof anchor!=='object'||Array.isArray(anchor)||Object.hasOwn(anchor,'grants'))
      throw Error('BUDGET_ANCHOR');
    const audit={...anchor,grants:JSON.parse(payload.grants)};
    return readRecurring?{audit,runtime:JSON.parse(payload.runtime)}:audit;
  }catch{throw Error('AUDIT_BUDGET_ENROLLMENT_UNAVAILABLE');}
}

export function readMachineAuditEnrollment():unknown{return readMachineEnrollment(false);}
export function readMachineRecurringEnrollment():unknown{return readMachineEnrollment(true);}
export function readMachineDashboardRelease():unknown{return process.platform==='win32'?readMachineEnrollment(false,true):null;}
