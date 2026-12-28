# Generates crisp high-DPI installer bitmaps for the NSIS wizard.
# NSIS Modern UI only accepts 24-bit BMP images, so vector-style shapes and text are
# rendered with GDI+ at 4x resolution (600x228 header, 656x1256 sidebar); MUI scales
# them down to the logical 150x57 / 164x314 areas, keeping text sharp on 100%-300% DPI.
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$scale = 4

$configPath = Join-Path $dir '..\tauri.conf.json'
$version = '0.0.0'
if (Test-Path -LiteralPath $configPath) {
  try {
    $conf = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($conf.version) { $version = [string]$conf.version }
  } catch { }
}

function New-BrandBitmap([int]$logicalW, [int]$logicalH, [string]$target) {
  $S = $scale
  $w = $logicalW * $S
  $h = $logicalH * $S
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(8, 15, 30),
    [System.Drawing.Color]::FromArgb(24, 46, 82),
    [System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
  $g.FillRectangle($bg, $rect)
  $bg.Dispose()

  $accentColor = [System.Drawing.Color]::FromArgb(79, 140, 255)
  $accent = New-Object System.Drawing.SolidBrush($accentColor)
  $soft = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(64, 79, 140, 255))
  $softer = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(32, 126, 170, 255))
  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(246, 250, 255))
  $muted = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(164, 184, 214))
  $dim = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(124, 148, 186))

  if ($logicalW -gt $logicalH) {
    # Header image for wizard pages: logical 150 x 57
    $g.FillRectangle($accent, 0, 0, 3 * $S, $h)
    $g.FillEllipse($soft, ($w - 78 * $S), (-34 * $S), (96 * $S), (96 * $S))
    $g.FillEllipse($softer, ($w - 46 * $S), (8 * $S), (52 * $S), (52 * $S))
    $titleFont = New-Object System.Drawing.Font('Segoe UI', (16.5 * $S), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $subFont = New-Object System.Drawing.Font('Segoe UI', (7.8 * $S), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $g.DrawString('Code Judge', $titleFont, $white, (14 * $S), (7.5 * $S))
    $g.DrawString('DESKTOP CLIENT  /  SETUP', $subFont, $muted, (14.5 * $S), (34 * $S))
    $g.FillRectangle($accent, (14 * $S), (47 * $S), (36 * $S), (2 * $S))
    $titleFont.Dispose(); $subFont.Dispose()
  } else {
    # Sidebar image for welcome / finish pages: logical 164 x 314
    $g.FillRectangle($accent, 0, 0, $w, (3 * $S))
    $g.FillEllipse($soft, (($logicalW - 94) * $S), (-56 * $S), (168 * $S), (168 * $S))
    $g.FillEllipse($softer, (-50 * $S), (($logicalH - 112) * $S), (124 * $S), (124 * $S))
    $titleFont = New-Object System.Drawing.Font('Segoe UI', (28 * $S), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $labelFont = New-Object System.Drawing.Font('Segoe UI', (8.6 * $S), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $subFont = New-Object System.Drawing.Font('Segoe UI', (8.2 * $S), [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
    $smallFont = New-Object System.Drawing.Font('Segoe UI', (7.6 * $S), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)

    $g.DrawString('Code', $titleFont, $white, (17 * $S), (32 * $S))
    $g.DrawString('Judge', $titleFont, $white, (17 * $S), (64 * $S))
    $g.FillRectangle($accent, (18 * $S), (107 * $S), (46 * $S), (3 * $S))
    $g.DrawString('DESKTOP CLIENT', $labelFont, $accent, (18 * $S), (118 * $S))
    $g.DrawString('SETUP & PAIRING', $subFont, $muted, (18 * $S), (136 * $S))

    $linePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(48, 140, 176, 232), (1 * $S))
    $g.DrawLine($linePen, (18 * $S), (160 * $S), (($logicalW - 18) * $S), (160 * $S))
    $linePen.Dispose()

    $g.DrawString('LOCAL-FIRST  /  OFFLINE READY', $subFont, $dim, (18 * $S), (170 * $S))
    $g.DrawString('ZIRCON81', $smallFont, $muted, (18 * $S), (($logicalH - 28) * $S))
    $far = New-Object System.Drawing.StringFormat
    $far.Alignment = [System.Drawing.StringAlignment]::Far
    $footerRect = New-Object System.Drawing.RectangleF((14 * $S), (($logicalH - 28) * $S), (($logicalW - 32) * $S), (14 * $S))
    $g.DrawString(('v' + $version), $smallFont, $accent, $footerRect, $far)
    $far.Dispose()
    $titleFont.Dispose(); $labelFont.Dispose(); $subFont.Dispose(); $smallFont.Dispose()
  }

  $g.Dispose()
  $accent.Dispose(); $soft.Dispose(); $softer.Dispose(); $white.Dispose(); $muted.Dispose(); $dim.Dispose()
  $out = Join-Path $dir $target
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $bmp.Dispose()
  Write-Output "generated $out ($w x $h, 4x high-DPI for logical $logicalW x $logicalH)"
}

New-BrandBitmap 150 57 'header.bmp'
New-BrandBitmap 164 314 'sidebar.bmp'
