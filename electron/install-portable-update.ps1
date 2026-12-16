param(
  [int]$ParentId,
  [string]$Source,
  [string]$Target,
  [string]$Marker,
  [string]$Started,
  [string]$Version,
  [string]$Token,
  [string]$Log,
  [string]$UserDataDir
)
$ErrorActionPreference = 'Stop'
$stage = "$Target.$Token.new"
$backup = "$Target.$Token.backup"
$workingDirectory = Split-Path -Parent $Target
$restartArguments = @("--ota-restart-token=$Token")
if ($UserDataDir) { $restartArguments += "--user-data-dir=`"$UserDataDir`"" }
try {
  Set-Content -LiteralPath $Started -Value $Token -Encoding ASCII
  Wait-Process -Id $ParentId -Timeout 90 -ErrorAction SilentlyContinue
  $replaced = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    try {
      Copy-Item -LiteralPath $Source -Destination $stage -Force
      Move-Item -LiteralPath $Target -Destination $backup
      Move-Item -LiteralPath $stage -Destination $Target
      $replaced = $true
      break
    } catch {
      if ((Test-Path -LiteralPath $backup) -and !(Test-Path -LiteralPath $Target)) {
        Move-Item -LiteralPath $backup -Destination $Target
      }
      Start-Sleep -Seconds 1
    }
  }
  if (!$replaced) { throw '无法替换原程序' }
  Start-Process -FilePath $Target -WorkingDirectory $workingDirectory -ArgumentList $restartArguments
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ((Test-Path -LiteralPath $Marker) -and ((Get-Content -LiteralPath $Marker -Raw).Trim() -eq $Version)) {
      Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
      Remove-Item -LiteralPath $Marker -Force -ErrorAction SilentlyContinue
      exit 0
    }
    Start-Sleep -Seconds 1
  }
  throw '新版本未在 60 秒内报告启动成功'
} catch {
  $reason = $_.Exception.Message
  try {
    if (Test-Path -LiteralPath $backup) {
      if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Force }
      Move-Item -LiteralPath $backup -Destination $Target
      Start-Process -FilePath $Target -WorkingDirectory $workingDirectory -ArgumentList $restartArguments
    }
  } catch { $reason += "; 回退失败: $($_.Exception.Message)" }
  "更新安装失败: $reason`n已下载的更新包: $Source" | Set-Content -LiteralPath $Log -Encoding UTF8
  exit 1
} finally {
  Remove-Item -LiteralPath $stage -Force -ErrorAction SilentlyContinue
}
