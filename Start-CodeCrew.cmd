@echo off
setlocal
cd /d "%~dp0"
set "ACH_DATA_DIR=%CD%\data"
set "ACH_DB_PATH=%ACH_DATA_DIR%\company.db"
set "ACH_PROJECTS_ROOT=%CD%\workspaces"
set "ACH_DRIVE_ROOT=%CD%\drive-sync"
set "PY=%CD%\backend\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=%CD%\..\ai-company-hub\backend\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=D:\agy-projects\ai-company-hub\backend\.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo No Python environment found. Run Setup-CodeCrew.cmd first.
  pause
  exit /b 1
)
where git >nul 2>&1
if errorlevel 1 (
  echo Install Git for Windows and reopen this launcher.
  pause
  exit /b 1
)
set "PYTHONPATH="
"%PY%" -c "import webview,fastapi,uvicorn,httpx,yaml"
if errorlevel 1 (
  echo Missing dependencies. Run Setup-CodeCrew.cmd first.
  pause
  exit /b 1
)
"%PY%" "%CD%\backend\desktop_app.py"
if errorlevel 1 pause
