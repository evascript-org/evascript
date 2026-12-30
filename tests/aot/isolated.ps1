# Test harness only. All compilations and archive writing are done by eva.exe.
param([string]$Release="bin/v5.0.0-preview.2")
$ErrorActionPreference = "Stop"
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../..")).Path
$build = (Resolve-Path -LiteralPath $Release).Path
$compiler = Join-Path $build "eva.exe"
if (!(Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $project "eva.exe" }
$parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([char]92)
$leaf = "EvaScript isolated " + [char]0x03A9 + " " + [Guid]::NewGuid().ToString("N")
$workspace = Join-Path $parent $leaf
$oldPath = $env:Path
$oldCompiler = $env:EVASCRIPT_COMPILER
function Invoke-IsolatedEva {
    param([string]$Program,[string[]]$Options)
    & $Program @Options
    if ($LASTEXITCODE -ne 0) { throw "Compiler exited with $LASTEXITCODE" }
}
function Assert-SameArtifact {
    param([string]$Left,[string]$Right)
    $leftHash = (Get-FileHash -LiteralPath $Left).Hash
    $rightHash = (Get-FileHash -LiteralPath $Right).Hash
    if ($leftHash -ne $rightHash) { throw "Mismatch between $Left and $Right" }
    Write-Output "$leftHash  $([IO.Path]::GetFileName($Right))"
}
[IO.Directory]::CreateDirectory($workspace) | Out-Null
Push-Location -LiteralPath $workspace
try {
    Copy-Item -LiteralPath $compiler -Destination "eva.exe"
    $env:Path = ""
    $env:EVASCRIPT_COMPILER = $null
    Write-Output "Empty PATH, initial contents: $((Get-ChildItem -File).Name)"
    Invoke-IsolatedEva ".\eva.exe" @("self","-o","stage2.exe")
    Invoke-IsolatedEva ".\stage2.exe" @("self","-o","stage3.exe")
    Assert-SameArtifact "eva.exe" "stage2.exe"
    Assert-SameArtifact "stage2.exe" "stage3.exe"
    Invoke-IsolatedEva ".\stage3.exe" @("sdk","-o","sdk")
    Invoke-IsolatedEva ".\stage3.exe" @("self","--sdk","sdk","-o","from-source.exe")
    Assert-SameArtifact "eva.exe" "from-source.exe"
    $files = "examples/parallel.eva","tests/aot/parallel.eva","evaui/ui.eva","examples/fluxdrop/game.eva","examples/fluxdrop/layout.eva",
             "examples/fluxdrop/main.eva","examples/fluxdrop/zh-CN.eva",
             "examples/shipping-review/cases.eva","examples/shipping-review/spec.eva",
             "examples/shipping-review/api.eva","examples/shipping-review/baseline.eva","examples/shipping-review/request.eva",
             "examples/server/main.eva","examples/server/policy.eva","examples/server/routes.eva",
             "examples/server/check.eva","examples/server/client.eva","examples/server/README.md"
    foreach ($file in $files) {
        [IO.Directory]::CreateDirectory((Split-Path -Parent (Join-Path $workspace $file))) | Out-Null
        Copy-Item -LiteralPath (Join-Path $project $file) -Destination $file
    }
    Invoke-IsolatedEva ".\from-source.exe" @("review","examples/shipping-review/api.eva")
    Invoke-IsolatedEva ".\from-source.exe" @("run","--tools","sdk/tools/build.eva","--","examples/fluxdrop/main.eva","out/FluxDrop")
    Copy-Item -LiteralPath "from-source.exe" -Destination "out/eva.exe"
    Invoke-IsolatedEva ".\out\eva.exe" @("run","--tools","sdk/tools/verify.eva","--","out")
    foreach ($ext in "exe","wasm","html","zip") {
        Assert-SameArtifact (Join-Path $build "FluxDrop.$ext") "out/FluxDrop.$ext"
    }
    Invoke-IsolatedEva ".\from-source.exe" @("run","tests/aot/parallel.eva")
    Invoke-IsolatedEva ".\from-source.exe" @("run","examples/server/check.eva")
    Invoke-IsolatedEva ".\from-source.exe" @("run","--tools","sdk/tools/build-server.eva","--","out")
    foreach ($artifact in "EvaLocal.exe","EvaClient.exe","server-check.wasm","Shipping.zip") {
        if (Test-Path -LiteralPath (Join-Path $build $artifact)) {
            Assert-SameArtifact (Join-Path $build $artifact) "out/$artifact"
        }
    }
    foreach ($program in "EvaLocal","EvaClient") {
        Invoke-IsolatedEva ".\out\eva.exe" @("run","--tools","sdk/tools/verify.eva","--","out",$program)
    }
    # The GUI and the host are supplied as explicit application sources.
    # Everything else comes from the SDK extracted from this one executable.
    $viewerSources = @("examples/calculator/arithmetic.eva",
                       "examples/shipping-guard/cases.eva","examples/shipping-guard/scope.eva",
                       "examples/shipping-review/baseline.eva","examples/shipping-review/spec.eva")
    foreach ($folder in "examples/viewer","evaui/native") {
        $viewerSources += @(Get-ChildItem -LiteralPath (Join-Path $project $folder) -File -Recurse |
            Where-Object { $_.Extension -in ".eva",".ico" -or $_.Name -eq "README.md" } |
            ForEach-Object { $_.FullName.Substring($project.Length + 1) })
    }
    foreach ($file in $viewerSources) {
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName((Join-Path $workspace $file))) | Out-Null
        Copy-Item -LiteralPath (Join-Path $project $file) -Destination $file
    }
    $shared = @("runtime/win-api.eva","runtime/integrity.eva","stdlib/zip.eva","stdlib/timeline.eva",
                "tools/build-viewer.eva","tools/viewer-files.eva",
                "runtime/core.def","runtime/binary.def","runtime/files.def","compiler/src/syntax.eva")
    $shared += @(Get-Content -LiteralPath "sdk/compiler/sources.txt" | Where-Object { $_ -match '^compiler/src/index(-[a-z]+)?\.eva$' })
    foreach ($file in $shared) {
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName((Join-Path $workspace $file))) | Out-Null
        Copy-Item -LiteralPath (Join-Path "sdk" $file) -Destination $file
    }
    Invoke-IsolatedEva ".\from-source.exe" @("run","--tools","tools/build-viewer.eva","--","out/EvaView")
    Invoke-IsolatedEva ".\out\eva.exe" @("run","--tools","sdk/tools/verify.eva","--","out","EvaView")
    $viewer = Join-Path $build "EvaView.exe"
    if (!(Test-Path -LiteralPath $viewer)) { $viewer = Join-Path $project "EvaView.exe" }
    Assert-SameArtifact $viewer "out/EvaView.exe"
    if (Test-Path -LiteralPath (Join-Path $build "EvaView.zip")) {
        Assert-SameArtifact (Join-Path $build "EvaView.zip") "out/EvaView.zip"
    }
    $check = & ".\out\EvaView.exe" --window-test | Out-String
    if ($LASTEXITCODE -ne 0 -or !$check.Contains("native window passed")) { throw "Viewer failed: $check" }
    Write-Output $check.Trim()
    $check = & ".\out\EvaView.exe" --review --window-test | Out-String
    if ($LASTEXITCODE -ne 0 -or !$check.Contains("review window passed")) { throw "Review failed: $check" }
    Write-Output $check.Trim()
    Write-Output "Isolated toolchain passed"
} finally {
    $env:Path = $oldPath
    $env:EVASCRIPT_COMPILER = $oldCompiler
    Pop-Location
    $actual = (Resolve-Path -LiteralPath $workspace).Path
    if ([IO.Path]::GetDirectoryName($actual) -eq $parent -and [IO.Path]::GetFileName($actual) -eq $leaf) {
        Remove-Item -LiteralPath $actual -Recurse -Force
    }
}
