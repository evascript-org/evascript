[CmdletBinding(DefaultParameterSetName = 'Deploy')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Build')]
    [switch]$BuildOnly,
    [Parameter(Mandatory, ParameterSetName = 'Verify')]
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
Push-Location -LiteralPath $root
try {
    $compiler = '.\bin\docker\eva.exe'
    $release = '.\eva.exe'
    if (-not $VerifyOnly) {
        $elf = 'bin/docker/image/shipping.elf'
        [IO.Directory]::CreateDirectory((Join-Path $root 'bin/docker/image')) | Out-Null

        # Rebuild the compiler from this checkout without replacing the release SDK.
        $seed = if (Test-Path -LiteralPath $release) { $release } else { '.\bootstrap\eva-1.0-windows-x64.exe' }
        & $seed self --sdk . -o $compiler
        if ($LASTEXITCODE) { throw 'Could not bootstrap the Linux cross-compiler.' }
        & $compiler build --linux examples/server/main.eva -o $elf
        if ($LASTEXITCODE) { throw 'Could not compile the shipping service.' }

        $header = [IO.File]::ReadAllBytes((Join-Path $root $elf))
        if ($header.Length -lt 64 -or [BitConverter]::ToString($header, 0, 6) -ne '7F-45-4C-46-02-01' -or
            [BitConverter]::ToUInt16($header, 18) -ne 62) {
            throw 'Expected a Linux x86-64 ELF executable.'
        }
        Write-Host "ELF SHA256 $((Get-FileHash -LiteralPath $elf -Algorithm SHA256).Hash)"
        if ($BuildOnly) { return }

        $endpoint = if ($env:DOCKER_HOST -and -not $env:DOCKER_CONTEXT) { $env:DOCKER_HOST } else {
            docker context inspect --format '{{.Endpoints.docker.Host}}'
        }
        if ($endpoint -notlike 'npipe:////./pipe/*') {
            throw 'Select a local Docker Desktop named pipe before deploying.'
        }
        $platform = docker info --format '{{.OSType}}/{{.Architecture}}'
        if ($LASTEXITCODE -or $platform -notin @('linux/x86_64', 'linux/amd64')) {
            throw 'Start Docker Desktop with the local Linux x86-64 engine.'
        }
        docker compose -p evascript-shipping -f examples/server/docker/compose.yaml up -d --build --pull never --wait --wait-timeout 35
        if ($LASTEXITCODE) { throw 'Docker Compose could not start a healthy shipping service.' }
    }

    $runner = if (Test-Path -LiteralPath $compiler) { $compiler } else { $release }
    & $runner run examples/server/docker/verify.eva
    if ($LASTEXITCODE) { throw 'The published HTTP API failed verification.' }
    Write-Host 'http://127.0.0.1:8787/'
    Write-Host 'http://127.0.0.1:8787/shipping?amount=42&member=true'
    Write-Host 'http://127.0.0.1:8787/shipping?amount=42&member=false'
}
finally {
    Pop-Location
}
