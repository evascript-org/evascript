# Windows x64. The quick path builds entirely offline.
[CmdletBinding()]
param([switch]$Full, [switch]$KeepSdk)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

function Invoke-EvaCheck {
    param([string]$Program, [string[]]$Options)
    & $Program @Options
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE ($Options)" }
}

function Assert-EvaHash {
    param([string]$Path, [string]$Expected)
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash
    if ($hash -ne $Expected) { throw "SHA-256 mismatch for $Path" }
    Write-Host "Verified $Path $hash"
}

Push-Location -LiteralPath $root
try {
    if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) {
        throw 'The bootstrap executable needs Windows x64.'
    }
    $seed = '.\bootstrap\eva-1.0-windows-x64.exe'
    $pin = '0E6E985761E63465FEAFDF31B05064E825ED2D836447D83AF8C6746A788E19B2'
    Assert-EvaHash $seed $pin
    [IO.Directory]::CreateDirectory((Join-Path $root 'bin/check')) | Out-Null
    Invoke-EvaCheck $seed @('self', '--sdk', 'bootstrap/seed', '-o', 'bin/seed-proof.exe')
    Assert-EvaHash 'bin/seed-proof.exe' $pin

    # Avoid accidentally exercising an older installed compiler.
    $eva = '.\bin\check\eva.exe'
    Invoke-EvaCheck $seed @('self', '--sdk', '.', '-o', $eva)
    Invoke-EvaCheck $eva @('self', '-o', 'bin/check/proof.exe')
    Assert-EvaHash 'bin/check/proof.exe' (Get-FileHash -LiteralPath $eva).Hash
    Invoke-EvaCheck $eva @('--version')
    Invoke-EvaCheck $eva @('run', 'tests/aot/store.eva')
    Invoke-EvaCheck $eva @('run', '--storage', 'tests/aot/sqlite.eva')
    Invoke-EvaCheck $eva @('run', 'tests/aot/tasks.eva')
    Invoke-EvaCheck $eva @('run', 'tests/aot/task.eva')
    Invoke-EvaCheck $eva @('run', 'tests/aot/buffer.eva')
    Invoke-EvaCheck $eva @('run', 'tests/aot/compute.eva')
    Invoke-EvaCheck $eva @('run', '--tools', 'tests/aot/preview.eva')
    $readme = Get-Content -Raw -Encoding UTF8 -LiteralPath README.md
    $sample = Get-Content -Raw -Encoding UTF8 -LiteralPath examples/shipping-rule.eva
    if (-not $readme.Replace([string][char]13, '').Contains($sample.Trim().Replace([string][char]13, ''))) {
        throw 'Update the README and its shipping-rule example together.'
    }
    $output = & $eva run examples/shipping-rule.eva
    if ($LASTEXITCODE -ne 0 -or ($output -join '|') -cne '[[40 50]]|[40 false]') {
        throw 'The first example no longer matches the README.'
    }
    foreach ($script in 'examples/hello.eva', 'examples/intent.eva', 'examples/modules/main.eva',
             'examples/continuity/capacity.eva',
             'examples/server/check.eva', 'tests/aot/binary.eva', 'tests/aot/serialization.eva',
             'tests/aot/sequence.eva', 'tests/aot/json.eva', 'tests/aot/router.eva', 'tests/aot/library.eva',
             'tests/aot/intents.eva', 'tests/aot/evolution.eva', 'tests/aot/goals.eva', 'tests/aot/synthesis-expressions.eva',
             'tests/aot/discovery.eva', 'tests/aot/synthesis.eva', 'tests/aot/policy.eva', 'tests/aot/optimizer.eva', 'tests/aot/parallel.eva',
             'tests/aot/review.eva', 'tests/aot/review-api.eva', 'tests/aot/guard-protocol.eva',
             'tests/aot/repair-core.eva', 'tests/aot/viewer-session.eva', 'tests/aot/trace.eva') {
        Invoke-EvaCheck $eva @('run', $script)
    }
    Invoke-EvaCheck $eva @('review', 'examples/shipping-review/api.eva')
    Invoke-EvaCheck $eva @('build', '--linux', 'tests/aot/review-api.eva', '-o', 'bin/check/review-api.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'tests/aot/shapes.eva', '-o', 'bin/check/shapes.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'tests/aot/trace.eva', '-o', 'bin/check/trace.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'tests/aot/guard-protocol.eva', '-o', 'bin/check/guard-protocol.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'tests/aot/repair-core.eva', '-o', 'bin/check/repair-core.elf')
    Invoke-EvaCheck $eva @('build', '--wasm', 'examples/server/check.eva', '-o', 'bin/check/orders.wasm')
    Invoke-EvaCheck $eva @('build', '--linux', 'examples/server/check.eva', '-o', 'bin/check/orders.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'examples/server/main.eva', '-o', 'bin/check/shipping.elf')
    Invoke-EvaCheck $eva @('build', '--linux', 'examples/returns/main.eva', '-o', 'bin/check/returns.elf')
    Invoke-EvaCheck $eva @('build', '--windows', 'examples/returns/main.eva', '-o', 'bin/check/returns.exe')
    $elf = [IO.File]::ReadAllBytes((Join-Path $root 'bin/check/shipping.elf'))
    if ([BitConverter]::ToString($elf,0,6) -ne '7F-45-4C-46-02-01' -or
        [BitConverter]::ToUInt16($elf,18) -ne 62) { throw 'Expected an x86-64 ELF file.' }
    Invoke-EvaCheck $eva @('run', '--tools', 'tools/build-server.eva', '--', 'bin/check')
    Invoke-EvaCheck $eva @('run', '--tools', 'tools/build-viewer.eva', '--', 'bin/check/EvaView')
    foreach ($sample in 'examples/fluxdrop/main.eva', 'examples/calculator/eva06.eva') {
        $name = if ($sample -like '*fluxdrop*') { 'FluxDrop' } else { 'EvaCalc' }
        Invoke-EvaCheck $eva @('run', '--tools', 'tools/build.eva', '--', $sample, "bin/check/$name")
    }
    Invoke-EvaCheck $eva @('run', '--tools', 'tools/build.eva', '--', 'examples/shipping-review/demo.eva', 'bin/check/EvaReview')
    Invoke-EvaCheck $eva @('run', '--tools', 'tools/build.eva', '--', 'examples/appointments/preview.eva', 'bin/check/Appointments')
    Invoke-EvaCheck $eva @('run', '--tools', 'examples/shipping-guard/build.eva', '--', 'bin/check')
    Invoke-EvaCheck $eva @('run', '--tools', 'examples/shipping-repair/build.eva', '--', 'bin/check')
    foreach ($app in 'EvaLocal', 'EvaClient', 'EvaView', 'FluxDrop', 'EvaCalc', 'EvaReview', 'EvaGuard', 'EvaRepair') {
        Invoke-EvaCheck $eva @('run', '--tools', 'tools/verify.eva', '--', 'bin/check', $app)
    }

    if ($Full) {
        # Node runs independent test hosts. It is never part of an EvaScript application.
        $node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
        foreach ($test in 'apps', 'goals', 'goal-models', 'goal-learn', 'goal-stress/run', 'goal-service/run',
                              'evolution', 'evolution-models', 'policy-models', 'evolution-android/run',
                              'synthesis', 'synthesis-parity', 'synthesis-models', 'synthesis-android/run',
                              'composition', 'discovery', 'discovery-models', 'pipeline-models',
                              'discovery-chain', 'discovery-android/run', 'pipeline-android',
                              'synthesis-android/on-device', 'suite', 'x64-expr', 'json', 'shapes', 'language', 'catalog', 'docs', 'http', 'workers', 'review', 'guard', 'repair', 'timeline') {
            Invoke-EvaCheck $node @("tests/aot/$test.cjs", $eva)
        }
        Invoke-EvaCheck $node @('tests/aot/goal-android/run.cjs', $eva, '--text')
        Invoke-EvaCheck $node @('tests/aot/arm64-device/run.cjs', '--self-test')
        Invoke-EvaCheck $node @('tests/aot/android.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/scheduler.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/lifetime.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/compute.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/extension.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/pocket.cjs', $eva)
        # Pure Java file tests need a JDK but neither a device nor an NDK.
        $jdk = if ($env:JAVA_HOME_17_X64) { $env:JAVA_HOME_17_X64 } else { $env:JAVA_HOME }
        if ($jdk -and $PSVersionTable.PSVersion -ge [version]'7.4') {
            $hostTest = & .\android\Test-Host.ps1 -Jdk $jdk -OutputRoot 'bin/check/android-host'
            if (-not $hostTest.Passed -or -not $hostTest.Checks.files.passed) { throw 'Android checkpoint tests failed' }
            Write-Output "Android file checks passed ($($hostTest.Checks.files.checks))."
        } else {
            Write-Output 'Android file checks require JDK 17 and PowerShell 7.4.'
        }
        Invoke-EvaCheck $node @('tests/aot/review-ui.cjs', 'bin/check')
        Invoke-EvaCheck $node @('tests/aot/guard-ui.cjs', 'bin/check')
        Invoke-EvaCheck $node @('tests/aot/repair-ui.cjs', 'bin/check')
        Invoke-EvaCheck $node @('tests/aot/viewer.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/macros.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/profile.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/timeline-view.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/timeline-limits.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/version-replay.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/booking.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/audit.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/packages.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/vendor.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/appointments.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/appointment-stability.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/worker-storage.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/completion-queue.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/desktop.cjs', $eva)
        Invoke-EvaCheck $node @('tests/aot/journey.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/loans.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/study.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/regions.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/measurements.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/measurements-31.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/components.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/targets.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $eva @('build', 'tests/aot/task-release.eva', '-o', 'bin/check/task-release.exe')
        & .\tests\aot\task-release.ps1 -Program 'bin/check/task-release.exe'
        Invoke-EvaCheck $node @('tests/aot/trace.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/behavior-map.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/project.cjs', $eva, 'bin/check/EvaView.exe')
        & .\tests\aot\project-files.ps1 -Program 'bin/check/EvaView.exe'
        Invoke-EvaCheck $node @('tests/aot/viewer-review.cjs', $eva, 'bin/check/EvaView.exe')
        Invoke-EvaCheck $node @('tests/aot/server.cjs', 'bin/check/EvaLocal.exe')
        Invoke-EvaCheck $node @('tests/aot/returns.cjs', 'bin/check/returns.exe')
        Invoke-EvaCheck $node @('tests/aot/release.cjs', $eva)
        & .\tests\aot\isolated.ps1 -Release bin/check
        & .\tests\aot\portable.ps1 -Compiler $eva -KeepSdk:$KeepSdk
    }
    Write-Host 'EvaScript verification passed.'
}
finally {
    Pop-Location
}
