# Optional local benchmark. Sample the server PID, never the load generator.
# Run from the EvaScript root after building bin/v3.6.0-preview.1/EvaLocal.exe.
$ErrorActionPreference = 'Stop'

$startInfo = [Diagnostics.ProcessStartInfo]::new()
$startInfo.FileName=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$startInfo.Arguments='tests/aot/server.cjs --bench'
$startInfo.RedirectStandardOutput=$true
$startInfo.UseShellExecute=$false
$startInfo.CreateNoWindow=$true
$srv=$null
$node=[Diagnostics.Process]::Start($startInfo)
try{
  $first=$node.StandardOutput.ReadLine()
  Write-Output $first
  if ($first -notmatch 'EvaLocal pid=(\d+)'){throw 'No server process'}
  $srv=Get-Process -Id ([int]$Matches[1])
  if($srv.Path -ne (Resolve-Path -LiteralPath 'bin/v3.6.0-preview.1/EvaLocal.exe').Path){throw 'Wrong app'}
  $a=@()
  do {
    $srv.Refresh()
    if ($srv.HasExited){break}
    $a += [pscustomobject]@{rss=[math]::Round($srv.WorkingSet64/1MB,3);commit=[math]::Round($srv.PrivateMemorySize64/1MB,3);peak=[math]::Round($srv.PeakWorkingSet64/1MB,3);cpu=$srv.CPU;handles=$srv.HandleCount}
  } while(!$srv.WaitForExit(100))
  $node.StandardOutput.ReadToEnd()
  $node.WaitForExit()
  if($node.ExitCode -ne 0){throw "server benchmark failed"}
  "RAM samples: $($a.Count) every 100 ms"
  $a[0],$a[[int]($a.Count/2)],$a[-1] | Format-Table
  $a | Measure-Object -Property peak,commit,handles -Minimum -Maximum | Select-Object Property,Minimum,Maximum | Format-Table -AutoSize
} finally {
  if ($null -ne $srv) { $srv.Dispose() }
  $node.Dispose()
}
