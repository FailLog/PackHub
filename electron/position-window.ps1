param([int]$TargetPid, [int]$Index, [int]$Count, [int]$Width, [int]$Height, [int]$WorkX, [int]$WorkY, [int]$WorkWidth, [int]$WorkHeight, [switch]$FillLogin, [switch]$SkipPosition)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$credentials = $null
if ($FillLogin) {
  try { $credentials = [Console]::In.ReadLine() | ConvertFrom-Json -ErrorAction Stop }
  catch { Write-Output '登录信息读取失败'; exit 1 }
  if ([string]::IsNullOrWhiteSpace($credentials.username) -or [string]::IsNullOrEmpty($credentials.password)) { Write-Output '账号或密码为空'; exit 1 }
}

$source = @'
using System;
using System.Runtime.InteropServices;
public static class PackageWindow {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
  public static int OwnerPid(IntPtr hwnd) { uint pid; GetWindowThreadProcessId(hwnd, out pid); return (int)pid; }
  public static uint WindowThread(IntPtr hwnd) { uint pid; return GetWindowThreadProcessId(hwnd, out pid); }
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint source, uint target, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode, SetLastError = true)] public static extern IntPtr SetEditText(IntPtr hwnd, uint message, IntPtr wParam, string text);
  [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)] public static extern IntPtr ReadEditText(IntPtr hwnd, uint message, IntPtr capacity, System.Text.StringBuilder text);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
  public delegate bool EnumProc(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr param);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extraInfo);
  [DllImport("user32.dll")] public static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)] public static extern bool Process32First(IntPtr snapshot, ref ProcessEntry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)] public static extern bool Process32Next(IntPtr snapshot, ref ProcessEntry entry);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)] public struct ProcessEntry {
    public uint Size, Usage, ProcessId;
    public IntPtr DefaultHeapId;
    public uint ModuleId, Threads, ParentProcessId;
    public int Priority;
    public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string ExeFile;
  }
  public static int[] Descendants(int rootPid) {
    var snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) return new int[0];
    var entries = new System.Collections.Generic.List<ProcessEntry>();
    try {
      var entry = new ProcessEntry { Size = (uint)Marshal.SizeOf(typeof(ProcessEntry)) };
      if (Process32First(snapshot, ref entry)) do {
        entries.Add(entry);
        entry.Size = (uint)Marshal.SizeOf(typeof(ProcessEntry));
      } while (Process32Next(snapshot, ref entry));
    } finally { CloseHandle(snapshot); }
    var found = new System.Collections.Generic.HashSet<int> { rootPid };
    bool changed;
    do {
      changed = false;
      foreach (var entry in entries) if (found.Contains((int)entry.ParentProcessId)) changed |= found.Add((int)entry.ProcessId);
    } while (changed);
    return new System.Collections.Generic.List<int>(found).ToArray();
  }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public InputUnion Data; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MouseInput Mouse;
    [FieldOffset(0)] public KeyboardInput Keyboard;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MouseInput { public int X, Y; public uint Data, Flags, Time; public UIntPtr ExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KeyboardInput { public ushort Key, Scan; public uint Flags, Time; public UIntPtr ExtraInfo; }
  public static void ClickClient(IntPtr hwnd, int x, int y) {
    var packed = new IntPtr((y << 16) | (x & 0xFFFF));
    SendMessage(hwnd, 0x0201, new IntPtr(1), packed);
    SendMessage(hwnd, 0x0202, IntPtr.Zero, packed);
  }
    public static IntPtr InputAt(IntPtr parent, int index) {
    var found = new System.Collections.Generic.List<IntPtr>();
    EnumProc callback = (hwnd, param) => {
      var name = new System.Text.StringBuilder(64);
      GetClassName(hwnd, name, name.Capacity);
      var className = name.ToString();
      if ((className.Equals("Edit", StringComparison.OrdinalIgnoreCase) || className.IndexOf(".EDIT.", StringComparison.OrdinalIgnoreCase) >= 0) && IsWindowVisible(hwnd) && IsWindowEnabled(hwnd)) found.Add(hwnd);
      return true;
    };
    EnumChildWindows(parent, callback, IntPtr.Zero);
    return index < found.Count ? found[index] : IntPtr.Zero;
  }
    public static IntPtr ControlAt(IntPtr hwnd, int x, int y) {
    var point = new Point { X = x, Y = y };
    var target = WindowFromPoint(point);
    return target == IntPtr.Zero ? hwnd : target;
  }
  public static bool TypeUnicode(IntPtr hwnd, string value) {
    foreach (char character in value) if (!PostMessage(hwnd, 0x0102, new IntPtr(character), IntPtr.Zero)) return false;
    return true;
  }
  public static bool TypeUnicode(string value) {
    foreach (char character in value) {
      Input down = new Input { Type = 1, Data = new InputUnion { Keyboard = new KeyboardInput { Scan = character, Flags = 4 } } };
      Input up = new Input { Type = 1, Data = new InputUnion { Keyboard = new KeyboardInput { Scan = character, Flags = 6 } } };
      if (SendInput(2, new [] { down, up }, Marshal.SizeOf(typeof(Input))) != 2) return false;
    }
    return true;
  }
}
'@
Add-Type -TypeDefinition $source
$deadline = [DateTime]::UtcNow.AddSeconds(20)
$handle = [IntPtr]::Zero
while ([DateTime]::UtcNow -lt $deadline) {
  $knownIds = [PackageWindow]::Descendants($TargetPid)
  foreach ($candidateId in $knownIds) {
    $process = Get-Process -Id $candidateId -ErrorAction SilentlyContinue
    if (-not $process) { continue }
    $process.Refresh()
    $handle = $process.MainWindowHandle
    if ($handle -ne [IntPtr]::Zero) { break }
  }
  if ($handle -ne [IntPtr]::Zero) { break }
  if (-not (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue) -and $knownIds.Length -eq 1) { Write-Output '目标进程已退出，无法调整窗口'; exit 1 }
  Start-Sleep -Milliseconds 350
}
if ($handle -eq [IntPtr]::Zero) { Write-Output '未找到该进程的主窗口，可能由子进程创建窗口或程序不支持多开'; exit 1 }
$windowPid = [PackageWindow]::OwnerPid($handle)
Write-Output "WINDOW_PID=$windowPid"
$beforeOuter = New-Object PackageWindow+Rect
$beforeClient = New-Object PackageWindow+Rect
if (-not $SkipPosition) {
if (-not [PackageWindow]::GetWindowRect($handle, [ref]$beforeOuter) -or -not [PackageWindow]::GetClientRect($handle, [ref]$beforeClient)) { Write-Output '无法读取窗口尺寸'; exit 1 }
$frameWidth = ($beforeOuter.Right - $beforeOuter.Left) - ($beforeClient.Right - $beforeClient.Left)
$frameHeight = ($beforeOuter.Bottom - $beforeOuter.Top) - ($beforeClient.Bottom - $beforeClient.Top)
if (-not [PackageWindow]::SetWindowPos($handle, [IntPtr]::Zero, $WorkX, $WorkY, $Width + $frameWidth, $Height + $frameHeight, 0x0014)) { Write-Output '程序窗口拒绝调整尺寸'; exit 1 }
Start-Sleep -Milliseconds 250
$rect = New-Object PackageWindow+Rect
if (-not [PackageWindow]::GetClientRect($handle, [ref]$rect)) { Write-Output '无法验证窗口尺寸'; exit 1 }
$actualWidth = $rect.Right - $rect.Left
$actualHeight = $rect.Bottom - $rect.Top
if ([Math]::Abs($actualWidth - $Width) -gt 24 -or [Math]::Abs($actualHeight - $Height) -gt 24) {
  Write-Output "程序未接受窗口尺寸，当前为 ${actualWidth}x${actualHeight}"; exit 1
}
Write-Output "窗口已调整为 ${actualWidth}x${actualHeight}"
}
if ($SkipPosition) { Write-Output '窗口位置保持不变' }
if ($FillLogin) {
  try { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes -ErrorAction Stop } catch {}
  $ready = $null
  $loginDeadline = [DateTime]::UtcNow.AddSeconds(60)
  $coordinateFallbackAt = [DateTime]::UtcNow.AddSeconds(25)
  while ([DateTime]::UtcNow -lt $loginDeadline) {
    if (-not (Get-Process -Id $windowPid -ErrorAction SilentlyContinue)) { Write-Output '游戏窗口进程已退出，无法填写账号'; exit 1 }
    $first = [PackageWindow]::InputAt($handle, 0)
    $second = [PackageWindow]::InputAt($handle, 1)
    if ($first -ne [IntPtr]::Zero -and $second -ne [IntPtr]::Zero) {
      $ready = @{ mode = 'native'; fields = @($first, $second) }
      break
    }
    try {
      $element = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
      $condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
      $edits = $element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
      $patterns = @()
      foreach ($edit in $edits) {
        if ($edit.Current.IsOffscreen -or -not $edit.Current.IsEnabled) { continue }
        $patterns += $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if ($patterns.Count -eq 2) { break }
      }
      if ($patterns.Count -eq 2) { $ready = @{ mode = 'uia'; fields = $patterns }; break }
    } catch {}
    # UE 的 Slate 输入框通常不暴露原生 Edit/UIA；等启动画面结束后再按界面坐标尝试。
    if ([DateTime]::UtcNow -ge $coordinateFallbackAt) { $ready = @{ mode = 'coordinate' }; break }
    Start-Sleep -Milliseconds 400
  }
  if (-not $ready) { Write-Output '等待登录输入框超时'; exit 1 }
  $values = @([string]$credentials.username, [string]$credentials.password)
  if ($ready.mode -eq 'native') {
    for ($i = 0; $i -lt 2; $i++) {
      if ([PackageWindow]::SetEditText($ready.fields[$i], 0x000C, [IntPtr]::Zero, $values[$i]) -eq [IntPtr]::Zero) { Write-Output '登录信息替换失败'; exit 1 }
      $actual = New-Object System.Text.StringBuilder ([Math]::Max(256, $values[$i].Length + 1))
      [void][PackageWindow]::ReadEditText($ready.fields[$i], 0x000D, [IntPtr]$actual.Capacity, $actual)
      if ($actual.ToString() -cne $values[$i]) { Write-Output '登录信息写入后校验失败'; exit 1 }
    }
    Write-Output 'LOGIN_CONFIRMED=1'
  } elseif ($ready.mode -eq 'uia') {
    try {
      for ($i = 0; $i -lt 2; $i++) {
        $ready.fields[$i].SetValue($values[$i])
        if ($ready.fields[$i].Current.Value -cne $values[$i]) { throw '写入后校验失败' }
      }
    } catch { Write-Output '登录信息写入后校验失败'; exit 1 }
    Write-Output 'LOGIN_CONFIRMED=1'
  } else {
    $client = New-Object PackageWindow+Rect
    $origin = New-Object PackageWindow+Point
    if (-not [PackageWindow]::GetClientRect($handle, [ref]$client) -or -not [PackageWindow]::ClientToScreen($handle, [ref]$origin)) { Write-Output '无法读取登录窗口位置'; exit 1 }
    $targetThread = [PackageWindow]::WindowThread($handle)
    $currentThread = [PackageWindow]::GetCurrentThreadId()
    [void][PackageWindow]::AttachThreadInput($currentThread, $targetThread, $true)
    [PackageWindow]::keybd_event(18, 0, 0, [UIntPtr]::Zero)
    [PackageWindow]::keybd_event(18, 0, 2, [UIntPtr]::Zero)
    [void][PackageWindow]::SetForegroundWindow($handle)
    [void][PackageWindow]::SetFocus($handle)
    [void][PackageWindow]::AttachThreadInput($currentThread, $targetThread, $false)
    Start-Sleep -Milliseconds 200
    if ([PackageWindow]::GetForegroundWindow() -ne $handle) { Write-Output '无法聚焦目标游戏窗口，未填写账号'; exit 1 }
    for ($i = 0; $i -lt 2; $i++) {
      $pointX = $origin.X + [int](($client.Right - $client.Left) * 0.50)
      $pointY = $origin.Y + [int](($client.Bottom - $client.Top) * $(if ($i -eq 0) { 0.70 } else { 0.78 }))
      if ([PackageWindow]::GetForegroundWindow() -ne $handle) { Write-Output '目标游戏窗口失去焦点，已停止填写'; exit 1 }
      [void][PackageWindow]::SetCursorPos($pointX, $pointY)
      [PackageWindow]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      [PackageWindow]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 100
      [PackageWindow]::keybd_event(17, 0, 0, [UIntPtr]::Zero)
      [PackageWindow]::keybd_event(65, 0, 0, [UIntPtr]::Zero)
      [PackageWindow]::keybd_event(65, 0, 2, [UIntPtr]::Zero)
      [PackageWindow]::keybd_event(17, 0, 2, [UIntPtr]::Zero)
      if (-not [PackageWindow]::TypeUnicode($values[$i])) { Write-Output '登录信息输入失败'; exit 1 }
    }
    Write-Output 'LOGIN_ATTEMPTED=1'
  }
  Write-Output $(if ($ready.mode -eq 'coordinate') { '已尝试向登录窗口输入账号和密码，请核对后登录' } else { '已向登录窗口输入账号和密码，请核对后登录' })
}
