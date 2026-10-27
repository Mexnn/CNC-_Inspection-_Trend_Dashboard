[CmdletBinding()]
param([Parameter(Mandatory)][string]$ConnectionFile,[switch]$ExistingSnapshotOnly)
$ErrorActionPreference='Stop'
$c=Import-Clixml -LiteralPath $ConnectionFile
if ($c.HostAddress -ne '127.0.0.1' -or $c.Database -cne 'CNC-_Inspection-_Trend_Dashboard') { throw 'Unsafe connection metadata' }
$env:PGPASSFILE=$c.PassFile
$psql=(Get-Command psql -ErrorAction Stop).Source
$manager=Join-Path $PSScriptRoot '../scripts/manage.mjs'
function Invoke-Admin([string]$Sql) {
  $result=$Sql | & $psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $c.Port -U cnc_mock_admin -d postgres
  if ($LASTEXITCODE -ne 0) { throw 'Admin SQL failed' }; return $result
}
function Invoke-Setup([string]$Db,[string]$Sql) {
  $result=$Sql | & $psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $c.Port -U $c.SetupUser -d $Db
  if ($LASTEXITCODE -ne 0) { throw 'Setup SQL failed' }; return $result
}
function Invoke-Manage([string]$Command,[string]$Db,[bool]$ExpectedPass=$true) {
  $argsList=@($manager,$Command,'--host','127.0.0.1','--port',[string]$c.Port,'--database',$Db,'--user',$c.SetupUser)
  if ($Command -eq 'verify') { $argsList+='--with-seed' }
  $output = & node @argsList 2>&1
  $code=$LASTEXITCODE
  if (($code -eq 0) -ne $ExpectedPass) { throw "Unexpected manager exit $code for $Command $Db : $output" }
  Write-Output "PASS $Command $Db expectedSuccess=$ExpectedPass"
}
if ($ExistingSnapshotOnly) {
  Invoke-Manage schema $c.Database
  Invoke-Manage seed $c.Database
  Invoke-Manage verify $c.Database
  Write-Output 'PASS existing snapshot checks only; no databases, accounts or authentication changes'
  exit 0
}
$actualDir=Invoke-Admin 'SHOW data_directory;'
if ([IO.Path]::GetFullPath($actualDir) -ne [IO.Path]::GetFullPath($c.DataDirectory)) { throw 'Wrong PostgreSQL cluster; refusing database creation' }
$marker=Invoke-Admin "SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='$($c.Database)';"
if ($marker -ne 'cnc-dashboard:mock:v1') { throw 'Missing project mock marker' }
$suffix=Get-Date -Format 'yyyyMMddHHmmss'
$qa="cnc_mock_qa_$suffix"; $rollback="cnc_mock_rollback_$suffix"; $drift="cnc_mock_drift_$suffix"
foreach ($db in @($qa,$rollback,$drift)) {
  $quotedDb='"'+$db.Replace('"','""')+'"'
  $null=Invoke-Admin "CREATE DATABASE $quotedDb OWNER cnc_mock_setup TEMPLATE template0 ENCODING 'UTF8'; REVOKE ALL ON DATABASE $quotedDb FROM PUBLIC; GRANT CONNECT ON DATABASE $quotedDb TO cnc_mock_setup,cnc_web_runtime,cnc_worker_runtime; COMMENT ON DATABASE $quotedDb IS 'cnc-dashboard:mock:v1';"
}
Invoke-Manage schema $qa
$before=Invoke-Setup $qa 'SELECT (SELECT count(*) FROM report_1562)+(SELECT count(*) FROM report_1597);'
if ($before -ne '0') { throw 'Schema command seeded rows' }
Invoke-Manage schema $qa
Invoke-Manage seed $qa
Invoke-Manage seed $qa
Invoke-Manage verify $qa
$sampleId=Invoke-Setup $qa 'SELECT min(rep_top_id) FROM report_1562;'
$sampleValue=Invoke-Setup $qa "SELECT cluster_1_18_n::text FROM report_1562 WHERE rep_top_id=$sampleId;"
if ($sampleId -notmatch '^\d+$' -or $sampleValue -notmatch '^-?\d+(\.\d+)?$') { throw 'Unexpected synthetic probe value' }
$null=Invoke-Setup $qa "UPDATE report_1562 SET cluster_1_18_n=NULL WHERE rep_top_id=$sampleId;"
Invoke-Manage seed $qa $false
$null=Invoke-Setup $qa "UPDATE report_1562 SET cluster_1_18_n=$sampleValue WHERE rep_top_id=$sampleId;"
Invoke-Manage verify $qa
Invoke-Manage schema $drift
$null=Invoke-Setup $drift 'ALTER TABLE report_1562 ADD COLUMN unexpected integer;'
Invoke-Manage schema $drift $false
Invoke-Manage seed $drift $false
$null=Invoke-Setup $rollback "CREATE TYPE public.users AS ENUM ('intentional_collision');"
Invoke-Manage schema $rollback $false
$remaining=Invoke-Setup $rollback "SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r';"
if ($remaining -ne '0') { throw 'Failed migration left partial tables' }
Invoke-Manage schema irepodb $false
Invoke-Manage verify $c.Database
Write-Output "PASS integration: replay, separate seed, data drift, DDL drift, atomic failure, target refusal and unchanged primary mock"
Write-Output "QA-only databases retained: $qa $drift $rollback"
