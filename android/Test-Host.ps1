#requires -Version 7.4
[CmdletBinding()]
param(
    [string]$ProjectRoot=(Split-Path -Parent $PSScriptRoot),
    [string]$Compiler=(Join-Path (Split-Path -Parent $PSScriptRoot) 'eva.exe'),
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CompilerSha256,
    [string]$Jdk=$env:JAVA_HOME,[string]$Sdk=$env:ANDROID_SDK_ROOT,[string]$Ndk=$env:ANDROID_NDK_HOME,
    [string]$OutputRoot=(Join-Path (Get-Location).Path 'out'),
    [switch]$Native,[switch]$Pocket,[string]$LegacyCompiler
)
# Desktop-only checks. No emulator, Gradle, package installation or key creation.
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
. "$PSScriptRoot/tools/Build-Tools.ps1"
if(!$Jdk){throw 'Provide -Jdk or JAVA_HOME (JDK 17).'}
if(!$Sdk){$Sdk=$env:ANDROID_HOME}
if(!$Ndk){$Ndk="$Sdk/ndk/27.0.12077973"}
$java=(Get-Item -LiteralPath $Jdk).FullName
$base=[IO.Path]::GetFullPath($OutputRoot,(Get-Location).Path)
$run=Join-Path $base ('host-'+[guid]::NewGuid().ToString('N').Substring(0,12))
if(Test-Path -LiteralPath $run){throw 'Output collision'}
foreach($d in 'logs','classes','tmp'){[void][IO.Directory]::CreateDirectory("$run/$d")}
$prior=@($env:TEMP,$env:TMP)
$env:TEMP=$env:TMP="$run/tmp"
$report=[ordered]@{passed=$false;started=Get-Date -Format o;deviceStarted=$false;java=@{};programs=[ordered]@{};checks=[ordered]@{}}
function Invoke-HostCheck([string]$Case,[string]$Dir) {
    $proof="$run/logs/$Case.json"
    RunTool "$java/bin/java.exe" @('-Xcheck:jni','-ea','-Dfile.encoding=UTF-8',"-Djava.library.path=$Dir",
        '-cp',"$run/classes",'org.evascript.nativeui.HostChecks',$Case,$Dir) $proof
    $r=Get-Content -LiteralPath $proof -Raw|ConvertFrom-Json -AsHashtable
    if(!$r.passed -or $r.test -cne $Case -or $r.checks -lt 1){throw "Failed $Case"}
    $report.checks[$Case]=$r
}
function Test-NativeProgram([string]$Mode,[string]$Root,[string]$Entry,[string]$Exe,[string[]]$Cases) {
    $p=@{Compiler=$Exe;OutputRoot=$run;ProjectRoot=$Root;Source=$Entry;ApplicationId="org.evascript.test.$Mode";Title=$Mode;GenerateOnly=$true}
    if($CompilerSha256 -and $Mode -ne 'legacy'){$p.CompilerSha256=$CompilerSha256}
    $build=& "$PSScriptRoot/Build.ps1" @p
    $src=Get-Content -LiteralPath $build.Report -Raw|ConvertFrom-Json -AsHashtable
    $expected=if($Mode -eq 'legacy'){'3.3'}else{'3.4'}
    if($src.profile -ne $expected){throw "Wrong compiler for $Mode. Expected Android $expected."}
    $dir="$run/$Mode"
    [void][IO.Directory]::CreateDirectory($dir)
    $opts=$flags
    if($Mode -eq 'legacy'){$opts+='-DEVA_ANDROID_ABI33=1'}
    RunTool $clang ($opts+@("$PSScriptRoot/native/bridge.c",'-o',"$dir/bridge.obj"))
    RunTool $clang ($opts+@("$($build.NativeDir)/eva_native.c",'-o',"$dir/program.obj"))
    RunTool "$vc/bin/Hostx64/x64/link.exe" @('/NOLOGO','/DLL','/MACHINE:X64',"/LIBPATH:$vc/lib/x64",
        "/LIBPATH:$lib/um/x64","/LIBPATH:$lib/ucrt/x64","/OUT:$dir/eva_ui.dll","$dir/bridge.obj","$dir/program.obj",'kernel32.lib')
    $report.programs[$Mode]=[ordered]@{compiler=$src.compiler;source=$src.files;generatedC=$src.c;header=$src.header
        profile=$src.profile;dll=FileDigest "$dir/eva_ui.dll";entry=$Entry}
    foreach($case in $Cases){Invoke-HostCheck $case $dir}
}
try {
    $files=@('host/Engine.java','host/EventClock.java','host/Viewport.java','host/WireText.java',
        'host/Checkpoints.java','host/CheckpointFile.java','tests/HostChecks.java')
    foreach($file in $files){$report.java[$file]=FileDigest "$PSScriptRoot/$file"}
    RunTool "$java/bin/javac.exe" (@('-encoding','UTF-8','--release','8','-d',"$run/classes")+
        @($files|ForEach-Object {"$PSScriptRoot/$_"}))
    Invoke-HostCheck 'files' $run
    if($Native -or $Pocket -or $LegacyCompiler) {
        $clang=(Get-Item -LiteralPath "$Ndk/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe").FullName
        $locator="${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
        if(!(Test-Path -LiteralPath $locator)){throw 'Windows JNI tests also require Visual Studio C++ Build Tools and the Windows SDK.'}
        $vs=& $locator -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if(!$vs){throw 'No local x64 C++ build tools.'}
        $vc=(Get-ChildItem "$vs/VC/Tools/MSVC" -Directory|Sort-Object Name -Descending|Select-Object -First 1).FullName
        $kits="${env:ProgramFiles(x86)}\Windows Kits\10"
        $ver=(Get-ChildItem "$kits/Include" -Directory|Sort-Object Name -Descending|Select-Object -First 1).Name
        $inc="$kits/Include/$ver";$lib="$kits/Lib/$ver"
        $flags=@('--target=x86_64-pc-windows-msvc','-fms-compatibility','-fms-runtime-lib=dll',
            "-I$vc/include","-I$inc/ucrt","-I$inc/shared","-I$inc/um","-I$java/include","-I$java/include/win32",
            "-I$PSScriptRoot/native",'-std=c11','-O2','-c')
        $report.bridge=FileDigest "$PSScriptRoot/native/bridge.c"
        if($Native){
            Test-NativeProgram 'input' $PSScriptRoot 'tests/input.eva' $Compiler @('input')
            Test-NativeProgram 'counter' $ProjectRoot 'examples/ui/counter.eva' $Compiler @('counter')
        }
        if($Pocket){
            Test-NativeProgram 'pocket' $ProjectRoot 'examples/pocket/page.eva' $Compiler @('draft','add','restart','empty','damage')
        }
        if($LegacyCompiler){Test-NativeProgram 'legacy' $ProjectRoot 'examples/ui/counter.eva' $LegacyCompiler @('legacy')}
    }
    $report.passed=$true
} catch {
    $report.error=$_.Exception.Message
    throw
} finally {
    $env:TEMP,$env:TMP=$prior
    $report.finished=Get-Date -Format o
    SaveNativeJson "$run/host.json" $report
}
[pscustomobject]@{Passed=$true;Report="$run/host.json";Checks=$report.checks}
