@echo off
setlocal
where pythonw.exe >nul 2>nul
if %errorlevel%==0 (
  start "" pythonw.exe -B "%~dp0plugins\folio\studio.py"
) else if exist "D:\anaconda3\pythonw.exe" (
  start "" "D:\anaconda3\pythonw.exe" -B "%~dp0plugins\folio\studio.py"
) else (
  echo Pythonw not found. Please install Python 3.
  pause
)
