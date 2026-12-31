#requires -Version 7.4
# Measure the actual server, never the HTTP client or an unrelated process.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Compiler,
    [ValidateRange(5,86400)][int]$Seconds=7200,
    [ValidateRange(32,40000)][int]$Waves=14400
)
$ErrorActionPreference='Stop'
if (!$IsWindows -or $Seconds/($Waves-1) -ge 15) { throw 'Run on Windows with at least one wave every 15 seconds.' }
$hostExe=(Resolve-Path -LiteralPath $Compiler).Path
$compilerHash=(Get-FileHash -LiteralPath $hostExe).Hash
$start=[Diagnostics.ProcessStartInfo]::new((Get-Command node.exe -CommandType Application|Select-Object -First 1).Source)
$start.UseShellExecute=$false
$start.CreateNoWindow=$true
$start.RedirectStandardOutput=$true
foreach($arg in @((Join-Path $PSScriptRoot 'run.cjs'),$hostExe,$Seconds,$Waves)) { $start.ArgumentList.Add([string]$arg) }
$samples=[Collections.Generic.List[object]]::new()
function Get-ServiceMedian($Rows,[string]$Field){
    $values=@($Rows|ForEach-Object{$_.$Field}|Sort-Object)
    return $values[[math]::Floor($values.Count/2)]
}
$node=[Diagnostics.Process]::Start($start)
$server=$null
$summary=$null
try {
    while($true){
        $line=$node.StandardOutput.ReadLineAsync()
        if(!$line.Wait(180000)){throw 'The HTTP probe stopped making progress'}
        if($null -eq $line.Result){break}
        $entry=$line.Result|ConvertFrom-Json
        if($entry.event -eq 'start'){
            if($server -or $entry.compiler -ne $compilerHash){throw 'Unexpected program identity'}
            $server=Get-Process -Id $entry.pid
            if([IO.Path]::GetFileName($server.Path) -ne 'worker.exe' -or
               (Get-FileHash -LiteralPath $server.Path).Hash -ne $entry.image){throw 'Not the built server'}
            continue
        }
        if($entry.event -eq 'pass'){$summary=$entry;continue}
        if(!$server -or $entry.event -ne 'sample'){throw 'Unknown event'}
        $server.Refresh()
        if($server.HasExited){throw 'Server exited before observation'}
        $sample=[ordered]@{ms=$entry.ms;requests=$entry.requests;privateBytes=$server.PrivateMemorySize64
            rss=$server.WorkingSet64;peakRss=$server.PeakWorkingSet64;handles=$server.HandleCount;threads=$server.Threads.Count}
        $samples.Add([pscustomobject]$sample)
        $sample | ConvertTo-Json -Compress
    }
    if(!$node.WaitForExit(10000) -or $node.ExitCode -or !$summary -or $summary.compiler -ne $compilerHash -or
       $summary.ms -lt $Seconds*1000 -or $summary.metrics.requests -ne 24*$Waves -or $samples.Count -lt 20){
        throw 'Missing or incomplete server run'
    }
    $n=[math]::Floor($samples.Count/5)
    $early=$samples[$n..(2*$n-1)]
    $late=$samples[($samples.Count-$n)..($samples.Count-1)]
    $memory=[ordered]@{samples=$samples.Count}
    foreach($field in 'privateBytes','rss','peakRss','handles','threads'){
        $a=Get-ServiceMedian $early $field
        $b=Get-ServiceMedian $late $field
        $memory[$field]=[ordered]@{early=$a;late=$b;growth=($b-$a);max=($samples|Measure-Object -Property $field -Maximum).Maximum}
    }
    if($memory.privateBytes.growth -gt 4MB -or $memory.handles.growth -gt 4 -or $memory.threads.growth -gt 1){
        throw ('Sustained resource growth '+($memory|ConvertTo-Json -Compress -Depth 5))
    }
    [ordered]@{event='verified';server=$summary;resources=$memory}|ConvertTo-Json -Compress -Depth 9
}finally{
    if(!$node.HasExited){$node.Kill();[void]$node.WaitForExit(5000)}
    if($server){$server.Dispose()}
    $node.Dispose()
}
