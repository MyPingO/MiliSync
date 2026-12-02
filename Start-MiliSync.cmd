@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto missing_node
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"
if errorlevel 1 goto missing_node
where cargo >nul 2>nul
if errorlevel 1 goto missing_rust
if not exist node_modules\@tauri-apps\cli\tauri.js (
  call npm ci
  if errorlevel 1 goto failed
)
call npm run desktop
if errorlevel 1 goto failed
exit /b 0

:missing_node
echo Install Node.js 24 or later, then run this file again.
echo https://nodejs.org/en/download
pause
exit /b 1

:missing_rust
echo Install Rust and the Windows C++ Build Tools, then reopen this file.
echo Setup instructions: https://v2.tauri.app/start/prerequisites/
pause
exit /b 1

:failed
echo.
echo MiliSync could not start. Review the error above for details.
echo Windows setup: https://v2.tauri.app/start/prerequisites/
pause
exit /b 1
