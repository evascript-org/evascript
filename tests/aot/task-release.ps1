# Observe only the child owned by this test, after the runtime has joined.
[CmdletBinding()]
param([Parameter(Mandatory)][string] $Program)
$ErrorActionPreference = 'Stop'
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = (Resolve-Path -LiteralPath $Program).Path
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardOutput = $true
$child = [Diagnostics.Process]::Start($start)
function Read-EvaResources([string] $phase) {
    $line = $child.StandardOutput.ReadLineAsync()
    if (-not $line.Wait(15000) -or $line.Result -ne $phase) { throw "Missing $phase sample" }
    $child.Refresh()
    $count = $child.HandleCount
    $threads = $child.Threads.Count
    $sockets = @(& "$env:SystemRoot\System32\netstat.exe" -ano -p tcp |
        Where-Object { $_ -match ('\s' + $child.Id + '\s*$') }).Count
    if ($LASTEXITCODE) { throw 'Cannot inspect TCP endpoints' }
    Write-Host "$phase threads=$threads handles=$count TCP=$sockets"
    return @{ threads = $threads; handles = $count; tcp = $sockets }
}
try {
    $before = Read-EvaResources 'baseline'
    $after = Read-EvaResources 'released'
    if ($after.handles -gt ($before.handles + 2) -or $after.threads -gt ($before.threads + 1) -or $after.tcp) {
        throw 'Worker group leaked resources'
    }
    if (-not $child.WaitForExit(10000) -or $child.ExitCode) { throw 'Task test did not exit normally' }
} finally {
    if (-not $child.HasExited) { $child.Kill() }
    $child.Dispose()
}
