# Opt-in measurement on Windows x64. Launch native executables directly.
# Every GUI message goes to a hidden window belonging to the measured PID.
[CmdletBinding()]
param(
    [string]$Compiler = '.\eva.exe',
    [string]$Viewer = '.\EvaView.exe',
    [string]$Reference,
    [Parameter(Mandatory)][string]$OutputFile,
    [ValidateRange(3,31)][int]$Rounds = 11
)
$ErrorActionPreference = 'Stop'
$base = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$current = (Resolve-Path -LiteralPath $Compiler).Path
$program = (Resolve-Path -LiteralPath $Viewer).Path
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputFile)
if (Test-Path -LiteralPath $destination) { throw 'Choose a fresh result path' }
if ($Reference) { $prior = (Resolve-Path -LiteralPath $Reference).Path }
if (!('EvaStartupWindow' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EvaStartupWindow {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern int GetWindowText(IntPtr h, StringBuilder title, int capacity);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
  public static IntPtr Find(int pid, string folder) {
    IntPtr h=IntPtr.Zero;
    while((h=FindWindowEx(IntPtr.Zero,h,"EvaScript.EvaView.3.1",null))!=IntPtr.Zero) {
      uint found;
      GetWindowThreadProcessId(h,out found);
      if(found!=pid)continue;
      var title=new StringBuilder(512);
      GetWindowText(h,title,512);
      if(title.ToString().StartsWith(folder,StringComparison.OrdinalIgnoreCase))return h;
    }
    return IntPtr.Zero;
  }
  public static void Send(IntPtr h,uint msg,int param) {
    IntPtr result;
    if (SendMessageTimeout(h,msg,new IntPtr(param),IntPtr.Zero,2,8000,out result)==IntPtr.Zero)
      throw new InvalidOperationException("Hidden viewer did not respond");
  }
}
'@
}
function Get-EvaDigest([string]$File) { (Get-FileHash -LiteralPath $File).Hash.ToLowerInvariant() }
function Get-EvaSummary([double[]]$Samples) {
    $ordered = @($Samples | Sort-Object)
    [ordered]@{n=$Samples.Count; p50=$ordered[[math]::Ceiling(.5*$Samples.Count)-1]
        p95=$ordered[[math]::Ceiling(.95*$Samples.Count)-1]; samples=$Samples}
}
function Measure-EvaCommand([string]$Image, [string]$Options) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName=$Image
    $start.Arguments=$Options
    $start.WorkingDirectory=$base
    $start.UseShellExecute=$false
    $start.WindowStyle='Hidden'
    $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true
    $start.StandardOutputEncoding=[Text.Encoding]::UTF8
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $child=[Diagnostics.Process]::Start($start)
    try {
        $output=$child.StandardOutput.ReadToEndAsync()
        if (!$child.WaitForExit(30000)) { $child.Kill(); throw 'Native command timed out' }
        $result=$output.GetAwaiter().GetResult().Trim().Replace([string][char]13,'')
        $watch.Stop()
        if ($child.ExitCode -ne 0) { throw "Command failed $result" }
        [pscustomobject]@{ms=[math]::Round($watch.Elapsed.TotalMilliseconds,3); text=$result}
    } finally { $child.Dispose() }
}
function Measure-EvaWindow([string]$Name) {
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $child=Start-Process -FilePath $program -WorkingDirectory $base -WindowStyle Hidden -PassThru -ArgumentList "--folder examples/$Name"
    $h=[IntPtr]::Zero
    try {
        if (!$child.WaitForInputIdle(8000)) { throw 'Viewer startup timed out' }
        do {
            $h=[EvaStartupWindow]::Find($child.Id,$Name)
            if ($h -ne [IntPtr]::Zero) {break}
            if ($child.HasExited -or $watch.Elapsed.TotalSeconds -gt 8) { throw "Viewer did not load $Name" }
            Start-Sleep -Milliseconds 2
        } while ($true)
        [EvaStartupWindow]::Send($h,0,0)
        $open=[math]::Round($watch.Elapsed.TotalMilliseconds,3)
        $child.Refresh()
        $peak=$child.PeakWorkingSet64
        $watch.Restart()
        [EvaStartupWindow]::Send($h,256,116)
        [EvaStartupWindow]::Send($h,0,0)
        [pscustomobject]@{open=$open; refresh=[math]::Round($watch.Elapsed.TotalMilliseconds,3); peak=$peak}
    } finally {
        try {
            if ($h -ne [IntPtr]::Zero -and !$child.HasExited) { [EvaStartupWindow]::Send($h,16,0) }
        } finally {
            if (!$child.WaitForExit(3000)) { $child.Kill() }
            $child.Dispose()
        }
    }
}
$cases = [ordered]@{
    'hello'="Hello, Eva!$([char]10)6 $([char]0xD7) 7 = 42"
    'tail_sum'='5000050000'
    'appointments/quote'='[[0,false,false],[661,false,false],[719,false,false],[720,false,true],[721,false,true],[1439,false,true],[1440,true,true]]'
}
$folder = "bin/startup-$([guid]::NewGuid().ToString('N'))"
$work = Join-Path $base $folder
if (Test-Path -LiteralPath $work) { throw 'Expected a fresh work directory' }
[void][IO.Directory]::CreateDirectory($work)
Push-Location -LiteralPath $base
try {
    $images = @($current)
    if ($Reference) { $images = @($prior, $current) }
    $rows = foreach ($exe in $images) {
        $version = (Measure-EvaCommand $exe '--version').text
        if ($version -notmatch 'EvaScript ([\d.]+) ') { throw 'Unknown compiler' }
        [pscustomobject]@{version=$Matches[1]; compiler=(Get-EvaDigest $exe); cases=[ordered]@{}}
    }
    $rows = @($rows)
    foreach ($name in $cases.Keys) {
        $entry = "examples/$name.eva"
        $inputs = @(foreach ($exe in $images) {
            [pscustomobject]@{build=@(); first=@(); warm=@(); image=''; stamp=''; size=0}
        })
        for ($i=0; $i -le $Rounds; $i++) {
            foreach ($j in 0..($images.Count-1)) {
                $id=if ($i%2) { $images.Count-1-$j } else { $j }
                $record=$inputs[$id]
                $relative="$folder/app-$($name.Replace('/','-'))-$id-$i.exe"
                $exe=Join-Path $base $relative
                $build=Measure-EvaCommand $images[$id] "build $entry -o $relative"
                $first=Measure-EvaCommand $exe ''
                if ($first.text -cne $cases[$name]) { throw "Incorrect result for $entry" }
                $digest=Get-EvaDigest $exe
                if ($i -eq 0) {
                    $record.stamp=$digest
                    $record.size=(Get-Item -LiteralPath $exe).Length
                    $record.image=$exe
                } else {
                    if ($digest -ne $record.stamp) {throw "Unstable bytes for $entry"}
                    $record.build+=$build.ms
                    $record.first+=$first.ms
                    $warm=Measure-EvaCommand $record.image ''
                    if ($warm.text -cne $first.text) { throw "Different result for $entry" }
                    $record.warm+=$warm.ms
                }
            }
        }
        foreach ($id in 0..($images.Count-1)) {
            $record=$inputs[$id]
            $rows[$id].cases[$entry]=[ordered]@{bytes=$record.size; sha256=$record.stamp
                buildMs=(Get-EvaSummary $record.build); firstMs=(Get-EvaSummary $record.first); repeatMs=(Get-EvaSummary $record.warm)}
        }
    }
    $views=[ordered]@{}
    foreach ($name in 'calculator','fluxdrop','appointments','loans') {
        $measurements=@(foreach ($i in 0..$Rounds) {
            $sample=Measure-EvaWindow $name
            if ($i -gt 0) { $sample }
        })
        $views[$name]=[ordered]@{openMs=(Get-EvaSummary $measurements.open)
            refreshMs=(Get-EvaSummary $measurements.refresh); peakBytes=(Get-EvaSummary $measurements.peak)}
    }
    $report=[ordered]@{schema='evascript.startup/v1'; target='windows-x64'; rounds=$Rounds
        compilers=$rows; viewer=(Get-EvaDigest $program); viewerBytes=(Get-Item -LiteralPath $program).Length; views=$views}
    $stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
    try {
        $text=($report|ConvertTo-Json -Depth 12 -Compress)
        $data=[Text.Encoding]::UTF8.GetBytes($text+[char]10)
        $stream.Write($data,0,$data.Length)
    } finally { $stream.Dispose() }
    Write-Output "Verified $Rounds measured rounds and one warmup per case"
} finally {
    Pop-Location
    $location=(Resolve-Path -LiteralPath $work).Path
    if ($location -eq [IO.Path]::GetFullPath($work) -and
        [IO.Path]::GetDirectoryName($location) -eq (Join-Path $base 'bin') -and
        [IO.Path]::GetFileName($location) -match '^startup-[0-9a-f]{32}$' -and
        !((Get-Item -LiteralPath $location).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $location -Recurse -Force
    }
}
