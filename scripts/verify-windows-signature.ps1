param([Parameter(Mandatory = $true)][string[]]$Paths)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
foreach ($filePath in $Paths) {
    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw ('Missing executable: ' + $filePath) }
    $signature = Get-AuthenticodeSignature -LiteralPath $filePath
    if ($signature.Status -ne 'Valid') { throw ('Publisher signature is not valid: ' + $filePath + ' (' + $signature.Status + ')') }
    if (-not $signature.TimeStamperCertificate) { throw ('Missing trusted timestamp: ' + $filePath) }
    $codeSigning = @($signature.SignerCertificate.EnhancedKeyUsageList | Where-Object { $_.ObjectId -eq '1.3.6.1.5.5.7.3.3' })
    if (-not $codeSigning.Count) { throw ('Certificate is not a code signing certificate: ' + $filePath) }
    Write-Output ('Verified publisher: ' + $signature.SignerCertificate.Subject)
    Write-Output ('Verified executable: ' + (Resolve-Path -LiteralPath $filePath).Path)
}
