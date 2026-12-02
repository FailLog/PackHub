param([int]$TargetPid, [int]$Index, [int]$Count, [int]$Width, [int]$Height, [int]$WorkX, [int]$WorkY, [int]$WorkWidth, [int]$WorkHeight, [switch]$FillLogin)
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
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr processId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint source, uint target, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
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
      if (name.ToString() == "Edit") found.Add(hwnd);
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
if (-not [PackageWindow]::SetWindowPos($handle, [IntPtr]::Zero, $WorkX, $WorkY, $Width, $Height, 0x0014)) { Write-Output '程序窗口拒绝调整尺寸'; exit 1 }
Start-Sleep -Milliseconds 250
$rect = New-Object PackageWindow+Rect
if (-not [PackageWindow]::GetWindowRect($handle, [ref]$rect)) { Write-Output '无法验证窗口位置'; exit 1 }
$actualWidth = $rect.Right - $rect.Left
$actualHeight = $rect.Bottom - $rect.Top
if ([Math]::Abs($actualWidth - $Width) -gt 24 -or [Math]::Abs($actualHeight - $Height) -gt 24) {
  Write-Output "程序未接受窗口尺寸，当前为 ${actualWidth}x${actualHeight}"; exit 1
}
Write-Output "窗口已调整为 ${actualWidth}x${actualHeight}"
if ($FillLogin) {
  $client = New-Object PackageWindow+Rect
  $origin = New-Object PackageWindow+Point
  if (-not [PackageWindow]::GetClientRect($handle, [ref]$client) -or -not [PackageWindow]::ClientToScreen($handle, [ref]$origin)) { Write-Output '无法读取登录窗口位置'; exit 1 }
  $targetThread = [PackageWindow]::GetWindowThreadProcessId($handle, [IntPtr]::Zero)
  $currentThread = [PackageWindow]::GetCurrentThreadId()
  [void][PackageWindow]::AttachThreadInput($currentThread, $targetThread, $true)
  [PackageWindow]::keybd_event(18, 0, 0, [UIntPtr]::Zero)
  [PackageWindow]::keybd_event(18, 0, 2, [UIntPtr]::Zero)
  [void][PackageWindow]::SetForegroundWindow($handle)
  [void][PackageWindow]::SetFocus($handle)
  Start-Sleep -Milliseconds 200
  [void][PackageWindow]::AttachThreadInput($currentThread, $targetThread, $false)
  foreach ($field in @(@{ value = [string]$credentials.username; y = 0.70 }, @{ value = [string]$credentials.password; y = 0.78 })) {
    $pointX = $origin.X + [int](($client.Right - $client.Left) * 0.50)
    $pointY = $origin.Y + [int](($client.Bottom - $client.Top) * $field.y)
    $screenPoint = New-Object PackageWindow+Point
    $screenPoint.X = $pointX
    $screenPoint.Y = $pointY
    if (-not [PackageWindow]::ScreenToClient($handle, [ref]$screenPoint)) { Write-Output '无法定位登录输入框'; exit 1 }
    [PackageWindow]::ClickClient($handle, $screenPoint.X, $screenPoint.Y)
        Start-Sleep -Milliseconds 120
    if ($field.y -gt 0.74) {
      [PackageWindow]::ClickClient($handle, $screenPoint.X, $screenPoint.Y)
      Start-Sleep -Milliseconds 120
    }
    $fieldIndex = $(if ($field.y -lt 0.74) { 0 } else { 1 })
    $target = [PackageWindow]::InputAt($handle, $fieldIndex)
    if ($target -eq [IntPtr]::Zero) { Write-Output '未找到登录输入框'; exit 1 }
    if (-not [PackageWindow]::TypeUnicode($target, $field.value)) { Write-Output '登录信息输入失败'; exit 1 }
  }
  Write-Output '已向登录窗口输入账号和密码，请核对后登录'
}
