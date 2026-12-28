# Loaded into a per-invocation scope by Build-Native.ps1.
function FileDigest([string]$Name) { (Get-FileHash -LiteralPath $Name -Algorithm SHA256).Hash.ToLowerInvariant() }
function Get-EvaAbiProfile([string]$HostHeader,[string]$GeneratedHeader) {
    # The 3.4 additions are functions only. Reject unknown headers, and do
    # not link edit/restore/checkpoint against a verified 3.3 source file.
    if($HostHeader -cne '81d972d89f19ef7796daa6d4a1bd751817b108c20f856e46da05caf24987afb8'){
        throw 'Wrong Android host ABI 1 header'
    }
    if($GeneratedHeader -ceq $HostHeader){return '3.4'}
    if($GeneratedHeader -ceq '3bb3f8272a90367f536a9a25e1e5a7d20d2befe2eb1a365d79f232cc9ae52c52'){return '3.3'}
    throw 'Compiler output ABI 1 header differs from known Android interfaces'
}
function SaveNativeJson([string]$Name,$Value){
    [IO.File]::WriteAllText($Name,(ConvertTo-Json -InputObject $Value -Depth 40)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
}
function RunTool([string]$Exe,[string[]]$Values,[string]$Capture=''){
    $lines=@(& $Exe @Values 2>&1|ForEach-Object {[string]$_})
    $rc=$LASTEXITCODE
    if($Capture){[IO.File]::WriteAllLines($Capture,[string[]]$lines)}
    if($lines.Count){[IO.File]::AppendAllLines("$run/logs/build.log",[string[]]$lines)}
    if($rc){throw "$([IO.Path]::GetFileName($Exe)) failed ($rc) $($lines -join [Environment]::NewLine)"}
}
function SelectNativeInput([string]$Name){
    if($Name -cnotmatch '^[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*\.[ch]$'){throw "Invalid native input path: $Name"}
    $base=$native
    foreach($s in $Name.Split('/')){
        $p=Get-Item -LiteralPath (Join-Path $base $s)
        if($p.LinkType){throw "Linked input: $Name"}
        $base=$p.FullName
    }
    if($p.PSIsContainer -or !$p.FullName.StartsWith($native+[IO.Path]::DirectorySeparatorChar)){throw 'Source escaped its directory'}
    $p.FullName
}
function NewNativeLib([string]$Abi){
    $cpu=if($Abi -ceq 'arm64-v8a'){'aarch64'}else{'x86_64'}
    $folder="$scratch/lib/$Abi"
    [void][IO.Directory]::CreateDirectory($folder)
    $so="$folder/libeva_ui.so"
    $flags=@("--target=$cpu-linux-android26","--sysroot=$platform/sysroot",'-std=c11','-O2','-fPIC','-fvisibility=hidden','-fstack-protector-strong',
        '-ffunction-sections','-fdata-sections','-fno-ident','-shared',"-I$scratch/native","-I$hostDir/native",
        '-Wl,--no-undefined,--build-id=sha1,--gc-sections,-z,relro,-z,now,-z,noexecstack,-z,max-page-size=16384,-soname,libeva_ui.so',
        "$hostDir/native/bridge.c")+$cFiles+@('-lm','-o',$so)
    if($profileVersion -ceq '3.3'){$flags+='-DEVA_ANDROID_ABI33=1'}
    RunTool "$platform/bin/clang.exe" $flags
    RunTool "$platform/bin/llvm-strip.exe" @('--strip-unneeded',$so)
    RunTool "$platform/bin/llvm-readelf.exe" @('-h','-l','-d','-W','--dyn-syms',$so) "$run/logs/$Abi.elf.txt"
    $elf=Get-Content -LiteralPath "$run/logs/$Abi.elf.txt"
    $segments=@($elf|Where-Object {$_ -match '^\s*LOAD\s'})
    $needed=@($elf|Where-Object {$_ -match '\(NEEDED\)'}|ForEach-Object {($_ -split '\[|\]')[-2]})
    $machine=if($cpu -eq 'aarch64'){'AArch64'}else{'Advanced Micro Devices X86-64'}
    if(!$segments.Count -or @($segments|Where-Object {$_ -notmatch '\s0x4000\s*$' -or $_ -match 'RWE'}).Count -or
        !($elf -match "Machine:\s+$machine") -or ($elf -match '\(TEXTREL\)') -or !($elf -match 'GNU_RELRO') -or
        @($needed|Where-Object {$_ -notin 'libc.so','libm.so','libdl.so'}).Count){throw "ELF verification failed $Abi"}
    foreach($symbol in 'machine','create','dispatch','snapshot','dispose'){
        if(!($elf -cmatch "GLOBAL\s+DEFAULT\s+\d+\s+Java_org_evascript_nativeui_Engine_$symbol$")){throw "Missing JNI export $symbol"}
    }
    [ordered]@{architecture=$cpu;api=26;sha256=FileDigest $so;bytes=(Get-Item -LiteralPath $so).Length;loadSegments=$segments.Count;alignment=16384;needed=$needed}
}
function CompileAndroid([string[]]$Sources,[string]$Dest,[string]$Classpath=''){
    [void][IO.Directory]::CreateDirectory("$Dest/classes")
    [void][IO.Directory]::CreateDirectory("$Dest/dex")
    $opts=@('-J-Duser.language=en','-encoding','UTF-8','-source','8','-target','8','-Xlint:deprecation','-bootclasspath',$androidJar,'-d',"$Dest/classes")
    if($Classpath){$opts+=@('-classpath',$Classpath)}
    RunTool "$java/bin/javac.exe" ($opts+$Sources)
    $classes=@(Get-ChildItem -LiteralPath "$Dest/classes" -Recurse -Filter '*.class' -File|Sort-Object FullName|ForEach-Object FullName)
    $d8=@('-cp',"$tools/lib/d8.jar",'com.android.tools.r8.D8','--min-api','26','--lib',$androidJar,'--release','--output',"$Dest/dex")
    if($Classpath){$d8+=@('--classpath',$Classpath)}
    RunTool "$java/bin/java.exe" ($d8+$classes)
    if(!(Test-Path -LiteralPath "$Dest/dex/classes.dex")){throw 'DEX missing'}
}
function AddNativeAsset($Zip,[string]$Key,[string]$InputFile){
    if($Zip.GetEntry($Key)){throw "Duplicate $Key"}
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($Zip,$InputFile,$Key,[IO.Compression.CompressionLevel]::NoCompression)
}
function SignLocalApk([string]$Unsigned,[string]$Output,[string]$Label,[string]$PackageId){
    $aligned="$scratch/$Label-aligned.apk"
    RunTool "$tools/zipalign.exe" @('-P','16','-f','4',$Unsigned,$aligned)
    RunTool "$java/bin/java.exe" @('-jar',"$tools/lib/apksigner.jar",'sign','--ks',$keyFile,'--ks-key-alias','eva-local',
        '--ks-pass','pass:android','--key-pass','pass:android','--v4-signing-enabled','false','--out',$Output,$aligned)
    RunTool "$tools/zipalign.exe" @('-c','-P','16','-v','4',$Output) "$run/logs/$Label-align.txt"
    RunTool "$java/bin/java.exe" @('-jar',"$tools/lib/apksigner.jar",'verify','--verbose','--print-certs',$Output) "$run/logs/$Label-signature.txt"
    RunTool "$tools/aapt2.exe" @('dump','badging',$Output) "$run/logs/$Label-package.txt"
    RunTool "$tools/aapt2.exe" @('dump','permissions',$Output) "$run/logs/$Label-permissions.txt"
    $signature=Get-Content -LiteralPath "$run/logs/$Label-signature.txt"
    $badge=Get-Content -LiteralPath "$run/logs/$Label-package.txt"
    $permission=Get-Content -LiteralPath "$run/logs/$Label-permissions.txt"
    if(!($signature -cmatch '^Verified using v2 scheme .*: true$') -or !($signature -cmatch '^Verified using v3 scheme .*: true$') -or
        $signature -cnotcontains 'Number of signers: 1' -or !$badge[0].StartsWith("package: name='$PackageId' ") -or
        $badge -cnotcontains "minSdkVersion:'26'" -or $badge -cnotcontains "targetSdkVersion:'36'" -or
        ($permission -match 'uses-permission|android\.permission\.') -or ($badge -match '^uses-permission')){throw 'APK proof failed'}
    $cert=@($signature|Where-Object {$_ -cmatch '^Signer #1 certificate SHA-256 digest: [a-f0-9]{64}$'})
    if($cert.Count -ne 1){throw 'Missing test certificate'}
    $digest=FileDigest $Output
    [IO.File]::WriteAllText("$Output.sha256",$digest+'  '+[IO.Path]::GetFileName($Output)+[Environment]::NewLine)
    [ordered]@{file=[IO.Path]::GetFileName($Output);sha256=$digest;bytes=(Get-Item -LiteralPath $Output).Length;package=$PackageId
        minSdk=26;targetSdk=36;signer=($cert[0] -split ' ')[-1];v2=$true;v3=$true;permissions=@();zipalign16k=$true}
}
