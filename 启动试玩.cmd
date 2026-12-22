@echo off
setlocal
cd /d "%~dp0"
where.exe node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22+ is required.
  pause
  exit /b 1
)
if not exist "node_modules\ws\index.js" (
  call npm.cmd ci --ignore-scripts --no-fund --no-audit
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node launch.mjs
if errorlevel 1 pause
