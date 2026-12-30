#requires -Version 7.4
# Invoked by android.cjs with an exclusively created and still live scratch tree.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Workspace,
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][ValidateRange(5554,5682)][int]$ConsolePort,
    [Parameter(Mandatory)][ValidateRange(1024,65535)][int]$AdbPort
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$ports=@($AdbPort,$ConsolePort,($ConsolePort+1))
if(!$IsWindows -or $ConsolePort%2 -or $AdbPort -in @(5037,$ConsolePort,($ConsolePort+1))){throw 'Unsafe port configuration'}
$work=(Resolve-Path -LiteralPath $Workspace).ProviderPath
if($work -cne $Workspace -or $work -cne $env:TEMP -or (Split-Path $work -Leaf) -cnotmatch '^eva-queue-native-[A-Za-z0-9]+$' -or
   (Get-Item -LiteralPath $work).LinkType){throw 'Expected dedicated scratch root'}
$guest=Join-Path $work 'guest'
$profileRoot=Join-Path $guest 'home'
$android=Join-Path $profileRoot '.android'
$serial="emulator-$ConsolePort"
$tag='EvaQueue'+[guid]::NewGuid().ToString('N').Substring(0,12)
$avd="$android\avd\$tag.avd"
$adb="$Sdk\platform-tools\adb.exe"
$emulator="$Sdk\emulator\emulator.exe"
$machine="$Sdk\emulator\qemu\windows-x86_64\qemu-system-x86_64-headless.exe"
$image='system-images\android-36\google_apis_playstore\x86_64\'
$report=[ordered]@{started=(Get-Date -Format o); avd=$tag; serial=$serial; adbPort=$AdbPort
    isolated=$false; closed=$false; headless=$true; artifacts=[ordered]@{}}
function Write-ProgressLine([string]$Message) {
    [Console]::Error.WriteLine("[$(Get-Date -Format HH:mm:ss)] $tag $Message")
}
function Get-BoundPorts {
    [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object { $_.Port -in $ports } | Select-Object -ExpandProperty Port -Unique
}
function Get-PortOwner([int]$Number) {
    $ids=@(Get-NetTCPConnection -LocalPort $Number -State Listen -ErrorAction Stop |
        Select-Object -ExpandProperty OwningProcess -Unique)
    if($ids.Count -ne 1){throw "Uncertain listener on $Number"}
    return $ids[0]
}
function Assert-Live([Diagnostics.Process]$Process,[string]$Executable,[long]$Start) {
    if(!$Process -or $Process.HasExited){throw 'Dedicated process no longer present'}
    $actual=Get-Process -Id $Process.Id
    if($actual.Path -ine $Executable -or $actual.StartTime.ToFileTimeUtc() -ne $Start){throw 'Unexpected process owner'}
}
function Assert-Session {
    Assert-Live $server $adb $serverStart
    Assert-Live $qemu $machine $qemuStart
    if((Get-PortOwner $AdbPort) -ne $server.Id -or (Get-PortOwner $ConsolePort) -ne $qemu.Id -or
       (Get-PortOwner ($ConsolePort+1)) -ne $qemu.Id){throw 'Guest or server no longer owns the ports'}
}
function Invoke-PrivateAdb {
    Assert-Live $server $adb $serverStart
    Assert-Live $qemu $machine $qemuStart
    & $adb -P $AdbPort -s $serial @args
    if($LASTEXITCODE){throw "Private adb command failed ($($args[0]))"}
}
function Assert-Guest {
    Assert-Session
    if((Invoke-PrivateAdb shell getprop ro.boot.qemu.avd_name) -cne $tag -or
       ((Invoke-PrivateAdb shell getprop ro.kernel.qemu) -ne '1' -and
        (Invoke-PrivateAdb shell getprop ro.boot.qemu) -ne '1')){throw 'Wrong guest'}
}
function Send-VerifiedFile([string]$Local,[string]$Remote) {
    $entry=Get-Item -LiteralPath $Local
    if(!$entry.FullName.StartsWith("$work\") -or $entry.LinkType -or $entry.PSIsContainer -or
        $Remote -cnotmatch ('^/data/local/tmp/'+$tag+'/(linear|ring)/[a-zA-Z0-9_.-]+$')){throw 'Outside isolated transfer'}
    $sha=(Get-FileHash -LiteralPath $entry.FullName).Hash.ToLowerInvariant()
    $null=Invoke-PrivateAdb push $entry.FullName $Remote
    if(((Invoke-PrivateAdb shell sha256sum $Remote) -split '\s+')[0] -cne $sha){throw 'Remote file mismatch'}
    return $sha
}
foreach($file in $adb,$emulator,$machine,"$Sdk\$($image)system.img"){
    if(!(Test-Path -LiteralPath $file -PathType Leaf)){throw 'Installed API 36 x86_64 emulator and SDK required'}
}
if(@(Get-BoundPorts).Count -or (Test-Path -LiteralPath $guest)){throw 'Dedicated ports or workspace occupied'}
if((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory -lt 4194304 -or
   (Get-Item -LiteralPath $work).PSDrive.Free -lt 8GB){throw 'Insufficient free resources'}
$vars=@{
    ANDROID_HOME=$Sdk;ANDROID_SDK_ROOT=$Sdk;ANDROID_SDK_HOME=$profileRoot
    ANDROID_USER_HOME=$android;ANDROID_EMULATOR_HOME=$android;ANDROID_AVD_HOME="$android\avd"
    ANDROID_ADB_SERVER_PORT="$AdbPort";ANDROID_ADB_SERVER_ADDRESS='localhost';ANDROID_SERIAL=$serial
    ANDROID_ADB_LOG_PATH="$guest\adb.log";ADB_SERVER_SOCKET=$null;ADB_MDNS='0';ADB_MDNS_AUTO_CONNECT='0'
    ADB_VENDOR_KEYS="$android\adbkey";ADB_LOCAL_TRANSPORT_MAX_PORT='1'
    HOME=$profileRoot;USERPROFILE=$profileRoot;HOMEDRIVE=$profileRoot.Substring(0,2);HOMEPATH=$profileRoot.Substring(2)
    LOCALAPPDATA="$profileRoot\AppData\Local";APPDATA="$profileRoot\AppData\Roaming"
    XDG_RUNTIME_DIR="$guest\run";TEMP="$guest\tmp";TMP="$guest\tmp";TMPDIR="$guest\tmp"
}
[void](New-Item -ItemType Directory -Path $guest)
foreach($folder in $avd,$vars.LOCALAPPDATA,$vars.APPDATA,$vars.XDG_RUNTIME_DIR,$vars.TEMP){
    [void][IO.Directory]::CreateDirectory($folder)
}
foreach($k in $vars.Keys){[Environment]::SetEnvironmentVariable($k,$vars[$k],'Process')}
@"
avd.ini.encoding=UTF-8
path=$avd
target=android-36
"@ | Set-Content -LiteralPath "$android\avd\$tag.ini" -Encoding utf8NoBOM
@"
AvdId=$tag
avd.ini.displayname=$tag
avd.ini.encoding=UTF-8
image.sysdir.1=$image
abi.type=x86_64
tag.id=google_apis_playstore
tag.display=Google Play
PlayStore.enabled=yes
hw.cpu.arch=x86_64
hw.cpu.ncore=2
hw.ramSize=3072
hw.lcd.width=720
hw.lcd.height=1440
hw.lcd.density=320
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader_indirect
hw.keyboard=no
hw.audioInput=no
hw.camera.front=none
hw.camera.back=none
hw.sdCard=no
hw.wifi=no
hw.gsmModem=no
disk.dataPartition.size=4G
vm.heapSize=256
skin.name=720x1440
skin.path=720x1440
"@ | Set-Content -LiteralPath "$avd\config.ini" -Encoding utf8NoBOM
& $adb keygen $vars.ADB_VENDOR_KEYS | Out-Null
if($LASTEXITCODE -or @(Get-BoundPorts).Count){throw 'Cannot establish private ADB server'}
$server=$launcher=$qemu=$null
$verified=$false
$start=@{PassThru=$true;WindowStyle='Hidden';WorkingDirectory=$guest}
[IO.File]::WriteAllText("$guest\started",$tag)
try {
    $server=Start-Process @start -FilePath $adb -ArgumentList '-L',"tcp:localhost:$AdbPort",'--one-device','EvaQueue-NoUSB','server','nodaemon' -RedirectStandardOutput "$guest\server.out" -RedirectStandardError "$guest\server.err"
    $serverStart=$server.StartTime.ToFileTimeUtc()
    for($i=0;$i -lt 100 -and (Get-BoundPorts) -notcontains $AdbPort -and !$server.HasExited;$i++){Start-Sleep -Milliseconds 150}
    Assert-Live $server $adb $serverStart
    if((Get-PortOwner $AdbPort) -ne $server.Id -or @(Get-BoundPorts).Count -ne 1){throw 'Reserved ports changed'}
    $options=@('-avd',$tag,'-port',"$ConsolePort",'-cores','2','-memory','3072','-accel','on',
        '-no-window','-no-snapshot','-no-metrics','-no-audio','-no-boot-anim','-no-sim',
        '-gpu','swiftshader_indirect','-feature','-Vulkan,-BluetoothEmulation')
    $launcher=Start-Process @start -FilePath $emulator -ArgumentList $options -RedirectStandardOutput "$guest\qemu.out" -RedirectStandardError "$guest\qemu.err"
    $launcherStart=$launcher.StartTime.ToFileTimeUtc()
    $deadline=[datetime]::UtcNow.AddSeconds(420)
    for($i=0;$i -lt 100;$i++){
        $bound=@(Get-BoundPorts)
        if($bound -contains $ConsolePort -and $bound -contains ($ConsolePort+1)){break}
        if($launcher.HasExited){throw 'Emulator failed to start'}
        Start-Sleep -Milliseconds 700
    }
    $candidate=Get-Process -Id (Get-PortOwner $ConsolePort)
    $parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$($candidate.Id)").ParentProcessId
    if($parent -ne $launcher.Id -or $candidate.Path -ine $machine -or $candidate.StartTime -lt $launcher.StartTime){
        throw 'Unexpected console owner'
    }
    $qemu=$candidate
    $qemuStart=$qemu.StartTime.ToFileTimeUtc()
    Assert-Session
    $report.daemons=[ordered]@{server=$server.Id;launcher=$launcher.Id;qemu=$qemu.Id}
    Write-ProgressLine "$serial ADB=$AdbPort server=$($server.Id) launcher=$($launcher.Id) qemu=$($qemu.Id)"
    do {
        Assert-Live $server $adb $serverStart
        Assert-Live $qemu $machine $qemuStart
        $boot=& $adb -P $AdbPort -s $serial shell getprop sys.boot_completed 2>$null
        if(!$LASTEXITCODE -and $boot -eq '1'){break}
        if([datetime]::UtcNow -ge $deadline){throw 'Boot deadline exceeded'}
        Start-Sleep -Seconds 2
    } while($true)
    Assert-Guest
    $verified=$true
    $null=Invoke-PrivateAdb shell cmd connectivity airplane-mode enable
    $null=Invoke-PrivateAdb shell svc wifi disable
    $report.api=Invoke-PrivateAdb shell getprop ro.build.version.sdk
    $report.abi=Invoke-PrivateAdb shell getprop ro.product.cpu.abi
    $report.pages=Invoke-PrivateAdb shell getconf PAGE_SIZE
    $report.flight=Invoke-PrivateAdb shell cmd connectivity airplane-mode
    if($report.api -ne '36' -or $report.abi -cne 'x86_64' -or $report.flight -cne 'enabled' -or
       @(Invoke-PrivateAdb shell ip route).Count){throw 'Wrong image or guest still has routes'}
    $report.isolated=$true
    $remote="/data/local/tmp/$tag"
    $null=Invoke-PrivateAdb shell mkdir $remote
    foreach($layout in 'linear','ring'){
        Assert-Guest
        $dest="$remote/$layout"
        $null=Invoke-PrivateAdb shell mkdir $dest
        $files=[ordered]@{inputs=[ordered]@{}}
        $files.library=Send-VerifiedFile "$work\$layout\libqueue-x86_64.so" "$dest/libqueue-x86_64.so"
        $files.receiver=Send-VerifiedFile "$work\$layout\receiver-x86_64" "$dest/receiver"
        $null=Invoke-PrivateAdb shell chmod 700 "$dest/receiver"
        foreach($cut in 10,12,20,22){
            $files.inputs["$cut"]=Send-VerifiedFile "$work\$layout\case-$cut.txt" "$dest/in.txt"
            $lines=@(Invoke-PrivateAdb shell "cd $dest && LD_LIBRARY_PATH=$dest ./receiver < in.txt")
            if(!$lines.Count){throw 'No receiver output'}
            $lines | Set-Content -LiteralPath "$guest\$layout-$cut.jsonl" -Encoding utf8NoBOM
            Write-ProgressLine "$layout tick=$cut rows=$($lines.Count)"
        }
        $report.artifacts[$layout]=$files
    }
    if((Invoke-PrivateAdb shell cmd connectivity airplane-mode) -cne 'enabled' -or
       @(Invoke-PrivateAdb shell ip route).Count){throw 'Offline boundary changed'}
} finally {
    if($qemu -and !$qemu.HasExited){
        Assert-Live $qemu $machine $qemuStart
        if($verified){
            Assert-Guest
            & $adb -P $AdbPort -s $serial shell svc power shutdown | Out-Null
        }
        if(!$verified -or !$qemu.WaitForExit(60000)){
            Assert-Session
            & $adb -P $AdbPort -s $serial emu kill | Out-Null
            if(!$qemu.WaitForExit(30000)){throw 'Dedicated emulator still running'}
        }
    }
    if($launcher -and !$launcher.HasExited -and !$launcher.WaitForExit(10000)){throw 'Emulator launcher still running'}
    if($server -and !$server.HasExited){
        Assert-Live $server $adb $serverStart
        if((Get-PortOwner $AdbPort) -ne $server.Id){throw 'ADB server owner changed'}
        & $adb -P $AdbPort kill-server | Out-Null
        if(!$server.WaitForExit(15000)){throw 'Dedicated ADB server still running'}
    }
    $report.openPorts=@(Get-BoundPorts)
    if($report.openPorts.Count){throw 'Dedicated ports not released'}
    foreach($child in $qemu,$launcher,$server){
        if($child){
            if(!$child.HasExited){throw 'Dedicated process still running'}
            $child.Dispose()
        }
    }
    $report.closed=$true
    $report.finished=Get-Date -Format o
    $report | ConvertTo-Json -Depth 12 |Set-Content -LiteralPath "$guest\result.json" -Encoding utf8NoBOM
    [IO.File]::WriteAllText("$guest\stopped",$tag)
    Write-ProgressLine 'Owned processes exited, dedicated ports free'
}
