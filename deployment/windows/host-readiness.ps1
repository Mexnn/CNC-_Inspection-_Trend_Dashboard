[CmdletBinding()]
param(
  [ValidateRange(1,65535)][int[]]$Ports = @(3000,55438),
  [string]$Wrapper,
  [string]$ExpectedWrapperSha256,
  [string[]]$PrivateFiles = @()
)
$ErrorActionPreference = 'Stop'
$os = Get-CimInstance Win32_OperatingSystem
$volume = Get-PSDrive -Name (Get-Item -LiteralPath $PSScriptRoot).PSDrive.Name
$services = foreach ($id in @('postgresql-x64-18','IReporterWeb','IReporterFactorySync')) {
  $service = Get-CimInstance Win32_Service -Filter "Name='$id'"
  [ordered]@{name=$id;state=if($service){$service.State}else{'Absent'};
    start=if($service){$service.StartMode}else{$null};
    account=if($service.StartName -match '^(LocalSystem|NT AUTHORITY\\(?:LocalService|NetworkService))$'){$service.StartName}
      elseif($service){'custom'}else{$null}}
}
$shell = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$wrapperReceipt = if($Wrapper){
  if(-not [IO.Path]::IsPathFullyQualified($Wrapper)){throw 'WRAPPER_ABSOLUTE_PATH_REQUIRED'}
  $file = Get-Item -LiteralPath $Wrapper
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'WRAPPER_REGULAR_FILE_REQUIRED'}
  $sha = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
  [ordered]@{present=$true;sha256=$sha;matchesReviewedHash=($ExpectedWrapperSha256 -match '^[a-fA-F0-9]{64}$' -and $sha -ieq $ExpectedWrapperSha256);
    fileVersion=$file.VersionInfo.FileVersion; product=$file.VersionInfo.ProductName}
}else{[ordered]@{present=$null;matchesReviewedHash=$false}}
$private = foreach($path in $PrivateFiles){
  if(-not [IO.Path]::IsPathFullyQualified($path)){throw 'PRIVATE_ABSOLUTE_PATH_REQUIRED'}
  $file=Get-Item -LiteralPath $path
  $acl=Get-Acl -LiteralPath $path
  [ordered]@{aclInheritanceProtected=$acl.AreAccessRulesProtected;isDirectory=$file.PSIsContainer;
    broadAllow=@($acl.Access | Where-Object {
      $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -in
        @('S-1-1-0','S-1-5-11','S-1-5-32-545')
    }).Count -gt 0}
}
$listeners = foreach($port in $Ports | Sort-Object -Unique){
  $matches=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  [ordered]@{port=$port;listeners=$matches.Count;loopbackOnly=if($matches){-not ($matches.LocalAddress | Where-Object {$_ -notin @('127.0.0.1','::1')})}else{$null}}
}
[ordered]@{windows=$os.Caption;build=$os.BuildNumber;node=if($node){$node.Version.ToString()}else{$null};
  powerShell=[ordered]@{current=$PSVersionTable.PSVersion.ToString();onPath=[bool]$shell;
    standardInstall=Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'PowerShell/7/pwsh.exe')};
  memoryFreeMiB=[math]::Floor($os.FreePhysicalMemory/1024);memoryTotalMiB=[math]::Floor($os.TotalVisibleMemorySize/1024);
  diskFreeGiB=[math]::Floor($volume.Free/1GB); services=@($services); ports=@($listeners); winSw=$wrapperReceipt;
  privateAclChecks=@($private)}|ConvertTo-Json -Depth 7
