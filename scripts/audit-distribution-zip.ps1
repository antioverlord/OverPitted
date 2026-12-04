param(
  [Parameter(Mandatory = $true)][string]$ArchivePath,
  [Parameter(Mandatory = $true)][string]$FolderPath,
  [string]$ReportPath = '.cache/distribution-smoke/zip-result.json'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$resolvedArchive = (Resolve-Path -LiteralPath $ArchivePath).Path
$resolvedFolder = (Resolve-Path -LiteralPath $FolderPath).Path.TrimEnd('\', '/')
$folderName = Split-Path -Leaf $resolvedFolder
$zip = [IO.Compression.ZipFile]::OpenRead($resolvedArchive)
$checkedFiles = @()
try {
  foreach ($entry in $zip.Entries) {
    if ($entry.FullName.EndsWith('/')) { continue }
    $name = $entry.FullName.Replace('\', '/')
    if ($name -notlike "$folderName/*" -or $name -match '(^|/)\.\.?(/|$)') {
      throw "Unexpected ZIP member path: $name"
    }
    $relative = $name.Substring($folderName.Length + 1)
    if ($relative -notin @('README.md', 'THIRD_PARTY_NOTICES.md') -and $relative -match '(^|/)(server|src|scripts|tests?|docs?|\.cache|\.git|node_modules|app\.asar\.unpacked|default_app\.asar)(/|$)|(^|/)(\.env(\.|$)|.*\.(md|map|db|sqlite\d?|key|pem|pfx|tmp|log)$)|Admin(Page|Users|RedeemCodes)|smoke-|probe-') {
      throw "Unexpected development, server, admin or user-state ZIP file: $name"
    }
    $localPath = Join-Path $resolvedFolder $relative
    $local = Get-Item -LiteralPath $localPath
    if ($local.Length -ne $entry.Length) { throw "ZIP size differs: $name" }
    $stream = $entry.Open()
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $zipHash = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '') }
    finally { $hasher.Dispose(); $stream.Dispose() }
    $localHash = (Get-FileHash -LiteralPath $localPath -Algorithm SHA256).Hash
    if ($zipHash -ne $localHash) { throw "ZIP content differs: $name" }
    $checkedFiles += $relative
  }
  $localFiles = @(Get-ChildItem -LiteralPath $resolvedFolder -File -Recurse)
  if ($localFiles.Count -ne $checkedFiles.Count) { throw 'ZIP and folder file counts differ' }
  if (@($checkedFiles | Select-Object -Unique).Count -ne $checkedFiles.Count) { throw 'ZIP contains duplicate file members' }
  $report = [ordered]@{
    passed = $true
    archive = $resolvedArchive
    folder = $resolvedFolder
    files = $checkedFiles.Count
    zipBytes = (Get-Item -LiteralPath $resolvedArchive).Length
    sha256 = (Get-FileHash -LiteralPath $resolvedArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    checked = $checkedFiles
  }
  $reportParent = Split-Path -Parent $ReportPath
  if ($reportParent) { New-Item -ItemType Directory -Path $reportParent -Force | Out-Null }
  $report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $ReportPath -Encoding utf8
  [pscustomobject]@{ Passed = $true; Files = $checkedFiles.Count; ZipBytes = $report.zipBytes; Sha256 = $report.sha256 }
}
finally { $zip.Dispose() }
