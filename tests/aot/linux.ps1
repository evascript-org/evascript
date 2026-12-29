# Run after examples/server/docker/start.ps1. No test port is published.
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
try {
    $endpoint = if ($env:DOCKER_HOST -and -not $env:DOCKER_CONTEXT) { $env:DOCKER_HOST } else {
        docker context inspect --format '{{.Endpoints.docker.Host}}'
    }
    if ($endpoint -notlike 'npipe:////./pipe/*') { throw 'Use a local Docker Desktop engine.' }
    $image = 'evascript-shipping:2.0-local'
    $compiler = '.\bin\docker\eva.exe'
    & .\examples\server\docker\start.ps1 -BuildOnly
    $base = (New-Item -ItemType Directory -Path bin\docker\offline -Force).FullName
    $flags = @('run', '--rm', '--pull=never', '--network', 'none', '--init', '--read-only',
               '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges=true', '--no-healthcheck',
               '--mount', "type=bind,source=$base,target=/verify,readonly")

    foreach ($case in 'examples/hello', 'examples/server/check', 'tests/aot/json',
             'tests/aot/optimizer', 'tests/aot/router', 'tests/aot/intents',
             'tests/aot/parallel', 'tests/aot/tasks', 'tests/aot/task',
             'tests/aot/buffer', 'tests/aot/lifetime', 'tests/aot/compute',
             'tests/aot/serialization', 'tests/aot/sequence', 'tests/aot/binary',
             'tests/aot/review', 'tests/aot/review-api', 'tests/aot/guard-protocol', 'tests/aot/repair-core') {
        $file = $case.Split('/')[-1] + '.elf'
        & $compiler build --linux "$case.eva" -o "bin/docker/offline/$file"
        if ($LASTEXITCODE) { throw "Could not compile $case" }
        $expected = & $compiler run "$case.eva"
        if ($LASTEXITCODE) { throw "Windows failed for $case" }
        $actual = docker @flags --entrypoint "/verify/$file" $image
        if ($LASTEXITCODE) { throw "Linux failed for $case" }
        if (($actual -join [char]10) -cne ($expected -join [char]10)) { throw "Output mismatch for $case" }
        Write-Host "$case matches"
    }

    foreach ($case in 'examples/server/client.eva') {
        $diagnostic = & $compiler check --linux $case
        if ($LASTEXITCODE -eq 0 -or "$diagnostic" -notmatch 'requires a Windows (?:console )?application') {
            throw "Expected a Windows-only module diagnostic for $case"
        }
    }
    & $compiler build --linux examples/server/main.eva -o bin/docker/offline/shipping.elf
    if ($LASTEXITCODE) { throw 'Could not build the standalone HTTP test.' }
    $report = docker @flags --entrypoint /verify/shipping.elf $image 0 0 1 4
    $status = $LASTEXITCODE
    $report
    if ($status -or ($report -join ' ') -notmatch 'LISTEN 127\.0\.0\.1:\d+ .*workers=4 .*STOP requests=0 .*handlerErrors=0') {
        throw 'Expected a loopback listener with four workers and a clean idle shutdown.'
    }
}
finally {
    Pop-Location
}
