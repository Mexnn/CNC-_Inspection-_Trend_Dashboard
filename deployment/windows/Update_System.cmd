@echo off
call "%~dp0service-dispatch.cmd" -Action Update %*
exit /b %errorlevel%
