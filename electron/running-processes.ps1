[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
$pathTargetsInput = @()
$pidTargetsInput = @()
if ($inputData -is [System.Array]) {
  $pathTargetsInput = @($inputData)
} elseif ($inputData -and $inputData.PSObject.Properties['paths']) {
  $pathTargetsInput = @($inputData.paths)
  $pidTargetsInput = @($inputData.pids)
}
$parentSource = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PackageProcessParents {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)] public struct Entry {
    public uint Size, Usage, ProcessId;
    public IntPtr DefaultHeapId;
    public uint ModuleId, Threads, ParentProcessId;
    public int Priority;
    public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string ExeFile;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)] static extern bool Process32First(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Auto)] static extern bool Process32Next(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr handle, uint flags, StringBuilder buffer, ref int size);
  public static string Path(int pid) {
    var handle = OpenProcess(0x1000, false, pid);
    if (handle == IntPtr.Zero) return "";
    try {
      var buffer = new StringBuilder(32768);
      var length = buffer.Capacity;
      return QueryFullProcessImageName(handle, 0, buffer, ref length) ? buffer.ToString(0, length) : "";
    } finally { CloseHandle(handle); }
  }
  public static Dictionary<int, int> Read() {
    var parents = new Dictionary<int, int>();
    var snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) return parents;
    try {
      var entry = new Entry { Size = (uint)Marshal.SizeOf(typeof(Entry)) };
      if (Process32First(snapshot, ref entry)) do {
        parents[(int)entry.ProcessId] = (int)entry.ParentProcessId;
        entry.Size = (uint)Marshal.SizeOf(typeof(Entry));
      } while (Process32Next(snapshot, ref entry));
    } finally { CloseHandle(snapshot); }
    return parents;
  }
}
'@
Add-Type -TypeDefinition $parentSource
$parents = [PackageProcessParents]::Read()
$targetPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($target in $pathTargetsInput) {
  if (-not [string]::IsNullOrWhiteSpace([string]$target)) {
    try { [void]$targetPaths.Add([IO.Path]::GetFullPath([string]$target)) } catch {}
  }
}
$targetPids = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($targetPid in $pidTargetsInput) {
  $parsedPid = 0
  if ([int]::TryParse([string]$targetPid, [ref]$parsedPid) -and $parsedPid -gt 0) { [void]$targetPids.Add($parsedPid) }
}
$matches = @(
  Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $executable = ''
      try { $executable = $_.Path } catch {}
      if (-not $executable) { $executable = [PackageProcessParents]::Path([int]$_.Id) }
      $processId = [int]$_.Id
      $pathMatches = $false
      if ($executable) { try { $pathMatches = $targetPaths.Contains([IO.Path]::GetFullPath($executable)) } catch {} }
      if ($pathMatches -or $targetPids.Contains($processId)) {
        $startedAt = ''
        try { $startedAt = $_.StartTime.ToUniversalTime().ToString('o') } catch {}
        $ancestors = @()
        $current = [int]$_.Id
        while ($parents.ContainsKey($current) -and $ancestors.Count -lt 12) {
          $current = $parents[$current]
          if ($current -le 0 -or $ancestors -contains $current) { break }
          $ancestors += $current
        }
        [pscustomobject]@{ pid = $processId; path = $executable; startedAt = $startedAt; ancestors = $ancestors }
      }
    } catch {}
  }
)
ConvertTo-Json -InputObject $matches -Compress
