param([int]$TargetPid)
$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ProcessDescendants {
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
  public static int[] Find(int rootPid) {
    var snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    var entries = new List<Entry>();
    try {
      var entry = new Entry { Size = (uint)Marshal.SizeOf(typeof(Entry)) };
      if (Process32First(snapshot, ref entry)) do {
        entries.Add(entry);
        entry.Size = (uint)Marshal.SizeOf(typeof(Entry));
      } while (Process32Next(snapshot, ref entry));
    } finally { CloseHandle(snapshot); }
    var found = new HashSet<int> { rootPid };
    var ordered = new List<int>();
    bool changed;
    do {
      changed = false;
      foreach (var entry in entries) if (found.Contains((int)entry.ParentProcessId) && found.Add((int)entry.ProcessId)) {
        ordered.Add((int)entry.ProcessId);
        changed = true;
      }
    } while (changed);
    ordered.Reverse();
    return ordered.ToArray();
  }
}
'@
Add-Type -TypeDefinition $source
[ProcessDescendants]::Find($TargetPid)
