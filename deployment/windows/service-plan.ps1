# Sec310: non-mutating Windows service preparation. No SCM registration.
[CmdletBinding()]
param(
  [ValidateSet('Check','Install','Update','Uninstall')][string]$Action='Check',
  [switch]$Apply
)
$ErrorActionPreference='Stop'
if($Apply){throw 'SERVICE_APPLY_REQUIRES_SEPARATE_APPROVAL_AND_REVIEWED_HOST'}
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$entry=Join-Path $root 'apps/backend/dist/server.js'
$index=Join-Path $root 'apps/frontend/dist/index.html'
foreach($file in @($entry,$index)){
  if(-not (Test-Path -LiteralPath $file -PathType Leaf)){throw 'SERVICE_BUILD_REQUIRED'}
  if((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'SERVICE_REPARSE_POINT'}
}
$plan=[ordered]@{
  schemaVersion=1; action=$Action; mode='plan-only'; applied=$false
  web=[ordered]@{name='IReporterWeb'; executable=$node; arguments=@($entry,'--built-web'); workingDirectory=$root; start='automatic-after-approval'}
  sync=[ordered]@{name='IReporterFactorySync'; separateProcess=$true; enabled=$false; intervalMs=15000; entrypoint=(Join-Path $root 'apps/backend/dist/factory-sync-worker.js'); start='automatic-disabled-after-approval'}
  postgres='existing independently managed service; no initialization or deletion'
  required=@('approved service wrapper and account','private ACL and explicit origin/TLS or reviewed trusted proxy','validated database identity and port availability','reviewed backup and rollback','explicit owner authorization')
  uninstall='remove reviewed service registration only; preserve data, private config and logs'
  update='stage and validate new immutable release; stop/fence old process; rollback to previous release on failure'
}
$plan|ConvertTo-Json -Depth 6
