@echo off
rem Double-clic : menu de toutes tes apps Homey, puis installation sur la Homey.
rem Glisser-deposer un dossier d'app sur ce fichier : installe directement cette app.
chcp 65001 >nul
cd /d "%~dp0"
if "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\installer-homey.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\installer-homey.ps1" -Path "%~1"
)
echo.
pause
