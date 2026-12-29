# Run from the repository root. Includes process startup and output writes.
$ErrorActionPreference = "Stop"
$previousPath = $env:Path
try {
    $env:Path=""; $exe=(Resolve-Path .\eva.exe).Path; $dst="bin/v3.6.0-preview.1/verify/timing"; [IO.Directory]::CreateDirectory((Join-Path (Get-Location) $dst)) | Out-Null
    function Measure-EvaInvocation {param([string]$Title,[string[]]$Options)
        $measurements = foreach ($i in 0..5){ $sw=[Diagnostics.Stopwatch]::StartNew(); & $exe @Options | Out-Null; $sw.Stop(); if ($LASTEXITCODE -ne 0){throw "$Title failed"}; if($i -gt 0){[math]::Round($sw.Elapsed.TotalMilliseconds,1)} }
        $sorted=$measurements | Sort-Object
        "$Title median $($sorted[2]) ms, raw $($measurements -join ', ')"
    }
    Measure-EvaInvocation "Windows" @("build","--windows","examples/fluxdrop/main.eva","-o","$dst/test.exe")
    Measure-EvaInvocation "WASM" @("build","--wasm","examples/fluxdrop/main.eva","-o","$dst/test.wasm")
    Measure-EvaInvocation "Web" @("build","--web","examples/fluxdrop/main.eva","-o","$dst/test.html")
    Measure-EvaInvocation "Self" @("self","-o","$dst/self.exe")
    Measure-EvaInvocation "All+ZIP" @("run","--tools","tools/build.eva","--","examples/fluxdrop/main.eva","$dst/FluxDrop")
    Measure-EvaInvocation "EvaView" @("build","--host","examples/viewer/desktop.eva","examples/viewer/viewer.eva","-o","$dst/EvaView.exe")
    Get-FileHash "$dst/FluxDrop.zip","bin/v3.6.0-preview.1/FluxDrop.zip" | Select-Object -ExpandProperty Hash
} finally {
    $env:Path = $previousPath
}
