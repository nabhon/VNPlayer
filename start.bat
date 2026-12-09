@echo off
setlocal
cd /d "%~dp0"

echo Starting VNPlayer Server (http://localhost:3001)...
start "VNPlayer Server" cmd /k "cd /d "%~dp0" && bun run dev:server"

echo Starting VNPlayer Client (http://localhost:5173)...
start "VNPlayer Client" cmd /k "cd /d "%~dp0" && bun run dev:client"

echo.
echo Both processes launched! Open http://localhost:5173 in your browser.
endlocal
