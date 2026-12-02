param([int]$TargetPid)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class FocusWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command);
}
"@
$process = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
if (-not $process -or $process.MainWindowHandle -eq [IntPtr]::Zero) { Write-Output '窗口不存在'; exit 1 }
[void][FocusWindow]::ShowWindow($process.MainWindowHandle, 9)
if (-not [FocusWindow]::SetForegroundWindow($process.MainWindowHandle)) { Write-Output '无法切换窗口'; exit 1 }
Write-Output '已切换'
