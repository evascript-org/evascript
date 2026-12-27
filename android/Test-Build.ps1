#requires -Version 7.4
[CmdletBinding()]
param(
    [string]$ProjectRoot=(Split-Path -Parent $PSScriptRoot),
    [string]$Compiler=(Join-Path (Split-Path -Parent $PSScriptRoot) 'eva.exe'),
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CompilerSha256,
    [string]$Sdk=$env:ANDROID_SDK_ROOT,[string]$Jdk=$env:JAVA_HOME,[string]$Ndk=$env:ANDROID_NDK_HOME,
    [string]$OutputRoot=(Join-Path (Get-Location).Path 'out'),
    [switch]$GenerateOnly
)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/tools/Build-Tools.ps1"
$root=(Get-Item -LiteralPath $ProjectRoot).FullName
$build="$PSScriptRoot/Build.ps1"
$new=Join-Path ([IO.Path]::GetFullPath($OutputRoot,(Get-Location).Path)) ('smoke-'+[guid]::NewGuid().ToString('N').Substring(0,12))
[void](New-Item -ItemType Directory -Path $new)
$entry='examples/ui/counter.eva'
$params=@{Compiler=$Compiler;OutputRoot=$new;ProjectRoot=$root;Source=$entry;ApplicationId='org.evascript.demo.counter';Title='原生计数器'
    Sdk=$Sdk;Jdk=$Jdk;Ndk=$Ndk;GenerateOnly=$GenerateOnly}
if($CompilerSha256){$params['CompilerSha256']=$CompilerSha256}
$result=& $build @params
if(!$GenerateOnly){
    $report=Get-Content -LiteralPath $result.Report -Raw|ConvertFrom-Json -AsHashtable
    if(!$report.passed -or $report.debugKeyRetained -or $report.apk.permissions.Count -or $report.native.Count -ne 2 -or
       $report.apk.sha256 -ne (FileDigest $result.Apk) -or !$report.apk.zipalign16k){throw 'APK check failed'}
    $meta=$result.SourceReport
}else{$meta=$result.Report}
$source=Get-Content -LiteralPath $meta -Raw|ConvertFrom-Json -AsHashtable
if(!$source.passed -or $source.files.Count -ne 3){throw 'Unexpected counter source closure'}
foreach($rel in $entry,'examples/ui/zh-CN.eva','evaui/ui.eva'){
    if($source.files[$rel] -ne (FileDigest "$root/$rel")){throw "Unexpected source hash $rel"}
}
$params.GenerateOnly=$true
$params.CompilerSha256='0'*64
$details=''
try{& $build @params|Out-Null}catch{$details=$_.Exception.Message}
if($details -notmatch 'eva.exe SHA-256 mismatch'){throw "Expected compiler rejection, got $details"}
$params.CompilerSha256=$source.compiler
$params.ProjectRoot="$new/incomplete"
foreach($rel in $entry,'evaui/ui.eva'){
    $target=Join-Path $params.ProjectRoot $rel
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    [IO.File]::Copy("$root/$rel",$target,$false)
}
$details=''
try{& $build @params|Out-Null}catch{$details=$_.Exception.Message}
if($details -notmatch 'zh-CN.eva'){throw "Expected missing module name, got $details"}
if(@(Get-ChildItem -LiteralPath $new -Recurse -Filter '*.p12').Count){throw 'Debug signing key retained'}
[pscustomobject]@{Passed=$true;WrongCompilerRejected=$true;MissingModule=$details;Result=$result}
