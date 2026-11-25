@echo off
call "%~dp0service-dispatch.cmd" -Action Uninstall %*
exit /b %errorlevel%
