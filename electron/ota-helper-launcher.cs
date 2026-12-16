using System;
using System.Diagnostics;
using System.IO;
using System.Text;

public static class OtaHelperLauncher {
  private static string ValueAfter(string[] args, string name) {
    for (int i = 0; i + 1 < args.Length; i++)
      if (String.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
    return "";
  }

  private static string Quote(string value) {
    var result = new StringBuilder("\"");
    int slashes = 0;
    foreach (char character in value) {
      if (character == '\\') { slashes++; continue; }
      if (character == '"') {
        result.Append('\\', slashes * 2 + 1).Append('"');
        slashes = 0;
        continue;
      }
      result.Append('\\', slashes).Append(character);
      slashes = 0;
    }
    return result.Append('\\', slashes * 2).Append('"').ToString();
  }

  private static void Report(string file, string message) {
    try { if (!String.IsNullOrEmpty(file)) File.AppendAllText(file, message + Environment.NewLine); }
    catch { }
  }

  public static int Main(string[] args) {
    string log = ValueAfter(args, "-Log");
    string target = ValueAfter(args, "-Target");
    try {
      string systemRoot = Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows";
      var start = new ProcessStartInfo {
        FileName = Path.Combine(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        Arguments = String.Join(" ", Array.ConvertAll(args, Quote)),
        WorkingDirectory = Path.GetDirectoryName(target),
        UseShellExecute = false,
        CreateNoWindow = true,
        RedirectStandardError = true,
        RedirectStandardOutput = true
      };
      using (Process process = Process.Start(start)) {
        string stderr = process.StandardError.ReadToEnd();
        string stdout = process.StandardOutput.ReadToEnd();
        process.WaitForExit();
        if (process.ExitCode != 0) Report(log, "PowerShell 退出码 " + process.ExitCode + ": " + stderr + stdout);
        return process.ExitCode;
      }
    } catch (Exception error) {
      Report(log, "无法启动更新脚本: " + error);
      return 1;
    }
  }
}
