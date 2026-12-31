#requires -Version 7.4
# Called from run.cjs in its freshly created, owner-checked directory.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Compiler,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Pin,
    [Parameter(Mandatory)][string]$LegacyZip,
    [Parameter(Mandatory)][string]$GoalDir,
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Ndk,
    [Parameter(Mandatory)][string]$Jdk,
    [Parameter(Mandatory)][ValidatePattern('^org\.eva\.t[a-f0-9]{24}$')][string]$AppId
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$base=(Get-Location).Path
if((Get-Content -Raw -LiteralPath "$base/.owner") -cne $AppId -or (Get-ChildItem -Force -LiteralPath $base | Measure-Object).Count -ne 1){
    throw 'Expected an empty, owned build area'
}
$current=[IO.Path]::GetFullPath("$PSScriptRoot/../../..")
. "$current/android/tools/Build-Tools.ps1"
$java=$Jdk
$tools="$Sdk/build-tools/36.0.0"
$androidJar="$Sdk/platforms/android-36/android.jar"
$legacy=Join-Path $base 'legacy'
$zipPin='c193477990e9b29f9bf83e0b5f175c494cfc8f378ecab3b51d3e7666c5885e5f'
$oldPin='a8276a9f87dacc92ea8ac5f03f36fbdd8bfd32d74af874c11c26bcf5fc492864'
if((FileDigest $Compiler) -cne $Pin -or (FileDigest $LegacyZip) -cne $zipPin){throw 'Untrusted build input'}
# The published Windows x64 SDK is the only accepted historical input.
$zip=[IO.Compression.ZipFile]::OpenRead($LegacyZip)
try {
    foreach($entry in $zip.Entries){
        $name=$entry.FullName
        if($name -cnotmatch '^(eva\.exe|android/[a-zA-Z0-9_./-]+|examples/ui/(counter|zh-CN)\.eva|examples/pocket/(page|model)\.eva|evaui/ui\.eva)$' -or $name.EndsWith('/')){continue}
        $dest=[IO.Path]::GetFullPath("$legacy/$name")
        if(!$dest.StartsWith("$legacy\",[StringComparison]::Ordinal)){throw 'Bad SDK path'}
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dest,$false)
    }
} finally { $zip.Dispose() }
if((FileDigest "$legacy/eva.exe") -cne $oldPin){throw 'Historical compiler changed'}
function New-PocketBuild([string]$Tree,[string]$Exe,[string]$Sha,[string]$Name) {
    $options=@{ProjectRoot=$Tree;Compiler=$Exe;CompilerSha256=$Sha;Sdk=$Sdk;Ndk=$Ndk;Jdk=$Jdk;OutputRoot="$base/$Name"}
    $jni=& "$Tree/android/Test-Host.ps1" @options -Pocket -Native
    $jniReport=Get-Content -LiteralPath $jni.Report -Raw | ConvertFrom-Json -AsHashtable
    if(!$jniReport.passed -or $jniReport.programs.pocket.compiler -cne $Sha){throw 'JNI failed'}
    $argsForProbe=@{}
    if($Name -ceq 'new'){$argsForProbe.ProbeDirectory=$PSScriptRoot}
    $product=& "$Tree/android/Build.ps1" @options @argsForProbe -Source 'examples/pocket/page.eva' -ApplicationId $AppId -Title 'Eva Pocket test'
    $report=Get-Content -LiteralPath $product.Report -Raw|ConvertFrom-Json -AsHashtable
    $source=Get-Content -LiteralPath $product.SourceReport -Raw|ConvertFrom-Json -AsHashtable
    if(!$source.passed -or !$report.passed -or $report.debugKeyRetained -or $source.compiler -cne $Sha -or
        $source.c -cne $jniReport.programs.pocket.generatedC -or $source.c -cne $report.input['eva_native.c'] -or
        $source.header -cne $report.header -or $report.abiVersion -ne 1 -or !$report.apk.zipalign16k -or
        $report.apk.permissions.Count -or $source.apkSha256 -cne (FileDigest $product.Apk)){throw 'Stock build failed audit'}
    $checks=0
    foreach($row in $jniReport.checks.Values){if(!$row.passed){throw 'Host test failed'};$checks+=$row.checks}
    [ordered]@{tree=$Tree;run=$product.RunDirectory;jni=(Split-Path -Parent $jni.Report);meta=$report
        info=[ordered]@{compiler=$Sha;version=$source.version;inputs=$source.files;header=$source.header;nativeC=$source.c
            engine=$report.host['host/Engine.java'];storage=$report.host['host/CheckpointFile.java']
            dex=$report.dex;jniChecks=$checks;ndk=$report.ndk;abi=$report.abiVersion;so=$report.native}}
}
$old=New-PocketBuild $legacy "$legacy/eva.exe" $oldPin 'old'
$new=New-PocketBuild $current $Compiler $Pin 'new'

# Reuse HostChecks in separate Windows processes with the same synthetic store.
function Invoke-ColdProcess($Build,[string]$Action,[string]$Store) {
    $jniDir=$Build.jni
    $output=& "$Jdk/bin/java.exe" -Xcheck:jni -ea '-Dfile.encoding=UTF-8' "-Djava.library.path=$jniDir/pocket" -cp "$jniDir/classes" org.evascript.nativeui.HostChecks $Action $Store
    if($LASTEXITCODE){throw 'Cold JNI process failed'}
    $proof=$output|ConvertFrom-Json
    if(!$proof.passed -or $proof.test -cne $Action){throw 'Cold JNI result failed'}
    $proof.checks
}
function Test-SaveReader($Writer,$Reader,[string]$Store) {
    $a=Invoke-ColdProcess $Writer 'add' $Store
    $path="$Store/private/eva-checkpoint.bin"
    $digest=FileDigest $path
    $size=(Get-Item -LiteralPath $path).Length
    $b=Invoke-ColdProcess $Reader 'restart' $Store
    [ordered]@{writer=$a;reader=$b;sha256=$digest;bytes=$size}
}
$forward=Test-SaveReader $old $new "$base/forward"
$back=Test-SaveReader $new $old "$base/reverse"

# Normal debug builds intentionally discard their per-build signing key. Keep
# all payloads identical except the *test* versions and sign in one session.
$run=Join-Path $base 'pair'
$scratch=Join-Path $run 'stage'
$keyFile=Join-Path $scratch 'ephemeral.p12'
[void][IO.Directory]::CreateDirectory("$run/logs")
[void][IO.Directory]::CreateDirectory($scratch)
function New-UpgradeApk($Build,[string]$Name,[int]$Code) {
    $stage="$($Build.run)/stage"
    $file="$scratch/$Name-unsigned.apk"
    RunTool "$tools/aapt2.exe" @('link','-I',$androidJar,'--manifest',"$stage/AndroidManifest.xml",
        '--replace-version','--version-code',[string]$Code,'--version-name',"test-$Code",'-o',$file,"$stage/res.zip")
    $z=[IO.Compression.ZipFile]::Open($file,[IO.Compression.ZipArchiveMode]::Update)
    try {
        AddNativeAsset $z 'classes.dex' "$stage/dex/classes.dex"
        AddNativeAsset $z 'assets/EvaScript-LICENSE.txt' "$($Build.tree)/android/LICENSE"
        foreach($abi in 'arm64-v8a','x86_64'){AddNativeAsset $z "lib/$abi/libeva_ui.so" "$stage/lib/$abi/libeva_ui.so"}
    } finally { $z.Dispose() }
    $apk="$run/$Name.apk"
    $signed=SignLocalApk $file $apk $Name $AppId
    $badge=Get-Content -LiteralPath "$run/logs/$Name-package.txt" -First 1
    if(!$badge.Contains("versionCode='$Code'") -or !$badge.Contains("versionName='test-$Code'")){throw 'Incorrect version'}
    $z=[IO.Compression.ZipFile]::OpenRead($apk)
    try {
        $expected=$Build.meta.runtime
        $seen=@{}
        foreach($entry in $z.Entries){
            $n=$entry.FullName
            if($n.StartsWith('META-INF/')){continue}
            if(!$expected.Contains($n) -or $seen.ContainsKey($n)){throw 'Unexpected test package entry'}
            $seen[$n]=$true
            if($n -ceq 'AndroidManifest.xml'){continue}
            $s=$entry.Open()
            try{$sha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($s)).ToLowerInvariant()}finally{$s.Dispose()}
            if($sha -cne $expected[$n]){throw 'Test package runtime differs'}
        }
        if($seen.Count -ne $expected.Count){throw 'Missing package entry'}
    } finally { $z.Dispose() }
    $Build.info.code=$Code
    $Build.info.apk=$signed.sha256
    $signed
}
try {
    RunTool "$java/bin/keytool.exe" @('-genkeypair','-keystore',$keyFile,'-storetype','PKCS12','-alias','eva-local',
        '-keyalg','RSA','-keysize','2048','-validity','2','-storepass','android','-keypass','android',
        '-dname','CN=EvaScript disposable compatibility test','-noprompt')
    $first=New-UpgradeApk $old 'old' 40000
    $second=New-UpgradeApk $new 'new' 50000
    $bundle="$scratch/probe-input.apk"
    [IO.File]::Copy("$($new.run)/stage/probe/probe-unsigned.apk",$bundle,$false)
    $z=[IO.Compression.ZipFile]::Open($bundle,[IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach($abi in 'arm64-v8a','x86_64'){
            AddNativeAsset $z "lib/$abi/libevagoal.so" "$GoalDir/$abi.so"
        }
    } finally { $z.Dispose() }
    $probe=SignLocalApk $bundle "$run/probe.apk" 'probe' "$AppId.test"
    if($first.signer -cne $second.signer -or $first.signer -cne $probe.signer){throw 'Test signer mismatch'}
} finally {
    if(Test-Path -LiteralPath $keyFile){
        $entry=Get-Item -LiteralPath $keyFile -Force
        if($entry.LinkType -or $entry.FullName -cne $keyFile){throw 'Unexpected test key path'}
        Remove-Item -LiteralPath $entry.FullName
    }
}
if((Test-Path -LiteralPath $keyFile) -or (FileDigest $Compiler) -cne $Pin){throw 'Key retained or input changed'}
[ordered]@{legacySdk=$zipPin;old=$old.info;new=$new.info;forward=$forward;reverse=$back;probe=$probe.sha256
    oneTimeSigner=$true;v2=$true;v3=$true;zipalign16k=$true;permissions=0;runtimeMatch=$true} | ConvertTo-Json -Depth 12 -Compress
