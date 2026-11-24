[CmdletBinding()]
param([string]$ConnectionFile)

$ErrorActionPreference='Stop'
if (-not $IsWindows) { throw 'This bootstrap currently supports Windows/PowerShell 7 only.' }
if(-not $ConnectionFile){
  $candidates=@((Join-Path $env:LOCALAPPDATA 'cnc-dashboard-mock-20261027-ready/connection.private.xml'),(Join-Path $env:LOCALAPPDATA 'cnc-dashboard-mock/connection.private.xml')) | Where-Object {Test-Path -LiteralPath $_}
  if(@($candidates).Count -ne 1){throw 'Expected exactly one known local mock connection metadata file; pass -ConnectionFile explicitly.'}
  $ConnectionFile=@($candidates)[0]
}
$connection=Import-Clixml -LiteralPath $ConnectionFile
if ($connection.HostAddress -cne '127.0.0.1' -or $connection.Database -cne 'CNC-_Inspection-_Trend_Dashboard' -or $connection.SetupUser -cne 'cnc_mock_setup' -or $connection.Port -lt 1024 -or $connection.Port -gt 65535) { throw 'Unsafe target metadata.' }
$codeRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$envFile=Join-Path $codeRoot '.env'
$envRelative='.env'
if ((Test-Path -LiteralPath $envFile) -and ([IO.File]::ReadLines($envFile) | Where-Object { $_ -cmatch '^\s*(?:export\s+)?WEBSITE_DB_\w+\s*=' } | Select-Object -First 1)) {
  throw 'Managed Website settings are already present. Use the managed setup verification or first-install enrollment; legacy provisioning did not run.'
}
$gitOutput=& git -C $codeRoot check-ignore --quiet --no-index -- $envRelative 2>&1
if($LASTEXITCODE -ne 0){throw 'Runtime env path is not gitignored; no secrets were created.'}
$gitOutput=& git -C $codeRoot ls-files --error-unmatch -- $envRelative 2>&1
if($LASTEXITCODE -eq 0){throw 'Runtime env path is tracked; refusing to store credentials.'}
if(-not (Test-Path -LiteralPath $connection.PassFile)){throw 'No local provisioner passfile; an authorized administrator must provision access first.'}
$previousPassFile=$env:PGPASSFILE
$previousPassword=$env:PGPASSWORD
$previousService=$env:PGSERVICE
$previousServiceFile=$env:PGSERVICEFILE
$env:PGPASSFILE=$connection.PassFile
Remove-Item Env:PGPASSWORD,Env:PGSERVICE,Env:PGSERVICEFILE -ErrorAction SilentlyContinue
$env:PGCONNECT_TIMEOUT='5'

function Invoke-Admin([string]$Sql,[string]$Database='postgres') {
  $output=$Sql | & psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $connection.Port -U cnc_mock_admin -d $Database 2>&1
  if($LASTEXITCODE -ne 0){throw 'Provisioner connection or SQL failed; verify local administrator privileges and target.'}
  return ($output -join "`n").Trim()
}
function Invoke-Web([string]$Sql,[string]$Database=$connection.Database,[bool]$ExpectSuccess=$true) {
  $env:PGPASSWORD=$script:webPassword
  $output=$Sql | & psql -X -w -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $connection.Port -U cnc_web_app -d $Database 2>&1
  $ok=$LASTEXITCODE -eq 0
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  if($ok -ne $ExpectSuccess){throw 'Web runtime login or denial check returned an unexpected result.'}
  return ($output -join "`n").Trim()
}
function Assert-PrivateFile([string]$Path) {
  $acl=Get-Acl -LiteralPath $Path
  $current=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  foreach($rule in $acl.Access){
    if($rule.AccessControlType -eq 'Allow'){
      try {$sid=$rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value} catch {throw 'Cannot verify env file ACL.'}
      if($sid -cne $current){throw 'Runtime env file is not private to the current Windows user.'}
    }
  }
  if(-not $acl.AreAccessRulesProtected){throw 'Runtime env file has inherited access; refusing to use it.'}
}
function New-PrivateEmptyFile([string]$Path) {
  $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  $stream.Dispose()
  try {
    $acl=Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true,$false)
    $who=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($who,'FullControl','Allow'))
    Set-Acl -LiteralPath $Path -AclObject $acl
    Assert-PrivateFile $Path
  } catch { Remove-Item -LiteralPath $Path -ErrorAction SilentlyContinue; throw }
}
function Get-WebPassword([string]$Path) {
  Assert-PrivateFile $Path
  $lines=@([IO.File]::ReadAllLines($Path) | Where-Object {$_ -cmatch '^DATABASE_URL='})
  if($lines.Count -ne 1){throw 'Existing runtime env must contain exactly one DATABASE_URL; file was not modified.'}
  try {$uri=[Uri]($lines[0].Substring('DATABASE_URL='.Length))} catch {throw 'Existing runtime DATABASE_URL is invalid.'}
  $parts=$uri.UserInfo.Split(':',2)
  if($uri.Scheme -cne 'postgresql' -or $uri.Host -cne '127.0.0.1' -or $uri.Port -ne $connection.Port -or [Uri]::UnescapeDataString($uri.AbsolutePath) -cne ('/'+$connection.Database) -or $uri.Query -cne '?schema=public' -or $parts.Count -ne 2 -or [Uri]::UnescapeDataString($parts[0]) -cne 'cnc_web_app') { throw 'Existing runtime env does not match the approved local target; file was not modified.' }
  $value=[Uri]::UnescapeDataString($parts[1])
  if(-not $value -or $value -cnotmatch '^[a-f0-9]{64}$'){throw 'Existing runtime secret format is unsupported; file was not modified.'}
  return $value
}
function Get-ScramVerifier([string]$Password) {
  $salt=[Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
  $salted=[Security.Cryptography.Rfc2898DeriveBytes]::Pbkdf2($Password,$salt,4096,[Security.Cryptography.HashAlgorithmName]::SHA256,32)
  $client=[Security.Cryptography.HMACSHA256]::HashData($salted,[Text.Encoding]::UTF8.GetBytes('Client Key'))
  $stored=[Security.Cryptography.SHA256]::HashData($client)
  $server=[Security.Cryptography.HMACSHA256]::HashData($salted,[Text.Encoding]::UTF8.GetBytes('Server Key'))
  return ('SCRAM-SHA-256$4096:{0}${1}:{2}' -f [Convert]::ToBase64String($salt),[Convert]::ToBase64String($stored),[Convert]::ToBase64String($server))
}

$newEnv=$false
$changedHba=$false
$roleCreated=$false
$roleAttempted=$false
$hbaBefore=$null
$hbaPath=$null
try {
  $identity=(Invoke-Admin @'
SELECT json_build_object('path',current_setting('data_directory'),'hba',current_setting('hba_file'),'host',host(inet_server_addr()),'port',inet_server_port(),'listen',current_setting('listen_addresses'),'owner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='CNC-_Inspection-_Trend_Dashboard'),'marker',(SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='CNC-_Inspection-_Trend_Dashboard'),'role_exists',EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app'),'role_marker',(SELECT shobj_description(oid,'pg_authid') FROM pg_roles WHERE rolname='cnc_web_app'),'admin_super',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),'hba_errors',(SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL));
'@) | ConvertFrom-Json
  $hbaPath=Join-Path $connection.DataDirectory 'pg_hba.conf'
  if([IO.Path]::GetFullPath($identity.path) -cne [IO.Path]::GetFullPath($connection.DataDirectory) -or [IO.Path]::GetFullPath($identity.hba) -cne [IO.Path]::GetFullPath($hbaPath) -or $identity.host -cne '127.0.0.1' -or $identity.port -ne $connection.Port -or $identity.listen -cne '127.0.0.1' -or $identity.owner -cne 'cnc_mock_setup' -or $identity.marker -cne 'cnc-dashboard:mock:v1' -or -not $identity.admin_super -or $identity.hba_errors -ne 0){throw 'Unsafe project/mock server, HBA, owner or provisioner identity.'}
  $schema=(Invoke-Admin "SELECT json_build_object('tables',(SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'),'fks',(SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f'),'center',(SELECT count(*) FROM pg_attribute WHERE attrelid='public.report_1562'::regclass AND attnum>0 AND NOT attisdropped),'arm',(SELECT count(*) FROM pg_attribute WHERE attrelid='public.report_1597'::regclass AND attnum>0 AND NOT attisdropped));" $connection.Database) | ConvertFrom-Json
  if($schema.tables -ne 8 -or $schema.fks -ne 6 -or $schema.center -ne 78 -or $schema.arm -ne 161){throw 'Project schema baseline is not verified; no role changes made.'}
  if($identity.role_exists -and $identity.role_marker -cne 'cnc-dashboard:web-runtime:v1'){throw 'An existing role with this name is not owned by this bootstrap; refusing to change it.'}
  if($identity.role_exists -and -not (Test-Path -LiteralPath $envFile)){throw 'Existing runtime role has no local env file; refusing to rotate its password.'}
  if(Test-Path -LiteralPath $envFile){$script:webPassword=Get-WebPassword $envFile}
  else {
    New-PrivateEmptyFile $envFile
    $newEnv=$true
    $script:webPassword=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $url='postgresql://cnc_web_app:{0}@127.0.0.1:{1}/{2}?schema=public' -f $script:webPassword,$connection.Port,[Uri]::EscapeDataString($connection.Database)
    [IO.File]::WriteAllText($envFile,"DATABASE_URL=$url`n",[Text.UTF8Encoding]::new($false))
  }
  $hbaBefore=[IO.File]::ReadAllText($hbaPath)
  $prefix=@'
# BEGIN CNC-WEB-APP local-only SCRAM v1
host "CNC-_Inspection-_Trend_Dashboard" cnc_web_app 127.0.0.1/32 scram-sha-256
local all cnc_web_app reject
host all cnc_web_app 0.0.0.0/0 reject
host all cnc_web_app ::/0 reject
# END CNC-WEB-APP local-only SCRAM v1
'@ + "`n"
  $webRuleIndex=$hbaBefore.IndexOf($prefix,[StringComparison]::Ordinal)
  if($webRuleIndex -ge 0){
    # Earlier rules must be narrowly scoped to separate QA roles, never to the web role or PUBLIC.
    $leading=$hbaBefore.Substring(0,$webRuleIndex)
    foreach($line in ($leading -split '\r?\n')){
      $entry=$line.Trim()
      if($entry -and -not $entry.StartsWith('#') -and $entry -cnotmatch '^(host|local)\s+\S+\s+cnc_qa_web_[0-9]{14}\s+') {throw 'Earlier HBA rules may affect web login; refusing to proceed.'}
    }
  } else {
    if($hbaBefore -match '(?m)^\s*[^#\r\n]*\bcnc_web_app\b'){throw 'Existing web role HBA rules need review; refusing to overwrite.'}
    if([IO.File]::ReadAllText($hbaPath) -cne $hbaBefore){throw 'HBA changed concurrently; refusing to overwrite.'}
    [IO.File]::WriteAllText($hbaPath,$prefix+$hbaBefore,[Text.UTF8Encoding]::new($false))
    $changedHba=$true
    if((Invoke-Admin 'SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL;') -ne '0'){throw 'Updated HBA did not parse.'}
    if((Invoke-Admin 'SELECT pg_reload_conf();') -cne 't'){throw 'PostgreSQL config reload failed.'}
  }
  if(-not $identity.role_exists){
    $verifier=Get-ScramVerifier $script:webPassword
    $sql=@"
BEGIN;
SET LOCAL log_statement='none';
SET LOCAL log_min_duration_statement=-1;
SET LOCAL log_min_error_statement='panic';
SET LOCAL log_parameter_max_length=0;
SET LOCAL log_parameter_max_length_on_error=0;
CREATE ROLE cnc_web_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$verifier';
COMMENT ON ROLE cnc_web_app IS 'cnc-dashboard:web-runtime:v1';
GRANT CONNECT ON DATABASE "CNC-_Inspection-_Trend_Dashboard" TO cnc_web_app;
GRANT USAGE ON SCHEMA public TO cnc_web_app;
GRANT SELECT ON public.report_1562,public.report_1597 TO cnc_web_app;
GRANT SELECT,INSERT,UPDATE ON public.users,public.user_sessions TO cnc_web_app;
GRANT SELECT,INSERT ON public.activity_logs TO cnc_web_app;
GRANT USAGE ON SEQUENCE public.users_user_id_seq,public.activity_logs_activity_id_seq TO cnc_web_app;
COMMIT;
"@
    $roleAttempted=$true
    $null=Invoke-Admin $sql $connection.Database
    $roleCreated=$true
  }
  $roleCheck=Invoke-Admin @'
DO $guard$
DECLARE r record; privilege text; should_have boolean; seq record; phase05_enabled boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit) THEN RAISE EXCEPTION 'unsafe role attributes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_authid WHERE rolname='cnc_web_app' AND rolpassword LIKE 'SCRAM-SHA-256$%') THEN RAISE EXCEPTION 'runtime password is not SCRAM'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles member_role ON member_role.oid=m.member WHERE member_role.rolname='cnc_web_app') THEN RAISE EXCEPTION 'runtime membership forbidden'; END IF;
 IF NOT has_database_privilege('cnc_web_app',current_database(),'CONNECT') OR has_database_privilege('cnc_web_app',current_database(),'CREATE') OR has_database_privilege('cnc_web_app',current_database(),'TEMP') OR NOT has_schema_privilege('cnc_web_app','public','USAGE') OR has_schema_privilege('cnc_web_app','public','CREATE') THEN RAISE EXCEPTION 'database/schema ACL mismatch'; END IF;
 phase05_enabled=(SELECT bool_and(has_table_privilege('cnc_web_app',t,p)) FROM (VALUES ('public.user_import_batches','SELECT'),('public.user_import_batches','INSERT'),('public.user_import_batches','UPDATE'),('public.user_import_errors','SELECT'),('public.user_import_errors','INSERT'),('public.user_import_errors','DELETE'),('public.system_error_logs','INSERT')) AS needed(t,p)) AND (SELECT bool_and(has_sequence_privilege('cnc_web_app',s,'USAGE')) FROM unnest(ARRAY['public.user_import_batches_user_import_batch_id_seq','public.user_import_errors_user_import_error_id_seq','public.system_error_logs_error_log_id_seq']) s);
 FOR r IN SELECT c.oid,c.relname FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') LOOP
  FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
   should_have=(privilege='SELECT' AND r.relname IN ('report_1562','report_1597','users','user_sessions','activity_logs')) OR (privilege IN ('INSERT','UPDATE') AND r.relname IN ('users','user_sessions')) OR (privilege='INSERT' AND r.relname='activity_logs') OR (phase05_enabled AND ((r.relname='user_import_batches' AND privilege IN ('SELECT','INSERT','UPDATE')) OR (r.relname='user_import_errors' AND privilege IN ('SELECT','INSERT','DELETE')) OR (r.relname='system_error_logs' AND privilege='INSERT')));
   IF has_table_privilege('cnc_web_app',r.oid,privilege) IS DISTINCT FROM should_have THEN RAISE EXCEPTION 'table ACL mismatch % %',r.relname,privilege; END IF;
   IF NOT should_have AND privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('cnc_web_app',r.oid,a.attnum,privilege)) THEN RAISE EXCEPTION 'column ACL mismatch % %',r.relname,privilege; END IF;
  END LOOP;
 END LOOP;
 FOR seq IN SELECT oid,relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S' LOOP
  IF has_sequence_privilege('cnc_web_app',seq.oid,'USAGE') IS DISTINCT FROM (seq.relname IN ('users_user_id_seq','activity_logs_activity_id_seq') OR (phase05_enabled AND seq.relname IN ('user_import_batches_user_import_batch_id_seq','user_import_errors_user_import_error_id_seq','system_error_logs_error_log_id_seq'))) OR has_sequence_privilege('cnc_web_app',seq.oid,'SELECT') OR has_sequence_privilege('cnc_web_app',seq.oid,'UPDATE') THEN RAISE EXCEPTION 'sequence ACL mismatch %',seq.relname; END IF;
 END LOOP;
END $guard$;
SELECT 'ok';
'@ $connection.Database
  if($roleCheck -cne 'ok'){throw 'Role permissions could not be validated.'}
  $hbaCheck=Invoke-Admin @'
SELECT count(*)=4 AND bool_and(error IS NULL) FROM pg_hba_file_rules WHERE 'cnc_web_app'=ANY(user_name);
'@
  if($hbaCheck -cne 't'){throw 'Runtime HBA rules are not exact.'}
  $webSmoke=Invoke-Web 'SELECT current_user; SELECT count(*) FROM public.report_1562; SELECT count(*) FROM public.report_1597;'
  if($webSmoke -cne "cnc_web_app`n150`n150"){throw 'Runtime login or source reads failed.'}
  $denied=Invoke-Web 'SELECT 1;' 'postgres' $false
  if($denied -notmatch 'pg_hba.conf rejects connection'){throw 'Non-project database did not receive the expected HBA rejection.'}
  $correctPassword=$script:webPassword
  $script:webPassword='invalid-password-for-negative-test'
  $deniedPassword=Invoke-Web 'SELECT 1;' $connection.Database $false
  $script:webPassword=$correctPassword
  if($deniedPassword -notmatch 'password authentication failed'){throw 'Incorrect password did not receive the expected SCRAM rejection.'}
  $fixture=@'
BEGIN;
INSERT INTO users(user_id,username,password_hash,role,display_name) VALUES (-987654321,'98765432101234567890','synthetic-hash','viewer','Synthetic test');
UPDATE users SET display_name='Synthetic revised' WHERE user_id=-987654321;
INSERT INTO user_sessions(session_id,user_id,refresh_token_hash,expires_at) VALUES ('00000000-0000-4000-8000-000000000789',-987654321,'synthetic-token-hash',now());
UPDATE user_sessions SET revoked_at=now() WHERE session_id='00000000-0000-4000-8000-000000000789';
INSERT INTO activity_logs(activity_id,user_id,action) VALUES (-987654321,-987654321,'SYNTHETIC');
ROLLBACK;
SELECT 'ok';
'@
  if((Invoke-Web $fixture) -cne 'ok'){throw 'Website table smoke test failed.'}
  foreach($statement in @('INSERT INTO public.report_1562(rep_top_id) VALUES (-987654321);','UPDATE public.report_1562 SET rep_top_id=rep_top_id WHERE false;','DELETE FROM public.report_1597 WHERE false;','TRUNCATE public.report_1597;','ALTER TABLE public.report_1562 ADD COLUMN forbidden_test integer;','SELECT * FROM public.system_error_logs LIMIT 0;','DELETE FROM public.users WHERE false;')){
    $denial=Invoke-Web ("BEGIN; $statement ROLLBACK;") $connection.Database $false
    if($denial -notmatch 'permission denied|must be owner'){throw 'Runtime SQL denial did not match the expected privilege error.'}
  }
  if(-not [IO.File]::ReadAllText($hbaPath).EndsWith($hbaBefore,[StringComparison]::Ordinal) -and $changedHba){throw 'Existing HBA content changed unexpectedly.'}
  Write-Output "PASS runtime login: cnc_web_app, localhost:$($connection.Port), database=$($connection.Database), SCRAM; env=$envRelative key=DATABASE_URL; existing=$($identity.role_exists)"
  Write-Output 'PASS no role membership/elevated privileges; source SELECT-only; website ACL, negative login/other DB/DDL/DML and rollback fixture checks'
} catch {
  $safeToRollback=-not $roleAttempted
  if($roleAttempted -and -not $roleCreated){
    try {$safeToRollback=(Invoke-Admin "SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app');") -ceq 't'} catch {$safeToRollback=$false}
  }
  if($changedHba -and -not $roleCreated -and $safeToRollback){[IO.File]::WriteAllText($hbaPath,$hbaBefore,[Text.UTF8Encoding]::new($false));$null=Invoke-Admin 'SELECT pg_reload_conf();'}
  if($newEnv -and -not $roleCreated -and $safeToRollback -and (Test-Path -LiteralPath $envFile)){Remove-Item -LiteralPath $envFile}
  throw
} finally {
  $env:PGPASSFILE=$previousPassFile;$env:PGPASSWORD=$previousPassword;$env:PGSERVICE=$previousService;$env:PGSERVICEFILE=$previousServiceFile
  $script:webPassword=$null;$correctPassword=$null;$verifier=$null;$sql=$null;$url=$null
}
exit 0
