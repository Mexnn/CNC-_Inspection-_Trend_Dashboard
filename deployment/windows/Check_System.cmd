@echo off
call "%~dp0service-dispatch.cmd" -Action Check %*
exit /b %errorlevel%
