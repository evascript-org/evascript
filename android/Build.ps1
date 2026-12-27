#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Source,
    [string]$ProjectRoot=(Get-Location).Path,
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$')][string]$ApplicationId,
    [Parameter(Mandatory)][ValidateLength(1,90)][string]$Title,
    [string]$Compiler=(Join-Path (Split-Path -Parent $PSScriptRoot) 'eva.exe'),
    [ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$CompilerSha256,
    [ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$ExpectedC,
    [string]$OutputRoot=(Join-Path (Get-Location).Path 'out'),
    [string]$Sdk=$env:ANDROID_SDK_ROOT,[string]$Jdk=$env:JAVA_HOME,[string]$Ndk=$env:ANDROID_NDK_HOME,
    [switch]$GenerateOnly,
    [string]$ProbeDirectory
)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/tools/Build-Tools.ps1"
. "$PSScriptRoot/tools/Source.ps1"
$project=(Get-Item -LiteralPath $ProjectRoot).FullName
if(!(Test-Path -LiteralPath $project -PathType Container)){throw "Invalid project root $project"}
if(!(Test-Path -LiteralPath $Compiler -PathType Leaf)){throw 'Specify -Compiler with a trusted local eva.exe supporting build --android.'}
$exe=(Get-Item -LiteralPath $Compiler).FullName
$pin=FileDigest $exe
if($CompilerSha256 -and $pin -ne $CompilerSha256){throw 'eva.exe SHA-256 mismatch. No compiler was started.'}
$entry=Resolve-EvaModule $project $Source '-Source'
$base=[IO.Path]::GetFullPath($OutputRoot,(Get-Location).Path)
$token=[guid]::NewGuid().ToString('N').Substring(0,12)
$stage=Join-Path $base "$ApplicationId-source-$token"
if(Test-Path -LiteralPath $stage){throw "Output collision $stage"}
[void](New-Item -ItemType Directory -Path $stage)
foreach($d in 'compiler','source','logs','tmp'){[void][IO.Directory]::CreateDirectory("$stage/$d")}
$isolated=Join-Path $stage 'compiler\eva.exe'
$meta=[ordered]@{schema='eva.android.build/v1';passed=$false;started=(Get-Date -Format o);appId=$ApplicationId;entry=$entry
    compiler=$pin;pinSupplied=[bool]$CompilerSha256;generateOnly=[bool]$GenerateOnly;phase='compiler'}
try {
    [IO.File]::Copy($exe,$isolated,$false)
    if((FileDigest $isolated) -ne $pin){throw 'Compiler changed while copying'}
    $meta.version=(Invoke-EvaTool $stage @('--version')).Trim()
    $meta.phase='imports'
    $meta.files=Copy-EvaClosure $entry
    $meta.phase='android-c'
    $generated="$stage/generated"
    $argsList=@('build','--android',$entry,'-o','../generated')
    $meta.command=$argsList
    $log=Invoke-EvaTool "$stage/source" $argsList
    [IO.File]::WriteAllText("$stage/logs/android.txt",$log)
    if((Get-ChildItem -LiteralPath $generated -Force|Sort-Object Name|ForEach-Object Name) -join ',' -cne 'eva_native.c,eva_native.h'){
        throw 'Expected only eva_native.c and eva_native.h in a new Android output directory'
    }
    $meta.c=FileDigest "$generated/eva_native.c"
    $meta.header=FileDigest "$generated/eva_native.h"
    if($meta.header -ne (FileDigest "$PSScriptRoot/native/eva_native.h")){throw 'Android ABI header differs from this host'}
    if($ExpectedC -and $ExpectedC -ne $meta.c){throw 'Generated C SHA-256 mismatch'}
    if((FileDigest $isolated) -ne $pin){throw 'Compiler changed during build'}
    foreach($f in $meta.files.Keys){
        if((FileDigest "$stage/source/$f") -ne $meta.files[$f]){throw "Source changed during build $f"}
    }
    if(!$GenerateOnly){
        $meta.phase='apk'
        $params=@{NativeDir=$generated;ApplicationId=$ApplicationId;Title=$Title;Sdk=$Sdk;Jdk=$Jdk;Ndk=$Ndk;ExpectedC=$meta.c;OutputRoot=$stage}
        if($ProbeDirectory){$params['ProbeDirectory']=$ProbeDirectory}
        $result=& "$PSScriptRoot/Build-Native.ps1" @params
        $meta.report=[IO.Path]::GetRelativePath($stage,$result.Report).Replace('\','/')
        $meta.reportSha256=FileDigest $result.Report
        $meta.apk=[IO.Path]::GetRelativePath($stage,$result.Apk).Replace('\','/')
        $meta.apkSha256=$result.Sha256
    }
    $meta.phase='complete';$meta.passed=$true
} catch {
    $meta.error=$_.Exception.Message;throw
} finally {
    $meta.finished=Get-Date -Format o
    SaveNativeJson "$stage/source.json" $meta
    if(Test-Path -LiteralPath $isolated -PathType Leaf){
        $copy=Get-Item -LiteralPath $isolated
        if(!$copy.LinkType -and $copy.FullName -ceq $isolated){Remove-Item -LiteralPath $copy.FullName}
    }
}
if($GenerateOnly){
    [pscustomobject]@{RunDirectory=$stage;NativeDir=$generated;Report="$stage\source.json";Sha256=$meta.c}
}else{
    $result|Add-Member -NotePropertyName SourceReport -NotePropertyValue "$stage\source.json" -PassThru
}
