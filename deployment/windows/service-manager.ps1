[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Install','Update','Check','Uninstall')][string]$Action,
  [switch]$Apply,
  [string]$AuthorizationFile
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7 -or $PSVersionTable.PSEdition -ne 'Core') {
  throw 'SERVICE_POWERSHELL_7_REQUIRED'
}
$serviceIds = @('IReporterWeb','IReporterFactorySync')
$syncId = 'IReporterFactorySync'
$syncAccount = "NT SERVICE\$syncId"

if ($Action -eq 'Check' -and -not $Apply) {
  foreach ($id in $serviceIds) {
    $service = Get-Service -Name $id -ErrorAction SilentlyContinue
    [pscustomobject]@{name=$id; status=if ($service) {[string]$service.Status} else {'Absent'}}
  }
  return
}
if (-not $Apply -or -not $AuthorizationFile) {
  throw 'SERVICE_APPLY_REQUIRES_SEPARATE_APPROVAL_AND_REVIEWED_HOST'
}
if ($Action -eq 'Check') {throw 'SERVICE_CHECK_IS_READ_ONLY'}
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw 'SERVICE_APPLY_REQUIRES_ADMIN'}
$approval = Get-Content -Raw -LiteralPath $AuthorizationFile | ConvertFrom-Json
if ($approval.scope -cne 'Sec310-reviewed-service-application' -or $approval.machine -ine $env:COMPUTERNAME -or
    $approval.action -cne $Action -or -not $approval.reference -or
    [DateTimeOffset]::Parse($approval.expiresAt) -le [DateTimeOffset]::UtcNow) {
  throw 'SERVICE_APPLY_AUTHORIZATION_MISMATCH'
}
function Get-ReviewedPath([string]$Path, [string]$Type) {
  if (-not [IO.Path]::IsPathFullyQualified($Path)) {throw 'SERVICE_ABSOLUTE_PATH_REQUIRED'}
  $item = Get-Item -LiteralPath $Path
  if (($Type -eq 'Directory') -ne $item.PSIsContainer -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'SERVICE_UNREVIEWED_PATH'
  }
  return $item.FullName
}
$wrapper = Get-ReviewedPath $approval.wrapper 'File'
$serviceDir = Get-ReviewedPath $approval.serviceDirectory 'Directory'
if ((Get-FileHash -LiteralPath $wrapper -Algorithm SHA256).Hash -ine $approval.wrapperSha256) {throw 'SERVICE_WRAPPER_HASH_MISMATCH'}
$lock = [Threading.Mutex]::new($false,'Global\IReporterServiceInstallation')
if (-not $lock.WaitOne(0)) {$lock.Dispose(); throw 'SERVICE_APPLY_IN_PROGRESS'}

function Invoke-ServiceHost([string]$Id,[string]$Command) {
  & $wrapper $Command (Join-Path $serviceDir ($Id+'.xml')) --no-elevate
  if ($LASTEXITCODE -ne 0) {throw ('SERVICE_HOST_'+$Command.ToUpperInvariant()+'_FAILED')}
}
function Wait-ServiceState([string]$Id,[string]$State) {
  $service = Get-Service -Name $Id
  $service.WaitForStatus([ServiceProcess.ServiceControllerStatus]$State,[TimeSpan]::FromSeconds(45))
}
function Get-InstallState([string]$Id) {
  $service = Get-CimInstance Win32_Service -Filter "Name='$Id'"
  if (-not $service) {return $null}
  $config = Join-Path $serviceDir ($Id+'.xml')
  $path = [string]$service.PathName
  if ($path -ine ('"'+$wrapper+'" "'+$config+'"') -or
      -not (Test-Path -LiteralPath $config -PathType Leaf)) {throw 'SERVICE_NAME_COLLISION'}
  return $service
}
function Publish-Manifest([string]$Id,[byte[]]$Content) {
  $path = Join-Path $serviceDir ($Id+'.xml')
  $temporary = Join-Path $serviceDir ($Id+'.'+[Guid]::NewGuid().ToString('N')+'.tmp')
  [IO.File]::WriteAllBytes($temporary,$Content)
  if ([IO.File]::Exists($path)) {[IO.File]::Replace($temporary,$path,$null)}
  else {[IO.File]::Move($temporary,$path)}
}
function New-Manifest([string]$Id,[string]$Entry,[string]$Arguments,[string]$EnvironmentFile,[string]$LogDirectory) {
  $escape = {param($value) [Security.SecurityElement]::Escape($value)}
  $definition = @"
<service>
  <id>$Id</id>
  <name>$Id</name>
  <executable>$(& $escape $node)</executable>
  <arguments>$(& $escape ('"'+ $Entry + '" ' + $Arguments))</arguments>
  <workingdirectory>$(& $escape $release)</workingdirectory>
  <env name="CNC_ENV_FILE" value="$(& $escape $EnvironmentFile)" />
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <onfailure action="restart" delay="15 sec" />
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>45 sec</stoptimeout>
  <depend>$(& $escape $approval.postgresService)</depend>
  <autoRefresh>false</autoRefresh>
  <serviceaccount><username>NT AUTHORITY\LocalService</username></serviceaccount>
  <logpath>$(& $escape $LogDirectory)</logpath>
  <log mode="roll" />
</service>
"@
  return [Text.UTF8Encoding]::new($false).GetBytes($definition)
}
function Test-WebReady {
  $until = [DateTimeOffset]::UtcNow.AddSeconds(45)
  do {
    try {
      $reply = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
      if ($reply.status -ceq 'ok') {return}
    } catch {}
    Start-Sleep -Milliseconds 500
  } while ([DateTimeOffset]::UtcNow -lt $until)
  throw 'SERVICE_WEB_READINESS_FAILED'
}
function Start-ManagedServices {
  $sync = Get-InstallState $syncId
  if ($sync.StartName -ine $syncAccount) {throw 'SERVICE_SYNC_IDENTITY_MISMATCH'}
  if (Get-NetTCPConnection -LocalPort $healthUrl.Port -State Listen -ErrorAction SilentlyContinue) {
    throw 'SERVICE_WEB_PORT_IN_USE'
  }
  Invoke-ServiceHost 'IReporterWeb' 'start'
  Wait-ServiceState 'IReporterWeb' 'Running'
  Test-WebReady
  Invoke-ServiceHost 'IReporterFactorySync' 'start'
  Wait-ServiceState 'IReporterFactorySync' 'Running'
}

try {
  $existing = @{}
  foreach ($id in $serviceIds) {$existing[$id] = Get-InstallState $id}
  if ($Action -eq 'Uninstall') {
    foreach ($id in @('IReporterFactorySync','IReporterWeb')) {
      if (-not $existing[$id]) {continue}
      if ($existing[$id].State -ne 'Stopped') {Invoke-ServiceHost $id 'stop'; Wait-ServiceState $id 'Stopped'}
      Invoke-ServiceHost $id 'uninstall'
      $until = [DateTimeOffset]::UtcNow.AddSeconds(15)
      while ((Get-Service -Name $id -ErrorAction SilentlyContinue) -and [DateTimeOffset]::UtcNow -lt $until) {
        Start-Sleep -Milliseconds 250
      }
      if (Get-Service -Name $id -ErrorAction SilentlyContinue) {throw 'SERVICE_REMOVAL_PENDING'}
      Remove-Item -LiteralPath (Join-Path $serviceDir ($id+'.xml'))
    }
    return
  }
  $release = Get-ReviewedPath $approval.releaseDirectory 'Directory'
  $node = Get-ReviewedPath $approval.nodeExecutable 'File'
  $envFile = Get-ReviewedPath $approval.envFile 'File'
  $syncEnvFile = Get-ReviewedPath $approval.syncEnvFile 'File'
  if ($envFile -ieq $syncEnvFile) {throw 'SERVICE_ENV_FILES_MUST_DIFFER'}
  $webLogs = Get-ReviewedPath (Join-Path $serviceDir 'logs-web') 'Directory'
  $syncLogs = Get-ReviewedPath (Join-Path $serviceDir 'logs-sync') 'Directory'
  $healthUrl = [Uri]$approval.healthUrl
  if (-not $healthUrl.IsAbsoluteUri -or $healthUrl.Host -ne '127.0.0.1' -or
      $healthUrl.Scheme -ne 'http' -or $healthUrl.PathAndQuery -ne '/health/live' -or
      $healthUrl.UserInfo -or $healthUrl.Fragment -or $approval.postgresService -notmatch '^[A-Za-z0-9_.-]+$') {
    throw 'SERVICE_READINESS_CONFIGURATION_INVALID'
  }
  if ((Get-Service -Name $approval.postgresService).Status -ne 'Running') {throw 'SERVICE_POSTGRES_NOT_READY'}
  $webEntry = Get-ReviewedPath (Join-Path $release 'apps/backend/dist/server.js') 'File'
  $syncEntry = Get-ReviewedPath (Join-Path $release 'apps/backend/dist/factory-sync-worker.js') 'File'
  $priorEnv = $env:CNC_ENV_FILE
  try {
    $env:CNC_ENV_FILE = $envFile
    & $node (Join-Path $release 'deployment/windows/service-readiness.mjs') $healthUrl.AbsoluteUri $syncEnvFile
    if ($LASTEXITCODE -ne 0) {throw 'SERVICE_DEPENDENCY_READINESS_FAILED'}
  } finally {$env:CNC_ENV_FILE = $priorEnv}
  $manifests = @{
    IReporterWeb = (New-Manifest 'IReporterWeb' $webEntry '--built-web' $envFile $webLogs)
    IReporterFactorySync = (New-Manifest $syncId $syncEntry '--service' $syncEnvFile $syncLogs)
  }
  if ($existing[$syncId] -and $existing[$syncId].StartName -ine $syncAccount) {
    throw 'SERVICE_ACCOUNT_CHANGE_REQUIRES_REINSTALL'
  }
  if ($Action -eq 'Install') {
    if ($existing.IReporterWeb -and $existing.IReporterFactorySync) {
      foreach ($id in $serviceIds) {
        $actual = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $serviceDir ($id+'.xml'))))
        if ($actual -cne [Convert]::ToBase64String($manifests[$id])) {throw 'SERVICE_INSTALL_REQUIRES_UPDATE'}
      }
      [pscustomobject]@{status='AlreadyInstalled';changed=$false}
      return
    }
    foreach ($id in $serviceIds) {
      if ($existing[$id] -or (Test-Path -LiteralPath (Join-Path $serviceDir ($id+'.xml')))) {throw 'SERVICE_INSTALL_COLLISION'}
    }
    $installed = [Collections.Generic.List[string]]::new()
    $rendered = [Collections.Generic.List[string]]::new()
    try {
      foreach ($id in $serviceIds) {
        Publish-Manifest $id $manifests[$id]
        $rendered.Add($id)
        Invoke-ServiceHost $id 'install'
        $installed.Add($id)
        if ($id -eq $syncId) {
          # WinSW registers under LocalService. Bind the passwordless virtual
          # account in SCM before the wrapper is allowed to start.
          & (Join-Path $env:SystemRoot 'System32/sc.exe') config $syncId 'obj=' $syncAccount
          if ($LASTEXITCODE -ne 0) {throw 'SERVICE_SYNC_IDENTITY_CONFIGURATION_FAILED'}
        }
      }
      Start-ManagedServices
    } catch {
      foreach ($id in @('IReporterFactorySync','IReporterWeb')) {
        if (-not $installed.Contains($id)) {continue}
        if ((Get-Service -Name $id).Status -ne 'Stopped') {Invoke-ServiceHost $id 'stop'; Wait-ServiceState $id 'Stopped'}
        Invoke-ServiceHost $id 'uninstall'
      }
      foreach ($id in $rendered) {
        if (-not (Get-Service -Name $id -ErrorAction SilentlyContinue)) {
          Remove-Item -LiteralPath (Join-Path $serviceDir ($id+'.xml'))
        }
      }
      throw
    }
  } else {
    $previous = @{}
    foreach ($id in $serviceIds) {
      if (-not $existing[$id]) {throw 'SERVICE_UPDATE_REQUIRES_MANAGED_INSTALL'}
      $previous[$id] = [IO.File]::ReadAllBytes((Join-Path $serviceDir ($id+'.xml')))
      $manifest = [xml][Text.Encoding]::UTF8.GetString($previous[$id])
      if ($manifest.service.depend -cne $approval.postgresService) {throw 'SERVICE_DEPENDENCY_CHANGE_REQUIRES_REINSTALL'}
    }
    try {
      foreach ($id in @('IReporterFactorySync','IReporterWeb')) {
        if ($existing[$id].State -ne 'Stopped') {Invoke-ServiceHost $id 'stop'; Wait-ServiceState $id 'Stopped'}
      }
      foreach ($id in $serviceIds) {Publish-Manifest $id $manifests[$id]}
      Start-ManagedServices
    } catch {
      try {
        foreach ($id in @('IReporterFactorySync','IReporterWeb')) {
          if ((Get-Service -Name $id).Status -ne 'Stopped') {Invoke-ServiceHost $id 'stop'; Wait-ServiceState $id 'Stopped'}
        }
        foreach ($id in $serviceIds) {Publish-Manifest $id $previous[$id]}
        foreach ($id in $serviceIds) {
          if ($existing[$id].State -eq 'Running') {Invoke-ServiceHost $id 'start'; Wait-ServiceState $id 'Running'}
        }
      } catch {throw 'SERVICE_UPDATE_ROLLBACK_FAILED'}
      throw 'SERVICE_UPDATE_ROLLED_BACK'
    }
  }
} finally {
  $lock.ReleaseMutex()
  $lock.Dispose()
}
