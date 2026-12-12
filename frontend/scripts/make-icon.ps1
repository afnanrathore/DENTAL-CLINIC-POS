Add-Type -AssemblyName System.Drawing
$pngPath = Join-Path $PSScriptRoot '..\src\assets\logo.png'
$icoPath = Join-Path $PSScriptRoot '..\build\icon.ico'
$src = [System.Drawing.Image]::FromFile((Resolve-Path $pngPath))
$sizes = 16, 32, 48, 64, 128, 256
$images = @()
foreach ($size in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $graphics = [System.Drawing.Graphics]::FromImage($bmp)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::FromArgb(0, 0, 0, 0))
  $graphics.DrawImage($src, 0, 0, $size, $size)
  $graphics.Dispose()
  $rect = New-Object System.Drawing.Rectangle 0, 0, $size, $size
  $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $stride = [Math]::Abs($data.Stride)
  $bytes = New-Object byte[] ($stride * $size)
  [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
  $bmp.UnlockBits($data)
  $xor = New-Object System.Collections.Generic.List[byte]
  for ($y = $size - 1; $y -ge 0; $y--) {
    $row = $y * $stride
    for ($x = 0; $x -lt $size; $x++) {
      $i = $row + ($x * 4)
      $xor.Add($bytes[$i])
      $xor.Add($bytes[$i + 1])
      $xor.Add($bytes[$i + 2])
      $xor.Add($bytes[$i + 3])
    }
  }
  $maskRow = [int][Math]::Ceiling($size / 32.0) * 4
  $mask = New-Object byte[] ($maskRow * $size)
  $header = New-Object byte[] 40
  [BitConverter]::GetBytes([int]40).CopyTo($header, 0)
  [BitConverter]::GetBytes([int]$size).CopyTo($header, 4)
  [BitConverter]::GetBytes([int]($size * 2)).CopyTo($header, 8)
  [BitConverter]::GetBytes([int16]1).CopyTo($header, 12)
  [BitConverter]::GetBytes([int16]32).CopyTo($header, 14)
  $image = New-Object byte[] ($header.Length + $xor.Count + $mask.Length)
  [Array]::Copy($header, 0, $image, 0, $header.Length)
  [Array]::Copy($xor.ToArray(), 0, $image, $header.Length, $xor.Count)
  $images += ,$image
  $bmp.Dispose()
}
$src.Dispose()
$count = $images.Count
$dir = New-Object System.Collections.Generic.List[byte]
$dir.AddRange([byte[]](0, 0, 1, 0))
$dir.AddRange([BitConverter]::GetBytes([int16]$count))
$offset = 6 + (16 * $count)
foreach ($image in $images) {
  $side = [BitConverter]::ToInt32($image, 4)
  $shown = if ($side -ge 256) { 0 } else { $side }
  $dir.Add([byte]$shown)
  $dir.Add([byte]$shown)
  $dir.Add(0)
  $dir.Add(0)
  $dir.AddRange([BitConverter]::GetBytes([int16]1))
  $dir.AddRange([BitConverter]::GetBytes([int16]32))
  $dir.AddRange([BitConverter]::GetBytes([int]$image.Length))
  $dir.AddRange([BitConverter]::GetBytes([int]$offset))
  $offset += $image.Length
}
$out = New-Object System.Collections.Generic.List[byte]
$out.AddRange($dir)
foreach ($image in $images) { $out.AddRange($image) }
[System.IO.File]::WriteAllBytes((Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\build')) 'icon.ico'), $out.ToArray())
Add-Type -AssemblyName System.Drawing
$check = New-Object System.Drawing.Icon((Resolve-Path $icoPath))
Write-Output "wrote $($check.Width)x$($check.Height) $($out.Count) bytes"
$check.Dispose()
$logo = [System.Drawing.Image]::FromFile((Resolve-Path $pngPath))
$sidebar = New-Object System.Drawing.Bitmap 164, 314, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$draw = [System.Drawing.Graphics]::FromImage($sidebar)
$draw.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$draw.Clear([System.Drawing.Color]::Black)
$draw.DrawImage($logo, 22, 70, 120, 120)
$draw.Dispose()
$sidebarPath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\build')) 'installerSidebar.bmp'
$sidebar.Save($sidebarPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
$sidebar.Dispose()
$header = New-Object System.Drawing.Bitmap 150, 57, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$headerDraw = [System.Drawing.Graphics]::FromImage($header)
$headerDraw.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$headerDraw.Clear([System.Drawing.Color]::White)
$headerDraw.DrawImage($logo, 96, 4, 49, 49)
$headerDraw.Dispose()
$headerPath = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\build')) 'installerHeader.bmp'
$header.Save($headerPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
$header.Dispose()
$logo.Dispose()
Write-Output "sidebar $sidebarPath"
Write-Output "header $headerPath"
