@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\configure-push.ps1"
if errorlevel 1 (
  echo.
  echo Push setup failed. Read the message above and try again.
)
pause
