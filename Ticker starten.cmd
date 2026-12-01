@echo off
rem Startet den Ticker sichtbar in diesem Fenster. Fenster offen lassen; beenden mit Strg+C.
cd /d "%~dp0"
node ticker.mjs --dauerhaft
pause
