[CmdletBinding()]
param([Parameter(Mandatory)][string]$ConnectionFile)

$ErrorActionPreference='Stop'
$connection=Import-Clixml -LiteralPath $ConnectionFile
if($connection.HostAddress -cne '127.0.0.1' -or $connection.Database -cne 'CNC-_Inspection-_Trend_Dashboard' -or $connection.SetupUser -cne 'cnc_mock_setup' -or $connection.Port -lt 1024 -or $connection.Port -gt 65535){throw 'Unsafe local mock target metadata.'}
$bootstrap=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../scripts/Initialize-WebDbLogin.ps1') -Raw
$guard=[regex]::Match($bootstrap,'(?s)DO \$guard\$.*?END \$guard\$;').Value
if(-not $guard -or -not $guard.Contains("has_table_privilege('cnc_web_app',r.oid,privilege)")){throw 'Cannot locate the runtime privilege guard.'}
# Inject a catalog result into this copy of the guard; no actual ACL is changed.
$simulatedGuard=$guard.Replace('has_table_privilege(', 'pg_temp.simulated_table_privilege(')
$sql=@'
BEGIN;
DO $target$
BEGIN
 IF current_database()<>'CNC-_Inspection-_Trend_Dashboard'
 OR host(inet_server_addr())<>'127.0.0.1'
 OR replace(current_setting('data_directory'),chr(92),'/')<>__DATA_DIRECTORY__
 OR current_setting('server_version_num')::integer<170000
 OR NOT EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)='cnc_mock_setup' AND shobj_description(oid,'pg_database')='cnc-dashboard:mock:v1')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app' AND shobj_description(oid,'pg_authid')='cnc-dashboard:web-runtime:v1')
 THEN RAISE EXCEPTION 'Unsafe privilege regression target'; END IF;
END $target$;
__REAL_GUARD__
CREATE FUNCTION pg_temp.simulated_table_privilege(role_name name,table_oid oid,privilege text) RETURNS boolean
LANGUAGE sql AS $function$
 SELECT CASE WHEN privilege='MAINTAIN' AND table_oid=to_regclass('public.'||current_setting('cnc.test_maintain_table',true))
 THEN true ELSE pg_catalog.has_table_privilege(role_name,table_oid,privilege) END;
$function$;
DO $regression$
DECLARE source_table text; rejected boolean; error_message text;
BEGIN
 FOREACH source_table IN ARRAY ARRAY['report_1562','report_1597'] LOOP
  PERFORM set_config('cnc.test_maintain_table',source_table,true);
  rejected=false;
  BEGIN
   EXECUTE $injected$__SIMULATED_GUARD__$injected$;
  EXCEPTION WHEN raise_exception THEN
   GET STACKED DIAGNOSTICS error_message=MESSAGE_TEXT;
   IF error_message=format('table ACL mismatch %s MAINTAIN',source_table) THEN rejected=true;
   ELSE RAISE; END IF;
  END;
  IF NOT rejected THEN RAISE EXCEPTION 'Guard accepted simulated effective MAINTAIN on %',source_table; END IF;
 END LOOP;
END $regression$;
ROLLBACK;
SELECT 'ok';
'@
$dataDirectory="'"+$connection.DataDirectory.Replace('\','/').Replace("'","''")+"'"
$sql=$sql.Replace('__DATA_DIRECTORY__',$dataDirectory).Replace('__REAL_GUARD__',$guard).Replace('__SIMULATED_GUARD__',$simulatedGuard)
$previous=@{PGPASSFILE=$env:PGPASSFILE;PGPASSWORD=$env:PGPASSWORD;PGSERVICE=$env:PGSERVICE;PGSERVICEFILE=$env:PGSERVICEFILE;PGCONNECT_TIMEOUT=$env:PGCONNECT_TIMEOUT}
try {
 $env:PGPASSFILE=$connection.PassFile
 $env:PGCONNECT_TIMEOUT='5'
 Remove-Item Env:PGPASSWORD,Env:PGSERVICE,Env:PGSERVICEFILE -ErrorAction SilentlyContinue
 $output=$sql | & psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $connection.Port -U cnc_mock_admin -d $connection.Database 2>&1
 if($LASTEXITCODE -ne 0 -or ($output -join "`n").Trim() -cne 'ok'){throw "Privilege guard regression failed: $($output -join ' ')"}
 Write-Output 'PASS actual runtime ACL guard; simulated effective MAINTAIN rejected on both Source tables; transaction rolled back; no GRANT or persistent changes'
} finally {
 foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
}
exit 0
