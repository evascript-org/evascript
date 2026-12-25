# A private hidden HWND receives all input. No global keyboard or mouse events.
[CmdletBinding()]
param([string]$Program = "EvaView.exe")
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EvaIndexWindow {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  static extern int GetWindowText(IntPtr h, StringBuilder title, int capacity);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  public static IntPtr Find(int pid) {
    IntPtr h=IntPtr.Zero;
    while((h=FindWindowEx(IntPtr.Zero,h,"EvaScript.EvaView.2.1",null))!=IntPtr.Zero) {
      uint found;
      GetWindowThreadProcessId(h,out found);
      if(found==pid) return h;
    }
    return IntPtr.Zero;
  }
  public static string Caption(IntPtr h) {
    var text=new StringBuilder(512);
    GetWindowText(h,text,512);
    return text.ToString();
  }
}
'@
function Wait-EvaIndexWindow([scriptblock]$Predicate,[string]$Label) {
    $timer=[Diagnostics.Stopwatch]::StartNew()
    while($timer.Elapsed.TotalSeconds -lt 8) {
        if ($instance.HasExited) {throw "Window exited during $Label"}
        if (& $Predicate) {return}
        Start-Sleep -Milliseconds 35
    }
    throw "Timed out during $Label"
}
$exe=(Resolve-Path -LiteralPath $Program).Path
$work=Join-Path ([IO.Path]::GetTempPath()) ("EvaGraph-"+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($work)
$path=Join-Path $work 'main.eva'
$lib=Join-Path $work 'lib.eva'
$window=[IntPtr]::Zero
$instance=$null
try {
    [IO.File]::WriteAllText($path,'(fn go [] 1) (go)')
    $instance=Start-Process -FilePath $exe -WorkingDirectory $work -WindowStyle Hidden -PassThru -ArgumentList '--folder . --graph calls --focus main.eva::go'
    Wait-EvaIndexWindow { [EvaIndexWindow]::Find($instance.Id) -ne [IntPtr]::Zero } 'open project'
    $window=[EvaIndexWindow]::Find($instance.Id)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -like 'EvaGraph-*' } 'load project'
    $initial=[EvaIndexWindow]::Caption($window)
    # Same length and timestamp. The changed content must invalidate the index.
    $time=[IO.File]::GetLastWriteTimeUtc($path)
    [IO.File]::WriteAllText($path,'(fn go [] 2) (go)')
    [IO.File]::SetLastWriteTimeUtc($path,$time)
    [void][EvaIndexWindow]::PostMessage($window,6,1,0)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -like '*F5*' } 'content change'
    [void][EvaIndexWindow]::PostMessage($window,256,123,0)
    [void][EvaIndexWindow]::PostMessage($window,256,116,0)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -eq $initial } 'block stale navigation and rescan'
    [IO.File]::WriteAllText($lib,'(fn new-name [] 1)')
    [void][EvaIndexWindow]::PostMessage($window,6,1,0)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -like '*F5*' } 'new file'
    [void][EvaIndexWindow]::PostMessage($window,256,116,0)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -eq $initial } 'rescan with added file'
    [void][EvaIndexWindow]::PostMessage($window,256,123,0)
    Wait-EvaIndexWindow { [EvaIndexWindow]::Caption($window) -like 'main.eva*' } 'source navigation after refresh'
    Write-Output 'Modified content, added module, stale navigation and project refresh passed'
}
finally {
    if ($window -ne [IntPtr]::Zero) { [void][EvaIndexWindow]::PostMessage($window,16,0,0) }
    if ($instance) {
        if (-not $instance.WaitForExit(3000)) { $instance.Kill() }
        $instance.Dispose()
    }
    foreach ($file in $path,$lib) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
    }
    if (!(Get-ChildItem -LiteralPath $work -Force)) { [IO.Directory]::Delete($work) }
}
