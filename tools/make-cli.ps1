#requires -Version 7.4
# Release maintainers only. Build both small downloads from the verified
# offline SDK. No compiler, project code or downloaded script is executed.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $Sdk).Path
if (!$OutputDirectory) { $OutputDirectory = Split-Path $archive }
$dir = [IO.Path]::GetFullPath($OutputDirectory, $PWD.Path)
[void][IO.Directory]::CreateDirectory($dir)
$epoch = [DateTimeOffset]::FromUnixTimeSeconds(315532800)
$inputZip = [IO.Compression.ZipFile]::OpenRead($archive)

function Read-SdkEntry([string]$Name) {
    $entry = $inputZip.GetEntry($Name)
    if (!$entry -or $entry.Length -gt 16MB) { throw "Missing or oversized SDK file $Name" }
    $stream = $entry.Open()
    try {
        $data = [byte[]]::new($entry.Length)
        $stream.ReadExactly($data, 0, $data.Length)
        return ,$data
    } finally { $stream.Dispose() }
}
function Get-VerifiedBytes([string]$Name) {
    $data = Read-SdkEntry $Name
    $row = $files[$Name]
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data))
    if (!$row -or $row[1] -ne $data.Length -or $row[2] -ne $hash) { throw "SDK mismatch $Name" }
    return ,$data
}
function Write-ZipItem([string]$Name, [byte[]]$Data) {
    $item = $zip.CreateEntry($Name, [IO.Compression.CompressionLevel]::Optimal)
    $item.LastWriteTime = $epoch
    $stream = $item.Open()
    try { $stream.Write($Data, 0, $Data.Length) } finally { $stream.Dispose() }
}
function Write-TarItem([string]$Name, [byte[]]$Data, [int]$Mode) {
    $item = [System.Formats.Tar.UstarTarEntry]::new(
        [System.Formats.Tar.TarEntryType]::RegularFile, "$prefix-linux-x64/$Name")
    $item.ModificationTime = $epoch
    $item.Mode = [System.IO.UnixFileMode]$Mode
    $stream = [IO.MemoryStream]::new($Data, $false)
    try {
        $item.DataStream = $stream
        $tar.WriteEntry($item)
    } finally { $stream.Dispose() }
}
try {
    $manifest = [Text.Encoding]::UTF8.GetString((Read-SdkEntry 'MANIFEST.json')) | ConvertFrom-Json
    if ($manifest.schema -cne 'evascript.sdk/v1' -or $manifest.release -cnotmatch '^\d+\.\d+\.\d+(?:-preview\.\d+)?$') {
        throw 'Expected a versioned offline EvaScript SDK.'
    }
    $files = @{}
    foreach ($row in $manifest.files) {
        if ($files.ContainsKey($row[0])) { throw 'Repeated SDK inventory entry.' }
        $files.Add($row[0],$row)
    }
    $prefix = "EvaScript-$($manifest.release)"
    $windows = Join-Path $dir "$prefix-windows-x64.zip"
    $linux = Join-Path $dir "$prefix-linux-x64.tar.gz"
    if ((Test-Path -LiteralPath $windows) -or (Test-Path -LiteralPath $linux)) {
        throw 'Choose a fresh output directory for the CLI downloads.'
    }
    $guide = [IO.File]::ReadAllBytes("$PSScriptRoot/cli.md")
    if (![Text.Encoding]::UTF8.GetString($guide).StartsWith("# EvaScript $($manifest.release)`n")) {
        throw 'Update tools/cli.md for this SDK version.'
    }
    $license = Get-VerifiedBytes 'LICENSE'
    $hostFiles = [Text.Encoding]::UTF8.GetString((Get-VerifiedBytes 'compiler/sdk.txt')).Split("`n") |
        Where-Object { $_.StartsWith('android/') }
    if ('android/Pack-Project.ps1' -cnotin $hostFiles) { throw 'Missing Android project packer.' }
    $zip = [IO.Compression.ZipFile]::Open($windows, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Write-ZipItem 'eva.exe' (Get-VerifiedBytes 'eva.exe')
        Write-ZipItem 'LICENSE' $license
        Write-ZipItem 'README.md' $guide
        foreach ($name in $hostFiles) {
            if ($name -cnotmatch '^android/([a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+(\.[a-zA-Z0-9]+)?$') {
                throw 'Invalid Android SDK asset path.'
            }
            Write-ZipItem $name (Get-VerifiedBytes $name)
        }
    } finally { $zip.Dispose() }
    $file = [IO.File]::Open($linux, [IO.FileMode]::CreateNew)
    try {
        $gzip = [IO.Compression.GZipStream]::new($file, [IO.Compression.CompressionLevel]::Optimal)
        try {
            $tar = [System.Formats.Tar.TarWriter]::new($gzip, [System.Formats.Tar.TarEntryFormat]::Ustar, $true)
            try {
                Write-TarItem 'eva' (Get-VerifiedBytes 'eva-linux.elf') 493
                Write-TarItem 'LICENSE' $license 420
                Write-TarItem 'README.md' $guide 420
            } finally { $tar.Dispose() }
        } finally { $gzip.Dispose() }
    } finally { $file.Dispose() }
    Get-FileHash -LiteralPath $windows,$linux -Algorithm SHA256
} finally { $inputZip.Dispose() }
