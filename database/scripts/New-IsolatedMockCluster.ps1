[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Root,
  [ValidateRange(1024,65535)][int]$Port = 55438,
  [ValidateSet('CNC-_Inspection-_Trend_Dashboard')][string]$Database = 'CNC-_Inspection-_Trend_Dashboard',
  [string]$PgBin = ''
)
$ErrorActionPreference = 'Stop'
if ($Database -cne 'CNC-_Inspection-_Trend_Dashboard') { throw 'Exact approved project database name required' }
if ($Database -match 'irepodb|prod') { throw 'Production database name forbidden' }
$quotedDatabase = '"' + $Database.Replace('"','""') + '"'
$clusterRoot = [IO.Path]::GetFullPath($Root)
$codeRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if ($clusterRoot.StartsWith($codeRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Cluster and credentials must be outside Code/Git'
}
if (Test-Path -LiteralPath $clusterRoot) { throw 'Root exists; refusing overwrite/reinitialize' }
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
try { $listener.Start() } finally { $listener.Stop() }
if ($PgBin) {
  $initdb = Join-Path $PgBin 'initdb.exe'; $pgctl = Join-Path $PgBin 'pg_ctl.exe'; $psql = Join-Path $PgBin 'psql.exe'
} else {
  $initdb = (Get-Command initdb -ErrorAction Stop).Source
  $pgctl = (Get-Command pg_ctl -ErrorAction Stop).Source
  $psql = (Get-Command psql -ErrorAction Stop).Source
}
$null = New-Item -ItemType Directory -Path $clusterRoot
if ($IsWindows -or $env:OS -eq 'Windows_NT') {
  $acl = Get-Acl -LiteralPath $clusterRoot
  $acl.SetAccessRuleProtection($true, $false)
  $who = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($who, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $clusterRoot -AclObject $acl
} else { throw 'This provisioner is for Windows; portable psql/Node commands are in README' }
$adminPassword = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$setupPassword = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$pwFile = Join-Path $clusterRoot 'init-password.private'
$passFile = Join-Path $clusterRoot 'pgpass.private'
$dataDir = Join-Path $clusterRoot 'pgdata'
[IO.File]::WriteAllText($pwFile, $adminPassword)
[IO.File]::WriteAllText($passFile, "127.0.0.1:${Port}:*:cnc_mock_admin:${adminPassword}`n127.0.0.1:${Port}:*:cnc_mock_setup:${setupPassword}`n")
$previousPassFile = $env:PGPASSFILE
try {
  & $initdb --pgdata=$dataDir --username=cnc_mock_admin --pwfile=$pwFile --auth-host=scram-sha-256 --auth-local=scram-sha-256 --encoding=UTF8 --locale=C | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "initdb exit $LASTEXITCODE" }
  Remove-Item -LiteralPath $pwFile
  [IO.File]::AppendAllText((Join-Path $dataDir 'postgresql.conf'), "`nlisten_addresses = '127.0.0.1'`nport = $Port`npassword_encryption = 'scram-sha-256'`nlog_statement = 'none'`nlog_min_error_statement = 'panic'`nlog_parameter_max_length = 0`nlog_parameter_max_length_on_error = 0`n")
  # pg_ctl starts a long-lived child; avoid inherited PowerShell pipeline handles.
  $ctlArgs = @('-D', ('"' + $dataDir + '"'), '-l', ('"' + (Join-Path $clusterRoot 'postgres.log') + '"'), '-w', 'start')
  $ctlProcess = Start-Process -FilePath $pgctl -ArgumentList $ctlArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $clusterRoot 'pgctl.stdout.log') -RedirectStandardError (Join-Path $clusterRoot 'pgctl.stderr.log')
  # WaitForExit waits only for pg_ctl. Start-Process -Wait also waits for postgres.
  $ctlProcess.WaitForExit()
  if ($ctlProcess.ExitCode -ne 0) { throw "pg_ctl exit $($ctlProcess.ExitCode)" }
  $env:PGPASSFILE = $passFile
  $roleSql = @"
BEGIN;
CREATE ROLE cnc_mock_setup LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$setupPassword';
CREATE ROLE cnc_web_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE cnc_worker_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT cnc_web_runtime, cnc_worker_runtime TO cnc_mock_setup;
COMMIT;
CREATE DATABASE $quotedDatabase OWNER cnc_mock_setup ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE $quotedDatabase FROM PUBLIC;
GRANT CONNECT ON DATABASE $quotedDatabase TO cnc_mock_setup, cnc_web_runtime, cnc_worker_runtime;
COMMENT ON DATABASE $quotedDatabase IS 'cnc-dashboard:mock:v1';
"@
  $roleSql | & $psql -X -w -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $Port -U cnc_mock_admin -d postgres 2> (Join-Path $clusterRoot 'bootstrap.stderr.private.log') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Bootstrap failed; inspect private server log locally without sharing credentials' }
  @{
    HostAddress='127.0.0.1'; Port=$Port; Database=$Database; SetupUser='cnc_mock_setup'
    PassFile=$passFile; DataDirectory=$dataDir; PgCtl=$pgctl
  } | Export-Clixml -LiteralPath (Join-Path $clusterRoot 'connection.private.xml')
  Write-Output "CREATED isolated MOCK cluster host=127.0.0.1 port=$Port database=$Database owner=cnc_mock_setup"
  Write-Output "Connection metadata: $(Join-Path $clusterRoot 'connection.private.xml')"
} finally {
  $env:PGPASSFILE = $previousPassFile
  if (Test-Path -LiteralPath $pwFile) { Remove-Item -LiteralPath $pwFile }
  $adminPassword = $null; $setupPassword = $null; $roleSql = $null
}
