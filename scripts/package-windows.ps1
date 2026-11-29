param([switch]$Unsigned, [switch]$Signed)
$ErrorActionPreference = 'Stop'
if ($Unsigned -and $Signed) { throw 'Select either -Unsigned or -Signed, not both.' }
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$version = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$certificateLink = if ($env:WIN_CSC_LINK) { $env:WIN_CSC_LINK } else { $env:CSC_LINK }
$thumbprint = ($env:PARTYUP_WINDOWS_CERT_SHA1 -replace '\s', '').ToUpperInvariant()
if ($Signed) {
    Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    if (-not $certificateLink -and -not $thumbprint) {
        throw 'No publisher certificate configured for the requested signed build. Use pnpm package:win for an unsigned release, or configure a certificate as described in docs/WINDOWS-SIGNING.md.'
    }
    if ($thumbprint -and $certificateLink) { throw 'Select one signing source: WIN_CSC_LINK/CSC_LINK or PARTYUP_WINDOWS_CERT_SHA1.' }
    if ($thumbprint) {
        if ($thumbprint -notmatch '^[A-F0-9]{40}$') { throw 'PARTYUP_WINDOWS_CERT_SHA1 must be a 40-character certificate thumbprint.' }
        $certificates = @(Get-ChildItem Cert:\CurrentUser\My,Cert:\LocalMachine\My -CodeSigningCert | Where-Object { $_.Thumbprint -eq $thumbprint })
        if (-not $certificates.Count) { throw 'The code signing certificate was not found in the Windows certificate store.' }
        if (-not ($certificates | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and $_.NotBefore -le (Get-Date) })) {
            throw 'The signing certificate is expired, not yet valid, or has no accessible private key. Connect and unlock the signing token if required.'
        }
    }
}
$previousPassword = $env:WIN_CSC_KEY_PASSWORD
$previousAutoDiscovery = $env:CSC_IDENTITY_AUTO_DISCOVERY
try {
    if ($Signed -and $certificateLink -and -not (Test-Path Env:WIN_CSC_KEY_PASSWORD) -and -not (Test-Path Env:CSC_KEY_PASSWORD)) {
        if (-not [Environment]::UserInteractive -or $env:CI) { throw 'Set WIN_CSC_KEY_PASSWORD in the build environment.' }
        $securePassword = Read-Host 'Code signing certificate password (hidden)' -AsSecureString
        $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
        try { $env:WIN_CSC_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer); $securePassword.Dispose() }
    }
    & pnpm.cmd build
    if ($LASTEXITCODE -ne 0) { throw 'Application build failed.' }
    $outputDirectory = Join-Path $projectRoot $(if ($Signed) { 'release/windows-signed' } else { 'release/windows-unsigned' })
    $builderArgs = @('node_modules/electron-builder/cli.js', '--win', 'portable', '--x64', '--publish', 'never', ('-c.directories.output=' + $outputDirectory))
    if (-not $Signed) {
        $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
        $builderArgs += @('-c.forceCodeSigning=false', '-c.win.signExecutable=false', '-c.win.signAndEditExecutable=true')
    } else {
        $builderArgs += '-c.forceCodeSigning=true'
        if ($thumbprint) { $builderArgs += ('-c.win.signtoolOptions.certificateSha1=' + $thumbprint) }
    }
    & node @builderArgs
    if ($LASTEXITCODE -ne 0) { throw 'Windows packaging or signing failed.' }
    $portable = Join-Path $outputDirectory "PartyUp-$version-Windows.exe"
    $innerExecutable = Join-Path $outputDirectory 'win-unpacked/PartyUp.exe'
    & (Join-Path $PSScriptRoot 'verify-windows-metadata.ps1') -Paths @($portable, $innerExecutable) -Version $version
    if ($Signed) { & (Join-Path $PSScriptRoot 'verify-windows-signature.ps1') -Paths @($portable, $innerExecutable) }
    $releaseExecutable = Join-Path $projectRoot "release/PartyUp-$version-Windows.exe"
    Copy-Item -LiteralPath $portable -Destination $releaseExecutable -Force
    $checksumPath = Join-Path $projectRoot 'release/SHA256SUMS.txt'
    $assetName = [IO.Path]::GetFileName($releaseExecutable)
    $digest = (Get-FileHash -LiteralPath $releaseExecutable -Algorithm SHA256).Hash.ToLowerInvariant()
    $otherChecksums = if (Test-Path -LiteralPath $checksumPath) { @(Get-Content -LiteralPath $checksumPath | Where-Object { $_ -notmatch ('\s+' + [regex]::Escape($assetName) + '$') }) } else { @() }
    [IO.File]::WriteAllText($checksumPath, ((@($otherChecksums) + ($digest + '  ' + $assetName)) -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
    Write-Output ($(if ($Signed) { 'Signed release executable: ' } else { 'Unsigned release executable: ' }) + $releaseExecutable)
} finally {
    if ($null -eq $previousPassword) { Remove-Item Env:WIN_CSC_KEY_PASSWORD -ErrorAction SilentlyContinue } else { $env:WIN_CSC_KEY_PASSWORD = $previousPassword }
    if ($null -eq $previousAutoDiscovery) { Remove-Item Env:CSC_IDENTITY_AUTO_DISCOVERY -ErrorAction SilentlyContinue } else { $env:CSC_IDENTITY_AUTO_DISCOVERY = $previousAutoDiscovery }
}
