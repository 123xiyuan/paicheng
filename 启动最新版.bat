@echo off
rem Launch the latest source code directly (no packaging / installer needed).
rem Data directory is shared with the installed app (%APPDATA%\float-scheduler).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js first.
  pause
  exit /b 1
)
node "%~dp0scripts\launch-latest.cjs" %*
if errorlevel 1 pause
exit /b 0
