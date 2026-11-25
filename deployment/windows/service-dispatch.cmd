@echo off
setlocal
set "pwshPath="
if defined CNC_POWERSHELL7_EXE (
  for %%P in ("%CNC_POWERSHELL7_EXE%") do if /I "%%~nxP"=="pwsh.exe" set "pwshPath=%%~fP"
  if not defined pwshPath exit /b 2
) else (
  if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "pwshPath=%ProgramFiles%\PowerShell\7\pwsh.exe"
  if not defined pwshPath (
    for %%P in (pwsh.exe) do set "pwshPath=%%~$PATH:P"
  )
)
if not defined pwshPath (
  echo PowerShell 7 was not found. Set CNC_POWERSHELL7_EXE to the reviewed pwsh.exe path. 1>&2
  exit /b 2
)
if not exist "%pwshPath%" exit /b 2
"%pwshPath%" -NoProfile -NonInteractive -File "%~dp0service-manager.ps1" %*
exit /b %errorlevel%
