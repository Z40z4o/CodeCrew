param([ValidateSet('OneFile','OneDir')][string]$Mode = 'OneFile')
$BundleFlag = if ($Mode -eq 'OneFile') { '--onefile' } else { '--onedir' }
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$FrontendDir = Join-Path $Root "frontend"
$FrontendDist = Join-Path $FrontendDir "dist"
$BackendDir = Join-Path $Root "backend"
$VenvPy = Join-Path $BackendDir ".venv\Scripts\python.exe"
if ($env:CODECREW_BUILD_PYTHON) { $VenvPy = $env:CODECREW_BUILD_PYTHON }
$DistExeDir = Join-Path $Root "dist-exe"
$BuildExeDir = Join-Path $Root "build-exe"
$IconFile = Join-Path $Root "assets\app_icon.ico"

Write-Host "[1/2] Building frontend production bundle..."
Push-Location $FrontendDir
try {
    if (Test-Path "./offline-cache/_cacache") {
        npm ci --offline --cache ./offline-cache --no-fund --no-audit
    } elseif (!(Test-Path "./node_modules/.bin/vite.cmd")) {
        npm ci --no-fund --no-audit
    }
    if (!(Test-Path "./node_modules/.bin/vite.cmd")) { throw "Dependency installation failed" }
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "Frontend build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

Write-Host "[2/2] Packaging CodeCrew.exe with PyInstaller..."
$IconArgs = @()
if (Test-Path $IconFile) {
    $IconArgs += @("--icon", $IconFile, "--add-data", "${IconFile};assets")
}
& $VenvPy -m PyInstaller `
    $BundleFlag `
    --windowed `
    --noconfirm `
    --clean `
    --name "CodeCrew" `
    --distpath $DistExeDir `
    --workpath $BuildExeDir `
    --specpath $BuildExeDir `
    --paths $BackendDir `
    --add-data "${FrontendDist};frontend/dist" `
    @IconArgs `
    --collect-all "webview" `
    --collect-all "clr_loader" `
    --collect-all "pythonnet" `
    --hidden-import "uvicorn.logging" `
    --hidden-import "uvicorn.loops.auto" `
    --hidden-import "uvicorn.protocols.http.auto" `
    --hidden-import "uvicorn.protocols.websockets.auto" `
    --hidden-import "uvicorn.lifespan.on" `
    --hidden-import "websockets" `
    (Join-Path $BackendDir "desktop_app.py")

if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller failed with exit code $LASTEXITCODE"
}

$OutputName = if ($Mode -eq "OneFile") { "CodeCrew.exe" } else { "CodeCrew/CodeCrew.exe" }
$OutputFile = Join-Path $DistExeDir $OutputName
if (!(Test-Path $OutputFile)) { throw "Missing output: $OutputFile" }
Get-FileHash $OutputFile -Algorithm SHA256
