# CorePulse Smart Performance — Microsoft Store MSIX/AppX Package Builder
# Before running for Store upload, update appx.identityName, appx.publisher,
# and appx.publisherDisplayName in electron-builder.yml with your Partner Center values.
# Run in PowerShell on Windows from the CorePulse directory:
#   npm run build:msix

$ErrorActionPreference = "Stop"

Write-Host "1/4 Generating Windows .ico and Microsoft Store tile PNGs..." -ForegroundColor Cyan
powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "generate-windows-icons.ps1")
if ($LASTEXITCODE -ne 0) { throw "Icon generation failed." }

Write-Host "2/4 Installing project and Electron packaging dependencies..." -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
npm install --no-save electron electron-builder
if ($LASTEXITCODE -ne 0) { throw "Packaging dependency install failed." }

Write-Host "3/4 Building production React bundle for Microsoft Store..." -ForegroundColor Cyan
$env:ELECTRON_BUILD = "true"
npx vite build
if ($LASTEXITCODE -ne 0) { throw "Vite build failed." }

Write-Host "4/4 Building Microsoft Store AppX/MSIX package (asInvoker for Store compliance)..." -ForegroundColor Cyan
npx electron-builder --win appx --config electron-builder.yml -c.win.requestedExecutionLevel=asInvoker
if ($LASTEXITCODE -ne 0) { throw "electron-builder MSIX packaging failed." }

Write-Host ""
Write-Host "Done! Your Microsoft Store package is ready in .\release:" -ForegroundColor Green
Get-ChildItem -Path ".\release" -Include "*.appx","*.msix" -Recurse | ForEach-Object {
  Write-Host "  - $($_.FullName)" -ForegroundColor White
}
