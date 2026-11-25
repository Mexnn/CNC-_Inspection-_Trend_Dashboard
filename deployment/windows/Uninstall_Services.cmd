@echo off
pwsh.exe -NoProfile -File "%~dp0service-manager.ps1" -Action Uninstall %*
exit /b %errorlevel%
