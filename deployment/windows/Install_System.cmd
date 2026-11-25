@echo off
call "%~dp0service-dispatch.cmd" -Action Install %*
exit /b %errorlevel%
