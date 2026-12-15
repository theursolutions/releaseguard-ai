@echo off
rem QA Crew setup for Windows. Double-click this file. It installs QA Crew for you only (no admin rights) and
rem adds a "QA Crew" icon to the desktop and the Start menu. Run it again any time to update QA Crew.
title QA Crew setup
echo.
echo   Setting up QA Crew. The first time takes about 5 to 10 minutes.
echo   Keep this window open until it says Done.
echo.
if exist "%~dp0setup.ps1" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
) else (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072; iex ((New-Object Net.WebClient).DownloadString('https://raw.githubusercontent.com/theursolutions/releaseguard-ai/main/toolkit/qa-crew-setup/setup.ps1'))"
)
echo.
if errorlevel 1 (
  echo   Setup did not finish. Read the message above, then run this file again.
) else (
  echo   Done. Open QA Crew from the icon on your desktop.
)
echo.
pause
