@echo off
setlocal
cd /d "%~dp0"

echo [1/3] Preparing Python virtual environment...
if exist "backend\.venv\Scripts\python.exe" goto install_py
where py >nul 2>&1
if errorlevel 1 (
  python -m venv backend\.venv
) else (
  py -3 -m venv backend\.venv
)
if errorlevel 1 goto failed_py

:install_py
echo [2/3] Installing backend Python dependencies...
"backend\.venv\Scripts\python.exe" -m pip install -r backend\requirements.txt
if errorlevel 1 goto failed_py

echo [3/3] Building frontend production bundle...
where npm >nul 2>&1
if errorlevel 1 goto failed_node
pushd frontend
call npm ci --no-audit --no-fund
if errorlevel 1 (
  popd
  goto failed_node
)
call npm run build
if errorlevel 1 (
  popd
  goto failed_node
)
popd

echo.
echo Setup complete! Run Start-CodeCrew.cmd to launch CodeCrew.
pause
exit /b 0

:failed_py
echo.
echo Backend setup failed. Please install Python 3.11+ and check network access.
pause
exit /b 1

:failed_node
echo.
echo Frontend build failed. Please install Node.js 18+ (npm) and check network access.
pause
exit /b 1
