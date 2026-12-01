@echo off
cd /d "%~dp0"
set /p LINK=Link zum Spielbericht einfuegen und Enter druecken:
node ticker.mjs "%LINK%"
pause
