param([string]$KeyFile)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$nodeVersion = & $nodePath --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) { throw 'Install Node.js 24 or newer, then reopen this script.' }
$destinationKey = Join-Path $projectRoot 'secrets/firebase-admin.json'
if (-not $KeyFile) { $KeyFile = $destinationKey }
if (-not (Test-Path -LiteralPath $KeyFile -PathType Leaf)) { throw 'Copy the private Firebase server key to secrets/firebase-admin.json first. Do not use google-services.json.' }
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules/firebase-admin/package.json'))) { throw 'Firebase dependencies are missing. Extract the complete Server ZIP including node_modules.' }
& $nodePath (Join-Path $PSScriptRoot 'check-firebase.mjs') $KeyFile
if ($LASTEXITCODE -ne 0) { throw 'Firebase validation failed. The existing .env was not changed.' }
if ([IO.Path]::GetFullPath($KeyFile) -ne [IO.Path]::GetFullPath($destinationKey)) {
    if (Test-Path -LiteralPath $destinationKey) { throw 'A Firebase key already exists in secrets. Keep it or replace it explicitly before continuing.' }
    New-Item -ItemType Directory -Path (Split-Path -Parent $destinationKey) -Force > $null
    Copy-Item -LiteralPath $KeyFile -Destination $destinationKey
}
$envPath = Join-Path $projectRoot '.env'
if (-not (Test-Path -LiteralPath $envPath)) { Copy-Item -LiteralPath (Join-Path $projectRoot '.env.http.example') -Destination $envPath }
$content = [IO.File]::ReadAllText($envPath)
$line = 'GOOGLE_APPLICATION_CREDENTIALS="' + ($destinationKey -replace '\\', '/') + '"'
$pattern = '(?m)^[ \t]*GOOGLE_APPLICATION_CREDENTIALS[ \t]*=[^\r\n]*'
$updated = if ([regex]::IsMatch($content, $pattern)) { [regex]::Replace($content, $pattern, [Text.RegularExpressions.MatchEvaluator]{ param($match) $line }) } else { $content.TrimEnd("`r", "`n") + "`r`n" + $line + "`r`n" }
if ($updated -ne $content) {
    $backupPath = $envPath + '.before-push-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
    Copy-Item -LiteralPath $envPath -Destination $backupPath
    [IO.File]::WriteAllText($envPath, $updated, [Text.UTF8Encoding]::new($false))
}
Write-Output 'Push is configured. Existing PORT, HOST, DATA_DIR and other .env settings were preserved.'
Write-Output 'Restart your existing PartyUp server using the SAME launcher or scheduled task. Do not start a second server.'
Write-Output 'Then open http://127.0.0.1:<your-port>/api/health and check pushConfigured:true.'
Write-Output 'Install the new Android APK, enable Mobile push and run the phone notification test.'
