param([Parameter(Mandatory = $true)][string]$Config)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
$log = Join-Path $PSScriptRoot 'install-update.log'
$backup = $null
$installed = $false
try {
    $settings = Get-Content -LiteralPath $Config -Raw | ConvertFrom-Json
    $source = [IO.Path]::GetFullPath($settings.source)
    $target = [IO.Path]::GetFullPath($settings.target)
    if ($source -ne (Join-Path $PSScriptRoot 'PartyUp-update.exe') -or $target -eq $source -or [IO.Path]::GetExtension($target) -ne '.exe') { throw 'Invalid update paths' }
    if (-not (Test-Path -LiteralPath $target -PathType Leaf) -or $settings.version -notmatch '^\d+\.\d+\.\d+$' -or $settings.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Invalid update metadata' }
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -ne $settings.sha256) { throw 'Update SHA-256 mismatch' }
    $old = [Diagnostics.FileVersionInfo]::GetVersionInfo($target)
    $new = [Diagnostics.FileVersionInfo]::GetVersionInfo($source)
    if ($old.ProductName -ne 'PartyUp' -or $new.ProductName -ne 'PartyUp' -or $new.ProductVersion -notin @($settings.version, ($settings.version + '.0'))) { throw 'Unexpected application metadata' }
    if ([int]$settings.processId -gt 0) {
        $running = Get-Process -Id ([int]$settings.processId) -ErrorAction SilentlyContinue
        if ($running) { Wait-Process -InputObject $running -Timeout 60 }
    }
    $staging = $target + '.partyup-new'
    $backup = $target + '.partyup-backup'
    Copy-Item -LiteralPath $source -Destination $staging -Force
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        try { [IO.File]::Replace($staging, $target, $backup, $true); $installed = $true; break }
        catch { if ([DateTime]::UtcNow -ge $deadline) { throw }; Start-Sleep -Milliseconds 500 }
    } while ($true)
    Start-Process -FilePath $target -WorkingDirectory ([IO.Path]::GetDirectoryName($target)) -WindowStyle Hidden
    'Update installed successfully.' | Set-Content -LiteralPath $log -Encoding UTF8
} catch {
    if ($installed -and $backup -and (Test-Path -LiteralPath $backup)) {
        Copy-Item -LiteralPath $backup -Destination $target -Force
        Start-Process -FilePath $target -WorkingDirectory ([IO.Path]::GetDirectoryName($target)) -WindowStyle Hidden
    }
    ('Update failed: ' + $_.Exception.Message) | Set-Content -LiteralPath $log -Encoding UTF8
    exit 1
}
