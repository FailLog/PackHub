param([string]$SvnPath, [string]$Folder, [string]$VersionPath)

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
$result = @{ revision = ''; buildRevision = ''; buildCommittedAt = ''; buildAuthor = ''; commits = @(); error = '' }
try {
  $rawInfo = (& $SvnPath info --xml --non-interactive -- $Folder 2>$null) -join "`n"
  if ($LASTEXITCODE -ne 0 -or -not $rawInfo.Trim()) { throw 'SVN_INFO_UNAVAILABLE' }
  try { [xml]$info = $rawInfo } catch { throw 'SVN_INFO_UNAVAILABLE' }
  if (-not $info.info.entry) { throw 'SVN_INFO_UNAVAILABLE' }
  $result.revision = [string]$info.info.entry.revision
  if ($VersionPath) {
    $rawVersionInfo = (& $SvnPath info --xml --non-interactive -- $VersionPath 2>$null) -join "`n"
    if ($LASTEXITCODE -eq 0) {
      try {
        [xml]$versionInfo = $rawVersionInfo
        $result.buildRevision = [string]$versionInfo.info.entry.commit.revision
        $result.buildCommittedAt = [string]$versionInfo.info.entry.commit.date
        $result.buildAuthor = [string]$versionInfo.info.entry.commit.author
      } catch { }
    }
  }
  $rawHistory = (& $SvnPath log --xml --non-interactive -l 12 -r BASE:1 -- $Folder 2>$null) -join "`n"
  if ($LASTEXITCODE -ne 0) { throw 'SVN_HISTORY_UNAVAILABLE' }
  try { [xml]$history = $rawHistory } catch { throw 'SVN_HISTORY_UNAVAILABLE' }
  $result.commits = @($history.log.logentry | ForEach-Object {
    @{ revision = [string]$_.revision; author = [string]$_.author; date = [string]$_.date; message = [string]$_.msg }
  })
} catch {
  $result.error = $_.Exception.Message
}
ConvertTo-Json -InputObject $result -Depth 4 -Compress
