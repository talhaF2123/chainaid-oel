# saves a screenshot into ../screenshots
#   .\shot.ps1 05_deploy remix      -> only the Remix window (even if something is on top of it)
#   .\shot.ps1 06_site chrome       -> only the Chrome window
#   .\shot.ps1 07_desktop           -> full screen
param([string]$name = "shot", [string]$proc = "")

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
[Win]::SetProcessDPIAware() | Out-Null

$out = Join-Path (Split-Path $PSScriptRoot) "screenshots\$name.png"

if ($proc) {
  $p = Get-Process | Where-Object { $_.ProcessName -match $proc -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $p) { Write-Output "no window for $proc"; exit 1 }
  $r = New-Object Win+RECT
  [Win]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
  $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [Win]::PrintWindow($p.MainWindowHandle, $dc, 2) | Out-Null   # 2 = render full content (needed for chromium apps)
  $g.ReleaseHdc($dc)
} else {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
}

$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved $out"
