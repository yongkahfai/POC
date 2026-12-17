# CorePulse Smart Performance — One-Click Windows .exe Builder
# Run in PowerShell on Windows from the CorePulse directory:
#   npm run build:exe

$ErrorActionPreference = "Stop"

Write-Host "1/4 Generating custom Windows icon assets..." -ForegroundColor Cyan
powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "generate-windows-icons.ps1")

Write-Host "2/4 Installing project and Windows desktop packaging dependencies..." -ForegroundColor Cyan
npm install
npm install --no-save electron electron-builder

Write-Host "3/4 Building production React bundle for Windows desktop..." -ForegroundColor Cyan
$env:ELECTRON_BUILD = "true"
npx vite build

Write-Host "4/4 Packaging Windows installer and portable .exe..." -ForegroundColor Cyan
npx electron-builder --win nsis portable --config electron-builder.yml

Write-Host ""
Write-Host "Done! Your Windows .exe files are ready in .\release:" -ForegroundColor Green
Get-ChildItem -Path ".\release" -Filter "*.exe" | ForEach-Object {
  Write-Host "  - $($_.FullName)" -ForegroundColor White
}
