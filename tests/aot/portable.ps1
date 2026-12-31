# Test harness only. The SDK itself is built and verified by EvaScript.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Compiler, [switch]$KeepSdk)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$eva = (Resolve-Path -LiteralPath $Compiler).Path
$node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$parent = (Resolve-Path -LiteralPath (Join-Path $project 'bin')).Path
$token = [Guid]::NewGuid().ToString('N')
$leaf = "sdk-$token"
$build = Join-Path $parent $leaf
$trial = "portable " + [char]0x03A9 + " $token"
$folder = Join-Path $parent $trial
$oldPath = $env:Path
$oldCompiler = $env:EVASCRIPT_COMPILER
function Invoke-PortableStep {
    param([string]$Program, [string[]]$Options, [int]$Expected=0)
    $lines = & $Program @Options
    if ($LASTEXITCODE -ne $Expected) {
        $lines | Select-Object -Last 5 | Write-Output
        throw "Unexpected exit $LASTEXITCODE for $($Options -join ' ')"
    }
    $lines | Select-Object -Last 1 | Write-Output
}
function Remove-PortableFixture {
    param([string]$Name)
    $path = Join-Path $parent $Name
    if (Test-Path -LiteralPath $path) {
        $location = (Resolve-Path -LiteralPath $path).Path
        if ([IO.Path]::GetDirectoryName($location) -ne $parent -or [IO.Path]::GetFileName($location) -ne $Name -or
            ($Name -ne $leaf -and $Name -ne $trial) -or
            ((Get-Item -LiteralPath $location).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected cleanup path'
        }
        Remove-Item -LiteralPath $location -Recurse -Force
    }
}
if ((Test-Path -LiteralPath $build) -or (Test-Path -LiteralPath $folder)) { throw 'Expected two fresh test locations' }
Push-Location -LiteralPath $project
try {
    $env:Path = ''
    $env:EVASCRIPT_COMPILER = $null
    Invoke-PortableStep $eva @('run','--tools','tools/make-sdk.eva','--',"bin/$leaf")
    $name = 'EvaScript-5.0.0-x64.zip'
    $zip = Join-Path $build $name
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $folder)
    Set-Location -LiteralPath $folder
    $hostExe = Join-Path $folder 'eva.exe'
    Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva')
    Invoke-PortableStep $hostExe @('run','--tools','tools/make-sdk.eva','--','bin/rebuilt')
    $hash = (Get-FileHash -LiteralPath $zip).Hash
    if ($hash -ne (Get-FileHash -LiteralPath "bin/rebuilt/$name").Hash) { throw 'SDK bytes differ' }
    Write-Output "Rebuilt identical offline SDK $hash"
    Invoke-PortableStep $hostExe @('run','tests/aot/language.eva')
    Invoke-PortableStep $node @('tests/aot/docs.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/apps.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goals.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goal-models.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goal-learn.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goal-stress/run.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goal-service/run.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/goal-android/run.cjs',$hostExe,'--text')
    Invoke-PortableStep $node @('tests/aot/evolution.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/evolution-android/run.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/synthesis.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/synthesis-parity.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/discovery.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/discovery-chain.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/discovery-android/run.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/pipeline-android.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/synthesis-android/run.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/synthesis-android/on-device.cjs',$hostExe)
    Invoke-PortableStep $node @('tests/aot/android.cjs',$hostExe,'--portable')
    Invoke-PortableStep $node @('tests/aot/pocket.cjs',$hostExe,'--portable')
    if ($PSVersionTable.PSVersion -ge [version]'7.4') {
        $smoke = & .\android\Test-Build.ps1 -GenerateOnly -CompilerSha256 (Get-FileHash -LiteralPath $hostExe).Hash
        if (-not $smoke.Passed -or -not $smoke.WrongCompilerRejected -or $smoke.MissingModule -notmatch 'zh-CN.eva') {
            throw 'Android source closure test failed in extracted SDK'
        }
        Write-Output 'Android host source generation, compiler pin and missing dependency passed offline.'
    } else {
        Write-Output 'Android packaging scripts require PowerShell 7.4. CLI emission was tested separately.'
    }
    Invoke-PortableStep $node @('tests/aot/timeline-view.cjs',$hostExe,(Join-Path $folder 'EvaView.exe'),'--portable')
    Invoke-PortableStep $node @('tests/aot/behavior-map.cjs',$hostExe,(Join-Path $folder 'EvaView.exe'),'--portable')
    Invoke-PortableStep $node @('tests/aot/measurements.cjs',$hostExe,(Join-Path $folder 'EvaView.exe'))
    Invoke-PortableStep $node @('tests/aot/measurements-31.cjs',$hostExe,(Join-Path $folder 'EvaView.exe'))
    Invoke-PortableStep $node @('tests/aot/benchmark-view.cjs','bin/v5.0.0/EvaBench')
    Invoke-PortableStep '.\EvaView.exe' @('--folder','examples/appointments','--graph','journey','--window-test')
    Invoke-PortableStep $node @('tests/aot/desktop.cjs',$hostExe,'--portable','bin/v5.0.0/appointments')
    $review = @('run','--tools','tools/recheck-appointments.eva','--','bin/review')
    Invoke-PortableStep $hostExe $review
    $verified = Get-Content -Raw -LiteralPath bin/review/verified.json | ConvertFrom-Json
    if ($verified.schema -cne 'evascript.lesson/v1' -or $verified.verified -ne $true -or
        $verified.authority -ne $false -or $verified.evidence.Count -ne 7 -or
        $verified.compiler -ne (Get-FileHash -LiteralPath $hostExe).Hash) { throw 'Unexpected lesson output' }
    foreach ($row in $verified.evidence) {
        $item = 'examples/appointments/' + $row[0]
        if ($row[1] -ne (Get-FileHash -LiteralPath $item).Hash) { throw 'Reproduction hash mismatch' }
    }
    Invoke-PortableStep $hostExe $review 1
    $report = Join-Path $folder 'examples/appointments/packages.json'
    $saved = [IO.File]::ReadAllBytes($report)
    try {
        [IO.File]::AppendAllText($report, ' ')
        Invoke-PortableStep $hostExe @('run','--tools','tools/recheck-appointments.eva','--','bin/stale') 1
        if (Test-Path -LiteralPath 'bin/stale/verified.json') { throw 'Unexpected success for a changed report' }
    } finally { [IO.File]::WriteAllBytes($report,$saved) }
    $manifestPath = Join-Path $folder 'MANIFEST.json'
    $original = [IO.File]::ReadAllBytes($manifestPath)
    $changed = [Text.Encoding]::UTF8.GetString($original) | ConvertFrom-Json
    try {
        $changed.files[1][0] = $changed.files[0][0]
        [IO.File]::WriteAllText($manifestPath, ($changed | ConvertTo-Json -Depth 8 -Compress))
        Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva') 1
        $changed.files = $changed.files[2..($changed.files.Count-1)]
        [IO.File]::WriteAllText($manifestPath, ($changed | ConvertTo-Json -Depth 8 -Compress))
        Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva') 1
    } finally { [IO.File]::WriteAllBytes($manifestPath,$original) }
    Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva')
    Invoke-PortableStep $hostExe @('run','--tools','tools/build-appointments.eva','--','bin/rebuilt/appointments') 1
    $policy = Join-Path $folder 'examples/appointments/packages/booking/policy.eva'
    $original = [IO.File]::ReadAllBytes($policy)
    try {
        [IO.File]::AppendAllText($policy, ' ')
        Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva') 1
        Invoke-PortableStep $hostExe @('run','--tools','tools/build-appointments.eva','--','bin/changed') 1
        if (Test-Path -LiteralPath 'bin/changed/AppointmentDesk.exe') { throw 'Built despite changed dependency' }
    } finally { [IO.File]::WriteAllBytes($policy,$original) }
    # Prove recovery and leave the caller with the successful build's exit status.
    Invoke-PortableStep $hostExe @('run','--tools','tools/verify-sdk.eva')
    Invoke-PortableStep $hostExe @('run','--tools','tools/build-appointments.eva','--','bin/restored')
    foreach ($app in 'AppointmentDesk.exe','BookingService.exe') {
        if ((Get-FileHash -LiteralPath "bin/restored/$app").Hash -ne
            (Get-FileHash -LiteralPath "bin/v5.0.0/appointments/$app").Hash) {
            throw "Restored build differs for $app"
        }
    }
    if ($KeepSdk) {
        $artifact = Join-Path $parent "check/$name"
        [IO.File]::Copy($zip, $artifact, $false)
        if ((Get-FileHash -LiteralPath $artifact).Hash -ne $hash) { throw 'SDK artifact differs from the tested ZIP' }
        Write-Output "Verified $name $hash"
    }
    Write-Output 'Portable SDK, desktop, locked dependencies and tamper checks passed'
} finally {
    $env:Path = $oldPath
    $env:EVASCRIPT_COMPILER = $oldCompiler
    Pop-Location
    Remove-PortableFixture $trial
    Remove-PortableFixture $leaf
}
