# Called by Run.ps1 in a fresh destination. Keep tools, source copies and
# databases out of the checkout. No compiler binary is fetched from a release.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Repository,
    [Parameter(Mandatory)][string]$Destination,
    [string]$Zig,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath $Repository).Path
$dest = [IO.Path]::GetFullPath($Destination)
$old = '9bb311ff38840f2cae43980697c4c333ad8d3ea1'
$utf8 = [Text.UTF8Encoding]::new($false)
function Assert-Step([string]$Name) {
    if ($LASTEXITCODE -ne 0) { throw "$Name exited with code $LASTEXITCODE" }
}
function New-Folder([string]$Path) {
    [void][IO.Directory]::CreateDirectory($Path)
}
function Get-Digest([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
if (Test-Path -LiteralPath $dest) { throw 'Choose a new benchmark directory.' }
git -C $repo cat-file -e "$old^{commit}"
Assert-Step 'The v3.0 Git object is required. Use a full checkout.'
$archive = Join-Path $dest 'work/v30.zip'
$base = Join-Path $dest 'work/v30'
$bin = Join-Path $dest 'bin'
$out = Join-Path $dest 'out'
$work = Join-Path $dest 'work'
$lib = Join-Path $work 'winsqlite'
foreach ($folder in $bin,$out,$lib) { New-Folder $folder }
git -C $repo archive --format=zip "--output=$archive" $old
Assert-Step 'Export v3.0'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$base)
function New-Compiler([string]$Root, [string]$Name) {
    Push-Location -LiteralPath $Root
    try {
        $seed = 'bootstrap/eva-1.0-windows-x64.exe'
        if ((Get-Digest $seed) -ne '0e6e985761e63465feafdf31b05064e825ed2d836447d83af8c6746a788e19b2') {
            throw 'Bootstrap pin changed'
        }
        $exe = Join-Path $bin "$Name.exe"
        & "./$seed" self --sdk . -o $exe
        Assert-Step 'Build EvaScript'
        $proof = Join-Path $work "$Name.exe"
        & $exe self -o $proof
        Assert-Step 'Rebuild compiler'
        if ((Get-Digest $exe) -ne (Get-Digest $proof)) { throw 'Self-build differs' }
        & $exe --version
        Assert-Step 'Compiler version'
    } finally { Pop-Location }
}
New-Compiler $base 'compiler30'
New-Compiler $repo 'compiler31'

function New-Service([string]$Name,[string]$Root,[string]$Compiler,[string]$Variant) {
    $project = Join-Path $work $Name
    $src = Join-Path $Root 'examples/appointments'
    $lock = Get-Content -LiteralPath "$src/eva.lock" -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($unit in $lock.units) {
        foreach ($rel in @($unit.manifest)+$unit.modules) {
            if ($rel -notmatch '^[a-zA-Z0-9._/-]+$' -or $rel.Contains('..') -or $rel.StartsWith('/')) {
                throw 'Unexpected package path'
            }
            $target = Join-Path $project $rel
            New-Folder ([IO.Path]::GetDirectoryName($target))
            [IO.File]::Copy((Join-Path $src $rel),$target,$true)
        }
    }
    $exe = Join-Path $bin "$Compiler.exe"
    $file = Join-Path $project 'service.eva'
    $text = [IO.File]::ReadAllText($file)
    $option = '(http/options 8794)'
    if ($Variant -eq 'stock') {
        [IO.File]::Copy("$src/eva.lock","$project/eva.lock")
    } else {
        switch ($Variant) {
            'wide' { $text = $text.Replace($option,"(assoc $option :max-clients 128)") }
            'no-reuse' { $text = $text.Replace($option,"(assoc $option :sqlite-reuse false)") }
            'old-sql' { [IO.File]::Copy("$base/examples/appointments/repository.eva","$project/repository.eva",$true) }
            default { throw 'Unknown control variant' }
        }
        if ($Variant -ne 'old-sql' -and $text -ceq [IO.File]::ReadAllText($file)) { throw 'Missing service flag' }
        [IO.File]::WriteAllText($file,$text,$utf8)
        & $exe package lock --root $project -o "$project/eva.lock" | Out-Null
        Assert-Step 'Refresh experimental lock'
    }
    & $exe package build "$project/eva.lock" --root $project --entry service.eva --target storage -o "$bin/$Name.exe" | Out-Null
    Assert-Step "Compile $Name"
    Write-Output "$Name $(Get-Digest "$bin/$Name.exe")"
}
New-Service 'eva30' $base 'compiler30' 'stock'
New-Service 'eva30-wide' $base 'compiler30' 'wide'
New-Service 'eva31' $repo 'compiler31' 'stock'
New-Service 'eva31-wide' $base 'compiler31' 'wide'
New-Service 'eva31-no-reuse' $repo 'compiler31' 'no-reuse'
New-Service 'eva31-old-sql' $repo 'compiler31' 'old-sql'
if ((Get-Digest "$bin/eva30.exe") -ne '7b1d7dae9fd2b9da58d7c0cb7ae117f33afe86d2693a7a228db7ac9c4bf154ce') {
    throw 'v3.0 release image differs'
}
Push-Location -LiteralPath $repo
try {
    & "$bin/compiler31.exe" build --tools --storage tests/aot/appointment-upgrade.eva -o "$bin/legacy.exe"
    Assert-Step 'Upgrade fixture'
    foreach ($id in '30','31') {
        & "$bin/compiler$id.exe" build --storage "$PSScriptRoot/measure/settings.eva" -o "$bin/settings$id.exe"
        Assert-Step 'SQLite settings'
    }
} finally { Pop-Location }

$import = Get-ChildItem -Path "$([Environment]::GetFolderPath('ProgramFilesX86'))/Windows Kits/10/Lib/*/um/x64/winsqlite3.lib" |
    Sort-Object FullName -Descending | Select-Object -First 1
if (!$import) { throw 'Install the x64 Windows SDK with winsqlite3.lib.' }
Copy-Item -LiteralPath $import.FullName -Destination "$lib/sqlite3.lib"
$env:SQLITE3_LIB_DIR = $lib
$env:CARGO_TARGET_DIR = Join-Path $work 'target'
$env:CARGO_BUILD_JOBS = '4'
$extra = @()
if ($Offline) { $extra = @('--offline') }
cargo build --manifest-path "$PSScriptRoot/rust/Cargo.toml" --locked --release --bins @extra
Assert-Step 'Build Rust'
Copy-Item -LiteralPath "$work/target/release/booking-rust.exe" -Destination "$bin/rust.exe"
Copy-Item -LiteralPath "$work/target/release/settings.exe" -Destination "$bin/rust-settings.exe"

$env:GOOS = 'windows'
$env:GOARCH = 'amd64'
$env:GOWORK = 'off'
$env:GOTOOLCHAIN = 'local'
$env:GOFLAGS = '-buildvcs=false'
$env:GOMAXPROCS = '4'
$env:CGO_ENABLED = '0'
$env:GOCACHE = Join-Path $work 'go-cache'
if ($Offline) { $env:GOPROXY = 'off' }
Push-Location -LiteralPath "$PSScriptRoot/driver"
try {
    go build -trimpath -ldflags '-s -w' -o "$bin/load.exe" .
    Assert-Step 'Build independent HTTP client'
} finally { Pop-Location }

$env:CGO_ENABLED = '1'
if ($Zig) {
    $env:CC = '"' + (Resolve-Path -LiteralPath $Zig).Path + '" cc -target x86_64-windows-gnu'
    $env:ZIG_GLOBAL_CACHE_DIR = Join-Path $work 'zig-cache'
    $env:ZIG_LOCAL_CACHE_DIR = Join-Path $work 'zig-local'
}
Push-Location -LiteralPath "$PSScriptRoot/go"
try {
    go mod download
    Assert-Step 'Go dependencies'
    go mod verify
    Assert-Step 'Verify Go dependencies'
    $module = go list -m -f '{{.Dir}}' github.com/mattn/go-sqlite3
    Assert-Step 'Find driver header'
    $header = [IO.File]::ReadAllText("$module/sqlite3-binding.h").Replace('#ifndef USE_LIBSQLITE3','#if 1')
    [IO.File]::WriteAllText("$lib/sqlite3.h",$header,$utf8)
    foreach ($name in 'go','go-win') {
        $tags = @()
        if ($name -eq 'go-win') {
            $env:CGO_CFLAGS = '-O2 "-I' + $lib + '"'
            $env:CGO_LDFLAGS = '"-L' + $lib + '"'
            $tags = @('-tags','libsqlite3,sqlite_omit_load_extension')
        }
        go build -trimpath @tags -ldflags '-s -w' -o "$bin/$name.exe" .
        Assert-Step "Build $name"
        $proof = go test -trimpath @tags -run TestSettings -v -count=1 .
        Assert-Step 'Go SQLite settings'
        $row = @($proof | Where-Object { $_ -match '^\[' })
        if ($row.Count -ne 1) { throw 'Missing database settings' }
        [IO.File]::WriteAllText("$out/$name-engine.json",$row[0],$utf8)
    }
} finally { Pop-Location }
