#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$NativeDir,
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$')][string]$ApplicationId,
    [Parameter(Mandatory)][ValidateLength(1,90)][string]$Title,
    [string]$OutputRoot=(Join-Path (Get-Location).Path 'out'),
    [string]$Sdk=$env:ANDROID_SDK_ROOT,[string]$Jdk=$env:JAVA_HOME,[string]$Ndk=$env:ANDROID_NDK_HOME,
    [string[]]$AdditionalInputs=@(),
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedC,
    [switch]$Fixture,
    [string]$ProbeDirectory
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$hostDir=$PSScriptRoot
. "$hostDir/tools/Build-Tools.ps1"
if($ApplicationId -cne $ApplicationId.ToLowerInvariant() -or $ApplicationId -in 'org.evascript.evalife','org.evascript.counter','org.evascript.calculator','org.evascript.minute','org.evascript.replay32.rc04','org.evascript.replay32.r041'){throw 'Choose a new lowercase native application ID'}
if($Title -match '[\x00-\x1f]' -or $Title -match '^[@?]'){throw 'Invalid application title'}
if(!$Sdk){$Sdk=$env:ANDROID_HOME}
if(!$Sdk){throw 'Use -Sdk or set ANDROID_SDK_ROOT / ANDROID_HOME to your local Android SDK.'}
if(!$Jdk){throw 'Use -Jdk or set JAVA_HOME to your JDK 17 folder.'}
if(!$Ndk){$Ndk="$Sdk/ndk/27.0.12077973"}
foreach($path in @("$Jdk/bin/javac.exe","$Jdk/bin/keytool.exe","$Jdk/bin/java.exe","$Sdk/platforms/android-36/android.jar",
    "$Sdk/build-tools/36.0.0/aapt2.exe","$Sdk/build-tools/36.0.0/zipalign.exe","$Sdk/build-tools/36.0.0/lib/d8.jar",
    "$Sdk/build-tools/36.0.0/lib/apksigner.jar","$Ndk/source.properties","$Ndk/toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe")){
    if(!(Test-Path -LiteralPath $path -PathType Leaf)){throw "Missing local Android build tool or SDK component: $path"}
}
$java=(Get-Item -LiteralPath $Jdk).FullName
$platform=(Get-Item -LiteralPath "$Ndk/toolchains/llvm/prebuilt/windows-x86_64").FullName
$tools=(Get-Item -LiteralPath "$Sdk/build-tools/36.0.0").FullName
$androidJar=(Get-Item -LiteralPath "$Sdk/platforms/android-36/android.jar").FullName
$native=(Get-Item -LiteralPath $NativeDir).FullName
$hostHeader=FileDigest "$hostDir/native/eva_native.h"
$inputs=[ordered]@{}
foreach($file in (@('eva_native.c')+$AdditionalInputs)){
    if($inputs.Contains($file) -or $file -ieq 'eva_native.h'){throw "Duplicate input $file"}
    $inputs[$file]=FileDigest (SelectNativeInput $file)
}
if($ExpectedC -and $ExpectedC -ne $inputs['eva_native.c']){throw 'Compiler C SHA-256 mismatch'}
$headerPath=if(Test-Path -LiteralPath "$native/eva_native.h"){
    SelectNativeInput 'eva_native.h'
} elseif($Fixture){"$hostDir/native/eva_native.h"} else{throw 'Missing eva_native.h in compiler output'}
$header=FileDigest $headerPath
$profileVersion=Get-EvaAbiProfile $hostHeader $header
if($Fixture -and $ApplicationId -notlike '*.fixture'){throw 'A synthetic build requires a .fixture package ID'}
$base=[IO.Path]::GetFullPath($OutputRoot,(Get-Location).Path)
$token=[guid]::NewGuid().ToString('N').Substring(0,12)
$run=Join-Path $base "$ApplicationId-$token"
if(Test-Path -LiteralPath $run){throw 'Output collision'}
[void](New-Item -ItemType Directory -Path $run)
$run=(Get-Item -LiteralPath $run).FullName
$scratch="$run\stage"
$keyFile="$scratch\local-debug.p12"
$apk="$run\$ApplicationId-debug.apk"
foreach($d in 'stage','stage/native','stage/tmp','logs'){[void][IO.Directory]::CreateDirectory("$run/$d")}
$beforeTmp=$env:TMP;$beforeTemp=$env:TEMP
$env:TMP=$env:TEMP="$scratch/tmp"
$proof=[ordered]@{passed=$false;started=(Get-Date -Format o);runId=$token;fixture=[bool]$Fixture;title=$Title;appId=$ApplicationId
    abiVersion=1;profile=$profileVersion;header=$header;input=$inputs;host=[ordered]@{};native=[ordered]@{};deviceStarted=$false}
try {
    $proof.phase='input'
    $cFiles=@()
    foreach($name in $inputs.Keys){
        $f="$scratch/native/$name"
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $f))
        [IO.File]::Copy((SelectNativeInput $name),$f,$false)
        if((FileDigest $f) -ne $inputs[$name]){throw "Source changed while copying $name"}
        if($name.EndsWith('.c')){$cFiles+=$f}
    }
    [IO.File]::Copy($headerPath,"$scratch/native/eva_native.h",$false)
    if((FileDigest "$scratch/native/eva_native.h") -ne $header){throw 'Header changed while copying'}
    $hostSources=@(Get-ChildItem -LiteralPath $hostDir -File)
    foreach($d in 'host','native','resources','tools'){$hostSources+=@(Get-ChildItem -LiteralPath "$hostDir/$d" -Recurse -File)}
    foreach($f in ($hostSources|Sort-Object FullName)){
        if($f.Extension -in '.c','.h','.java','.xml','.ps1' -or $f.Name -eq 'LICENSE'){
            $proof.host[$f.FullName.Substring($hostDir.Length+1).Replace('\','/')]=FileDigest $f.FullName
        }
    }
    $proof.compiler=FileDigest "$platform/bin/clang.exe"
    $proof.ndk=(@(Get-Content -LiteralPath "$Ndk/source.properties"|Where-Object {$_ -match '^Pkg.Revision'})[0] -split '=')[-1].Trim()
    foreach($abi in 'arm64-v8a','x86_64'){
        $proof.phase=$abi
        $proof.native[$abi]=NewNativeLib $abi
    }
    $proof.phase='java'
    $javaSources=@(Get-ChildItem -LiteralPath "$hostDir/host" -File -Filter '*.java'|Sort-Object FullName|ForEach-Object FullName)
    CompileAndroid $javaSources $scratch
    $proof.dex=FileDigest "$scratch/dex/classes.dex"
    $proof.phase='packaging'
    [xml]$manifest=[IO.File]::ReadAllText("$hostDir/AndroidManifest.xml")
    $manifest.DocumentElement.SetAttribute('package',$ApplicationId)
    [void]$manifest.manifest.application.SetAttribute('label','http://schemas.android.com/apk/res/android',$Title)
    $manifest.Save("$scratch/AndroidManifest.xml")
    # AAPT2 36 on Windows cannot enumerate an absolute --dir containing non-ASCII text.
    Push-Location -LiteralPath $hostDir
    try {
        RunTool "$tools/aapt2.exe" @('compile','--dir','resources','-o',"$scratch/res.zip")
    } finally {
        Pop-Location
    }
    $unsigned="$scratch/app-unsigned.apk"
    RunTool "$tools/aapt2.exe" @('link','-I',$androidJar,'--manifest',"$scratch/AndroidManifest.xml",'-o',$unsigned,"$scratch/res.zip")
    $archive=[IO.Compression.ZipFile]::Open($unsigned,[IO.Compression.ZipArchiveMode]::Update)
    try {
        AddNativeAsset $archive 'classes.dex' "$scratch/dex/classes.dex"
        AddNativeAsset $archive 'assets/EvaScript-LICENSE.txt' "$hostDir/LICENSE"
        foreach($abi in $proof.native.Keys){AddNativeAsset $archive "lib/$abi/libeva_ui.so" "$scratch/lib/$abi/libeva_ui.so"}
    } finally { $archive.Dispose() }
    $proof.phase='sign'
    RunTool "$java/bin/keytool.exe" @('-genkeypair','-keystore',$keyFile,'-storetype','PKCS12','-alias','eva-local','-keyalg','RSA','-keysize','2048',
        '-validity','3650','-storepass','android','-keypass','android','-dname','CN=EvaScript Native Local Debug, O=EvaAndroid','-noprompt')
    $proof.apk=SignLocalApk $unsigned $apk 'app' $ApplicationId
    if($ProbeDirectory) {
        $proof.phase='test-probe'
        $probe=(Get-Item -LiteralPath $ProbeDirectory).FullName
        $probeId="$ApplicationId.test"
        $r="$scratch/probe"
        $sources=@(Get-ChildItem -LiteralPath $probe -File -Filter '*.java'|Sort-Object FullName|ForEach-Object FullName)
        CompileAndroid $sources $r "$scratch/classes"
        $xml=[IO.File]::ReadAllText("$probe/AndroidManifest.xml").Replace('PROBE_ID',$probeId).Replace('APP_ID',$ApplicationId)
        [IO.File]::WriteAllText("$r/AndroidManifest.xml",$xml)
        $qa="$r/probe-unsigned.apk"
        RunTool "$tools/aapt2.exe" @('link','-I',$androidJar,'--manifest',"$r/AndroidManifest.xml",'-o',$qa)
        $z=[IO.Compression.ZipFile]::Open($qa,[IO.Compression.ZipArchiveMode]::Update)
        try {AddNativeAsset $z 'classes.dex' "$r/dex/classes.dex"}finally{$z.Dispose()}
        $proof.probe=SignLocalApk $qa "$run/$probeId.apk" 'test' $probeId
        if($proof.probe.signer -ne $proof.apk.signer){throw 'Mismatching test certificate'}
    }
    $proof.phase='audit'
    $archive=[IO.Compression.ZipFile]::OpenRead($apk)
    try {
        $proof.runtime=[ordered]@{}
        foreach($entry in $archive.Entries){
            $name=$entry.FullName
            if($name.StartsWith('META-INF/')){continue}
            if($name -cnotmatch '^(classes.dex|resources.arsc|AndroidManifest.xml|res/[-\w/]+\.xml|assets/EvaScript-LICENSE\.txt|lib/(arm64-v8a|x86_64)/libeva_ui\.so)$' -or $proof.runtime.Contains($name)){throw "Unexpected APK resource $name"}
            $s=$entry.Open()
            try{$proof.runtime[$name]=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($s)).ToLowerInvariant()}finally{$s.Dispose()}
        }
        if($proof.runtime['classes.dex'] -ne $proof.dex){throw 'Bytecode mismatch'}
        foreach($abi in $proof.native.Keys){
            if($proof.runtime["lib/$abi/libeva_ui.so"] -ne $proof.native[$abi].sha256){throw 'Library mismatch'}
        }
    }finally{$archive.Dispose()}
    $proof.phase='complete'
    $proof.passed=$true
} catch {
    $proof.error=$_.Exception.Message
    throw
} finally {
    try {
        if(Test-Path -LiteralPath $keyFile -PathType Leaf){
            $key=Get-Item -LiteralPath $keyFile
            if($key.LinkType -or $key.FullName -cne $keyFile -or !$keyFile.StartsWith("$run\stage\")){throw 'Unexpected signing path'}
            Remove-Item -LiteralPath $key.FullName
        }
        $proof.debugKeyRetained=Test-Path -LiteralPath $keyFile
        if($proof.debugKeyRetained){$proof.passed=$false;throw 'Debug key retained'}
    } finally {
        $env:TMP=$beforeTmp;$env:TEMP=$beforeTemp
        $proof.finished=Get-Date -Format o
        SaveNativeJson "$run/build.json" $proof
    }
}
[pscustomobject]@{RunDirectory=$run;Apk=$apk;Sha256=$proof.apk.sha256;Report="$run\build.json";Fixture=$proof.fixture}
