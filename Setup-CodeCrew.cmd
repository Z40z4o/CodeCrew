@echo off
setlocal
cd /d "%~dp0"
if exist "backend\.venv\Scripts\python.exe" goto install
where py >nul 2>&1
if errorlevel 1 (
  python -m venv backend\.venv
) else (
  py -3 -m venv backend\.venv
)
if errorlevel 1 goto failed
:install
"backend\.venv\Scripts\python.exe" -m pip install -r backend\requirements.txt
if errorlevel 1 goto failed
echo Setup complete. Run Start-CodeCrew.cmd.
pause
exit /b 0
:failed
echo Setup failed. Check Python 3.11+ and internet access.
pause
exit /b 1
