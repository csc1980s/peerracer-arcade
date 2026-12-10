@echo off
chcp 65001 >nul
title PeerRacer Arcade - Solitaire Sovereign
setlocal enabledelayedexpansion

echo ================================================
echo  PeerRacer Arcade - Solitaire Sovereign
echo ================================================
echo.

:: Check for Node.js
where node >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js is not installed or not on your PATH.
    echo Please install Node.js from https://nodejs.org/ and try again.
    echo.
    pause
    exit /b 1
)

:: Set working directory to this script's location
cd /d "%~dp0"

:: Install dependencies if node_modules is missing
if not exist "node_modules\package.json" (
    echo [1/3] Installing dependencies (npm install)...
    npm install
    if errorlevel 1 (
        echo ERROR: npm install failed.
        pause
        exit /b 1
    )
    echo.
)

:: Start the local server
echo [2/3] Starting local server at http://localhost:3000 ...
start "" "http://localhost:3000"
node server.js

echo.
echo Server stopped.
pause
