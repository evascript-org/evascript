# Use a dedicated pwsh process. None of these tools is needed to build EvaScript.
[CmdletBinding()]
param(
    [ValidateSet('Smoke','Verify','Measure','Full','Report')]
    [string]$Mode = 'Smoke',
    [string]$Repository = (Join-Path $PSScriptRoot '../..'),
    [string]$Destination = (Join-Path $Repository ('bin/compare-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))),
    [string]$Zig,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$dest = [IO.Path]::GetFullPath($Destination)
$env:EVA_TRIAL_DIR = $dest
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:PYTHONOPTIMIZE = '0'
function Invoke-HostStep([string]$Name, [string[]]$Options = @()) {
    & python -B -u "$PSScriptRoot/measure/$Name.py" @Options
    if ($LASTEXITCODE -ne 0) { throw "$Name exited with code $LASTEXITCODE" }
}
Write-Output "Trial directory $dest"
if ($Mode -in 'Smoke','Verify','Full') {
    python -B -c 'import psutil, sys; assert sys.version_info[:2] >= (3, 11)'
    if ($LASTEXITCODE -ne 0) { throw 'Use Python 3.11 or later with psutil.' }
    & "$PSScriptRoot/prepare.ps1" -Repository $Repository -Destination $dest -Zig $Zig -Offline:$Offline
    if ($Mode -eq 'Smoke') {
        Invoke-HostStep 'verify'
        Invoke-HostStep 'retire'
        Invoke-HostStep 'inventory'
        Invoke-HostStep 'schedule' @('--smoke')
        Write-Output 'Protocol checks complete. Smoke rows do not enter a performance report.'
        return
    }
    Invoke-HostStep 'verify' @('--all-minutes')
    Invoke-HostStep 'retire'
    Invoke-HostStep 'inventory'
    if ($Mode -eq 'Verify') {
        Write-Output 'Validation passed. Use Measure with the same destination for timing.'
        return
    }
}
if ($Mode -in 'Measure','Full') {
    Invoke-HostStep 'inventory' @('--check')
    Write-Output "Timing started $([DateTime]::UtcNow.ToString('o'))"
    Invoke-HostStep 'startup' @('--rounds','36')
    Invoke-HostStep 'schedule'
    Write-Output "Timing ended $([DateTime]::UtcNow.ToString('o'))"
}
Invoke-HostStep 'summary'
Push-Location -LiteralPath $Repository
try {
    $compiler = Join-Path $dest 'bin/compiler31.exe'
    & $compiler run --tools benchmarks/appointments/view/build.eva -- "$dest/out/comparison.json" "$dest/EvaBench"
    if ($LASTEXITCODE -ne 0) { throw 'Native report build failed' }
    Write-Output "Open $dest/EvaBench.exe"
} finally { Pop-Location }
