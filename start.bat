@echo off
setlocal
title RHODES ISLAND // PRTS
cd /d "%~dp0"

bun run scripts/dev.ts
if errorlevel 1 pause

endlocal
