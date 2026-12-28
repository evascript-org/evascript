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
$missing=$details
# inspect reports every path relative to the entry of that scan, including
# imports made two directories below it. Exercise a second upward scan too.
$params.ProjectRoot="$new/nested"
$params.Source='app/site/page.eva'
$modules=[ordered]@{
    'app/site/page.eva'=@'
(import "./widgets/form.eva" :as form)
(fn view [n] {:title "Nested" :width 240 :height 100 :body (form/body)})
(fn update [n event] n)
(fn bind [n] {:nodes {}})
{:state 0 :view view :bind bind :update update}
'@
    'app/site/widgets/form.eva'=@'
(import "../../../shared/title.eva" :as msg)
(fn body [] {:kind :text :id "value" :text (msg/title) :size 18})
(export body)
'@
    'shared/title.eva'=@'
(import "./labels/number.eva" :as label)
(fn title [] (label/value))
(export title)
'@
    'shared/labels/number.eva'=@'
(import "../../constants.eva" :as constants)
(fn value [] constants/message)
(export value)
'@
    'constants.eva'="(def message ""nested"")`n(export message)"
}
foreach($rel in $modules.Keys){
    $target=Join-Path $params.ProjectRoot $rel
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    [IO.File]::WriteAllText($target,$modules[$rel])
}
$decoy=Join-Path $params.ProjectRoot 'app/shared/title.eva'
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($decoy))
[IO.File]::WriteAllText($decoy,'(invalid decoy')
$nested=& $build @params
$info=Get-Content -LiteralPath $nested.Report -Raw|ConvertFrom-Json -AsHashtable
if(!$info.passed -or $info.files.Count -ne $modules.Count){throw 'Unexpected nested source closure'}
foreach($rel in $modules.Keys){
    if($info.files[$rel] -ne (FileDigest "$($params.ProjectRoot)/$rel")){throw "Nested input mismatch $rel"}
}
if(Test-Path -LiteralPath "$($nested.RunDirectory)/source/app/shared/title.eva"){throw 'Unrelated file copied'}
$child="$($params.ProjectRoot)/app/site/widgets/form.eva"
[IO.File]::WriteAllText($child,$modules['app/site/widgets/form.eva'].Replace('shared/title.eva','shared/missing.eva'))
$details=''
try{& $build @params|Out-Null}catch{$details=$_.Exception.Message}
if($details -notmatch 'shared/missing\.eva' -or $details -notmatch 'widgets/form\.eva\(1,9\)'){
    throw "Expected a located nested dependency diagnostic, got $details"
}
[IO.File]::WriteAllText($child,$modules['app/site/widgets/form.eva'].Replace('../../../shared','../../../../outside'))
$outside=''
try{& $build @params|Out-Null}catch{$outside=$_.Exception.Message}
if($outside -notmatch 'outside project' -or $outside -notmatch 'widgets/form\.eva\(1,9\)'){
    throw "Expected a located nested bounds diagnostic, got $outside"
}
if(@(Get-ChildItem -LiteralPath $new -Recurse -Filter '*.p12').Count){throw 'Debug signing key retained'}
[pscustomobject]@{Passed=$true;WrongCompilerRejected=$true;MissingModule=$missing;Result=$result
    NestedReport=$nested.Report;NestedFiles=$info.files.Count;NestedMissing=$details;NestedOutside=$outside}
