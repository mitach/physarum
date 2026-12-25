# Takes a picture of what is in a window, also of the web pages in it, which Playwright can't see.
param($ProcId, $Out)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Window {
  public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][Window]::SetProcessDPIAware()
$window = (Get-Process -Id $ProcId).MainWindowHandle
$rect = New-Object Window+Rect
[void][Window]::GetClientRect($window, [ref]$rect)
$picture = New-Object Drawing.Bitmap ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top)
$graphics = [Drawing.Graphics]::FromImage($picture)
$target = $graphics.GetHdc()
[void][Window]::PrintWindow($window, $target, 3)
$graphics.ReleaseHdc($target)
$picture.Save($Out)
