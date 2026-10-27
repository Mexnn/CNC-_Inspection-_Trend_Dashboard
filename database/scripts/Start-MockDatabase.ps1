[CmdletBinding()]
param([Parameter(Mandatory)][string]$ConnectionFile)
$ErrorActionPreference='Stop'
$c=Import-Clixml -LiteralPath $ConnectionFile
if ($c.HostAddress -ne '127.0.0.1' -or $c.Database -cne 'CNC-_Inspection-_Trend_Dashboard' -or $c.SetupUser -cne 'cnc_mock_setup') { throw 'Unexpected project connection metadata' }
if (-not (Test-Path -LiteralPath (Join-Path $c.DataDirectory 'PG_VERSION'))) { throw 'Existing cluster not found; this command never initializes a cluster or account' }
if ([IO.Path]::GetFileName($c.PgCtl) -ine 'pg_ctl.exe') { throw 'Expected PostgreSQL pg_ctl executable' }
$clusterRoot=Split-Path -Parent $c.DataDirectory
& $c.PgCtl -D $c.DataDirectory status *> $null
$statusCode=$LASTEXITCODE
if ($statusCode -eq 3) {
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,[int]$c.Port)
  try { $listener.Start() } finally { $listener.Stop() }
  $ctlArgs=@('-D',('"'+$c.DataDirectory+'"'),'-l',('"'+(Join-Path $clusterRoot 'postgres.log')+'"'),'-w','start')
  $ctl=Start-Process -FilePath $c.PgCtl -ArgumentList $ctlArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $clusterRoot 'pgctl.stdout.log') -RedirectStandardError (Join-Path $clusterRoot 'pgctl.stderr.log')
  $ctl.WaitForExit()
  if ($ctl.ExitCode -ne 0) { throw 'Mock cluster failed to start; inspect its local log' }
  Write-Output 'Started the existing project cluster; no initdb, accounts, passwords or auth changes'
} elseif ($statusCode -eq 0) { Write-Output 'Existing project cluster is running; no stop or restart performed' }
else { throw "pg_ctl status failed ($statusCode); refusing to initialize or force a restart" }
$postmasterId=[int]([IO.File]::ReadAllLines((Join-Path $c.DataDirectory 'postmaster.pid'))[0])
$listeners=@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $c.Port -State Listen -ErrorAction Stop)
if (-not $listeners.Count -or ($listeners | Where-Object { $_.OwningProcess -ne $postmasterId })) { throw 'Port listener does not match this cluster process' }
$sql="SELECT json_build_object('db',current_database(),'address',host(inet_server_addr()),'port',inet_server_port(),'owner',pg_get_userbyid(datdba),'marker',shobj_description(oid,'pg_database')) FROM pg_database WHERE datname=current_database();"
$identity=$sql | & psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $c.Port -U $c.SetupUser -d $c.Database
if ($LASTEXITCODE -ne 0) { throw 'Connection failed; use the approved local authentication; this script never changes credentials' }
$info=$identity | ConvertFrom-Json
if ($info.db -cne $c.Database -or $info.address -ne '127.0.0.1' -or $info.port -ne $c.Port -or $info.owner -ne $c.SetupUser -or $info.marker -ne 'cnc-dashboard:mock:v1') { throw 'Connected server/database mismatch' }
& node (Join-Path $PSScriptRoot 'manage.mjs') verify --with-seed --host 127.0.0.1 --port $c.Port --database $c.Database --user $c.SetupUser
if ($LASTEXITCODE -ne 0) { throw 'Started/running cluster did not pass schema/data/runtime permission checks' }
