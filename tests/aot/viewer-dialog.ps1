param([string] $Program = "EvaView.exe")
$ErrorActionPreference = 'Stop'
# Exercise a private viewer window and its owned native folder picker.
# Do not move the mouse, change focus manually or send system-wide keys.
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EvaPickerTest {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetWindowText(IntPtr window, StringBuilder title, int count);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, [Out] int[] rect);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    public static string Title(IntPtr window) {
        var value = new StringBuilder(500);
        GetWindowText(window,value,value.Capacity);
        return value.ToString();
    }
    public static IntPtr Find(int pid, string name, IntPtr owner) {
        IntPtr w=IntPtr.Zero;
        while((w=FindWindowEx(IntPtr.Zero,w,name,null))!=IntPtr.Zero) {
            uint p;
            GetWindowThreadProcessId(w,out p);
            if(p==pid && GetWindow(w,4)==owner) return w;
        }
        return IntPtr.Zero;
    }
    public static void Click(IntPtr window, int x, int y) {
        int[] r=new int[4];
        if(!GetClientRect(window,r)) throw new Exception("No private test window");
        IntPtr point=(IntPtr)((r[2]*x/1280)|((r[3]*y/832)<<16));
        PostMessage(window,513,(IntPtr)1,point);
        PostMessage(window,514,IntPtr.Zero,point);
    }
}
'@
function Wait-ViewerCondition([scriptblock] $Test, [string] $Failure) {
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do {
        $value = & $Test
        if ($value -and ($value -isnot [IntPtr] -or $value -ne [IntPtr]::Zero)) { return $value }
        if ($viewer.HasExited) { throw "Viewer exited with code $($viewer.ExitCode) during $Failure" }
        Start-Sleep -Milliseconds 80
    } while ($timer.Elapsed.TotalSeconds -lt 10)
    throw $Failure
}
$viewer = Start-Process -FilePath (Resolve-Path -LiteralPath $Program).Path -ArgumentList 'examples\viewer\viewer.eva' -WindowStyle Hidden -PassThru
$window = [IntPtr]::Zero
$picker = [IntPtr]::Zero
try {
    $window = Wait-ViewerCondition { [EvaPickerTest]::Find($viewer.Id, 'EvaScript.EvaView.2.2', 0) } 'No viewer window'
    $before = Wait-ViewerCondition { $name=[EvaPickerTest]::Title($window); if ($name -like "viewer.eva*") {$name} } 'Missing input title'
    foreach ($action in 2,1) {
        [EvaPickerTest]::Click($window, 1206, 34)
        $picker = Wait-ViewerCondition { [EvaPickerTest]::Find($viewer.Id,'#32770',$window) } 'No owned picker'
        $ok = Wait-ViewerCondition { [EvaPickerTest]::GetDlgItem($picker,1) } 'Missing confirm control'
        $title = Wait-ViewerCondition { $name=[EvaPickerTest]::Title($picker); if ($name -like '*EvaView*') {$name} } 'Unexpected picker'
        Write-Output "Dialog $title"
        Start-Sleep -Milliseconds 350
        if ($action -eq 2) {
            [void][EvaPickerTest]::PostMessage($picker,16,0,0)
        } else {
            [void][EvaPickerTest]::PostMessage($ok,245,0,0)
        }
        [void](Wait-ViewerCondition { ![EvaPickerTest]::IsWindow($picker) } 'Picker did not close')
        $picker = [IntPtr]::Zero
        if ($action -eq 2) {
            if ([EvaPickerTest]::Title($window) -ne $before) { throw 'Cancel changed the file' }
        } else {
            Wait-ViewerCondition { $name=[EvaPickerTest]::Title($window); if ($name -like "viewer*EvaView 2.2*") {$name} } 'Confirmation did not open the selected directory'
        }
    }
    Write-Output 'Native picker cancel and confirmation passed'
} finally {
    if ($picker -and [EvaPickerTest]::IsWindow($picker)) { [void][EvaPickerTest]::PostMessage($picker,16,0,0) }
    if ($window -and [EvaPickerTest]::IsWindow($window)) { [void][EvaPickerTest]::PostMessage($window,16,0,0) }
    if (!$viewer.WaitForExit(3000)) { $viewer.Kill() }
    $viewer.Dispose()
}
