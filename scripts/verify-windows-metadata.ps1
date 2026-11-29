param(
    [Parameter(Mandatory = $true)][string[]]$Paths,
    [Parameter(Mandatory = $true)][string]$Version
)
$ErrorActionPreference = 'Stop'
foreach ($filePath in $Paths) {
    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw ('Missing executable: ' + $filePath) }
    $metadata = [Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path -LiteralPath $filePath).Path)
    if ($metadata.ProductName -ne 'PartyUp') { throw ('Unexpected Windows product name: ' + $filePath) }
    if ($metadata.ProductVersion -notin @($Version, "$Version.0")) { throw ('Unexpected Windows product version: ' + $filePath) }
    Write-Output ('Verified Windows metadata: ' + $filePath + ' (' + $metadata.ProductVersion + ')')
}
