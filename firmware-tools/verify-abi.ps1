param(
    [string]$Serial = '1234567890ABCDEF',
    [string]$Adb = (Join-Path $PSScriptRoot '../platform-tools/adb.exe')
)

$ErrorActionPreference = 'Stop'
$probe = Join-Path $PSScriptRoot 'out/abi_probe'
$accepted = Join-Path $PSScriptRoot 'out/abi_probe.accepted'
if (Test-Path $accepted) { Remove-Item -LiteralPath $accepted }
$hash = (Get-FileHash -LiteralPath $probe -Algorithm SHA256).Hash.ToLowerInvariant()
& $Adb -s $Serial shell 'test ! -e /tmp/abi_probe'
if ($LASTEXITCODE -ne 0) { throw 'Cannot reserve /tmp/abi_probe' }
try {
    & $Adb -s $Serial push $probe /tmp/abi_probe
    if ($LASTEXITCODE -ne 0) { throw 'ABI probe upload failed' }
    $result = & $Adb -s $Serial shell 'chmod 700 /tmp/abi_probe && /tmp/abi_probe'
    $rc = $LASTEXITCODE
    $result
    if ($rc -ne 0 -or 'ABI_PROBE_OK' -notin $result.Trim()) { throw 'ABI probe failed on target' }
    if ((Get-FileHash -LiteralPath $probe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash) {
        throw 'The local ABI probe changed during the target test'
    }
} finally {
    & $Adb -s $Serial shell 'rm -f /tmp/abi_probe && test ! -e /tmp/abi_probe'
    if ($LASTEXITCODE -ne 0) { throw 'ABI probe cleanup failed' }
}
[System.IO.File]::WriteAllText($accepted, "$hash`n")
