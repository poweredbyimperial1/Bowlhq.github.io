@echo off
setlocal
cd /d "%~dp0"
title ReelCrate - public link

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] Node.js was not found.
  echo     Install Node.js 20 or newer from https://nodejs.org and run share.bat again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\archiver" (
  echo Installing dependencies ^(first run only^)...
  call npm install
  if errorlevel 1 (
    echo.
    echo [!] npm install failed. Check your internet connection and run share.bat again.
    pause
    exit /b 1
  )
)

if not exist "bin\yt-dlp.exe" (
  echo Downloading the yt-dlp engine ^(first run only^)...
  call npm run setup
)

node scripts\share.mjs

echo.
echo Public link closed. Local use is unaffected.
pause
