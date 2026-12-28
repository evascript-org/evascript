#requires -Version 7.4
# Run from the extracted Android source kit or from eva pack --apk.
# Only the SDK host and native inputs are used. No install or device access.
[CmdletBinding()]
param(
    [string]$InputDirectory,
    [string]$Sdk = $env:ANDROID_SDK_ROOT,
    [string]$Jdk = $env:JAVA_HOME,
    [string]$Ndk = $env:ANDROID_NDK_HOME
)
$ErrorActionPreference = 'Stop'
$base = if ($InputDirectory) { (Resolve-Path -LiteralPath $InputDirectory).Path }
        else { (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path }
$native = if ($InputDirectory) { $base } else { Join-Path $base 'native' }
foreach ($path in $base,$native,"$base/android.json","$native/eva_native.c","$native/eva_native.h") {
    if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Unexpected link in native inputs at $path"
    }
}
$settings = Get-Content -LiteralPath "$base/android.json" -Raw -Encoding utf8 | ConvertFrom-Json
$destination = Join-Path $base 'app-debug.apk'
if (Test-Path -LiteralPath $destination) {
    $current = Get-Item -LiteralPath $destination -Force
    if (!$InputDirectory -or $current.PSIsContainer -or ($current.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Move the previous app-debug.apk before building a new one.'
    }
}
$folder = Join-Path $base ("work-" + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $folder)
try {
    $result = & "$PSScriptRoot/Build-Native.ps1" -NativeDir $native -OutputRoot $folder `
        -ApplicationId $settings.applicationId -Title $settings.title -Sdk $Sdk -Jdk $Jdk -Ndk $Ndk
    if ((Get-FileHash -LiteralPath $result.Apk).Hash -ne $result.Sha256) { throw 'APK digest mismatch.' }
    [IO.File]::Move($result.Apk, $destination, [bool]$InputDirectory)
    Write-Output "Verified native Android debug APK $($result.Sha256)"
} finally {
    $scratch = (Resolve-Path -LiteralPath $folder).Path
    if ($scratch -cne $folder -or (Split-Path $scratch) -cne $base -or
        (Split-Path $scratch -Leaf) -cnotmatch '^work-[a-f0-9]{32}$' -or
        ((Get-Item -LiteralPath $scratch -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected Android working directory.'
    }
    foreach ($item in Get-ChildItem -LiteralPath $scratch -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link in Android working directory.' }
    }
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
