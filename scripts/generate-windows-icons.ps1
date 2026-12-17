# Generates Windows .ico and Microsoft Store MSIX/AppX PNG tile assets
# from the custom CorePulse app icon using built-in Windows .NET System.Drawing.

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$sourcePath = Join-Path $PSScriptRoot "..\src\assets\images\corepulse_app_icon_1797490224351.jpg"
if (-not (Test-Path $sourcePath)) {
  throw "App icon source image not found at: $sourcePath"
}

$buildDir = Join-Path $PSScriptRoot "..\build"
$appxDir = Join-Path $buildDir "appx"
New-Item -ItemType Directory -Path $appxDir -Force | Out-Null

$srcImg = [System.Drawing.Image]::FromFile((Resolve-Path $sourcePath))

function Save-ResizedPng {
  param(
    [System.Drawing.Image]$Image,
    [int]$Width,
    [int]$Height,
    [string]$OutPath,
    [bool]$CenterOnDarkCanvas = $false
  )

  $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $gfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $gfx.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $gfx.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  if ($CenterOnDarkCanvas) {
    $bgColor = [System.Drawing.Color]::FromArgb(255, 20, 20, 22)
    $gfx.Clear($bgColor)
    $iconSize = [int]([Math]::Min($Width, $Height) * 0.84)
    $x = [int](($Width - $iconSize) / 2)
    $y = [int](($Height - $iconSize) / 2)
    $gfx.DrawImage($Image, $x, $y, $iconSize, $iconSize)
  } else {
    $gfx.DrawImage($Image, 0, 0, $Width, $Height)
  }

  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $gfx.Dispose()
  $bmp.Dispose()
}

# 1. Generate Microsoft Store MSIX required PNG tiles
Save-ResizedPng -Image $srcImg -Width 50  -Height 50  -OutPath (Join-Path $appxDir "StoreLogo.png")
Save-ResizedPng -Image $srcImg -Width 44  -Height 44  -OutPath (Join-Path $appxDir "Square44x44Logo.png")
Save-ResizedPng -Image $srcImg -Width 150 -Height 150 -OutPath (Join-Path $appxDir "Square150x150Logo.png")
Save-ResizedPng -Image $srcImg -Width 310 -Height 150 -OutPath (Join-Path $appxDir "Wide310x150Logo.png") -CenterOnDarkCanvas $true

# 2. Generate 256x256 PNG-in-ICO file (standard Windows Vista/10/11 high-DPI .ico format)
$png256Path = Join-Path $buildDir "icon-256.png"
Save-ResizedPng -Image $srcImg -Width 256 -Height 256 -OutPath $png256Path
$pngBytes = [System.IO.File]::ReadAllBytes($png256Path)

$icoPath = Join-Path $buildDir "icon.ico"
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
# ICONDIR header (6 bytes)
$bw.Write([UInt16]0)        # Reserved
$bw.Write([UInt16]1)        # Type: 1 = ICO
$bw.Write([UInt16]1)        # Count: 1 image
# ICONDIRENTRY (16 bytes)
$bw.Write([Byte]0)          # Width: 0 means 256px
$bw.Write([Byte]0)          # Height: 0 means 256px
$bw.Write([Byte]0)          # Color palette
$bw.Write([Byte]0)          # Reserved
$bw.Write([UInt16]1)        # Color planes
$bw.Write([UInt16]32)       # Bits per pixel
$bw.Write([UInt32]$pngBytes.Length) # Image data size
$bw.Write([UInt32]22)       # Offset (6 + 16)
$bw.Write($pngBytes)
$bw.Close()
$fs.Close()
Remove-Item $png256Path -Force -ErrorAction SilentlyContinue

$srcImg.Dispose()
Write-Host "Generated build\icon.ico and Microsoft Store MSIX assets in build\appx\" -ForegroundColor Green
