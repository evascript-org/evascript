#requires -Version 7.4
# Real user-scope Windows Installer transactions. Run in a disposable VM.
# Both packages must have come from the caller's separately verified build.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Previous,
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Output,
    [switch]$DisposableAccount
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or !$DisposableAccount -or ![Environment]::Is64BitProcess) {
    throw 'Use -DisposableAccount only inside an expendable Windows x64 runner.'
}
$old = (Resolve-Path -LiteralPath $Previous).Path
$new = (Resolve-Path -LiteralPath $Installer).Path
$archive = (Resolve-Path -LiteralPath $Sdk).Path
$report = [IO.Path]::GetFullPath($Output,$PWD.Path)
$oldId = '{C588578C-A51C-85FB-872C-D443C847CD39}'
$newId = '{DD0B220F-5CE6-8587-A3C6-0829BBB03D39}'
$previousHash = '2b5e825dc956b3fba3e2ca23c15ca8c048d7090a33508f37cac76e6214f96e7f'
$previousCli = 'a8276a9f87dacc92ea8ac5f03f36fbdd8bfd32d74af874c11c26bcf5fc492864'
$default = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\EvaScript'
$registry = 'HKCU:\Software\EvaScript\WindowsCLI'
$uninstall = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Get-Digest([string]$File) { (Get-FileHash -LiteralPath $File).Hash.ToLowerInvariant() }
function Test-Product([string]$Id) {
    return ((Test-Path -LiteralPath "HKCU:\$uninstall\$Id") -or (Test-Path -LiteralPath "HKLM:\$uninstall\$Id"))
}
if ((Test-Product $oldId) -or (Test-Product $newId) -or (Test-Path -LiteralPath $default) -or
    (Test-Path -LiteralPath $registry) -or (Get-Command eva.exe -ErrorAction SilentlyContinue) -or
    (Test-Path -LiteralPath $report)) { throw 'The runner must start with no EvaScript installation or report.' }
if ((Get-Digest $old) -cne $previousHash) { throw 'Wrong 4.0.0 installer' }
$newHash = Get-Digest $new
$sdkHash = Get-Digest $archive
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    $reader = [IO.StreamReader]::new($zip.GetEntry('MANIFEST.json').Open())
    try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    if ($manifest.schema -cne 'evascript.sdk/v1' -or $manifest.release -cne '5.0.0') { throw 'Expected 5.0.0 SDK' }
    $files = @{}
    foreach ($item in $manifest.files) {
        if ($item[0] -cin 'eva.exe','EvaView.exe','LICENSE' -or $item[0] -cmatch '^android/[\w./-]+$') {
            if ($item[0].Contains('..')) { throw 'Unexpected path' }
            $files.Add($item[0],$item[2])
        }
    }
    $reader = [IO.StreamReader]::new($zip.GetEntry('compiler/sdk.txt').Open())
    try { $android = @($reader.ReadToEnd().Split([char]10) | Where-Object { $_.StartsWith('android/') }) }
    finally { $reader.Dispose() }
    if ('android/Pack-Project.ps1' -cnotin $android) { throw 'Android packer missing' }
} finally { $zip.Dispose() }

function Get-SearchPath([string]$Scope) {
    [string][Environment]::GetEnvironmentVariable('Path',$Scope)
}
$userPath = Get-SearchPath User
$machinePath = Get-SearchPath Machine
$processPath = $env:Path
$beforeCustom = $null
if ($default -in $userPath.Split(';') -or $default -in $machinePath.Split(';')) { throw 'Unexpected PATH entry' }
$work = [IO.Directory]::CreateTempSubdirectory('eva-upgrade-').FullName
$records = [Collections.Generic.List[object]]::new()
function Invoke-Transaction([string]$Action,[string]$File,[string]$Log,[string[]]$Options=@(),[int]$Expected=0) {
    if ($File -ceq $old -and (Get-Digest $old) -cne $previousHash) { throw 'Previous installer changed' }
    if ($File -ceq $new -and (Get-Digest $new) -cne $newHash) { throw 'Candidate changed' }
    $logPath = Join-Path $work "$Log.log"
    $psi = [Diagnostics.ProcessStartInfo]::new((Join-Path $env:WINDIR 'System32\msiexec.exe'))
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    foreach ($option in @($Action,$File,'/qn','/norestart','/L*v',$logPath) + $Options) {
        $psi.ArgumentList.Add($option)
    }
    $p = [Diagnostics.Process]::Start($psi)
    try {
        if (!$p.WaitForExit(120000)) { throw "Installer timeout during $Log" }
        $rc = $p.ExitCode
    } finally { $p.Dispose() }
    if ($rc -ne $Expected) {
        # Do not publish a full verbose log with environment and account data.
        Select-String -LiteralPath $logPath -Pattern 'Return value 3|Error [0-9]{4}\.' |
            Select-Object -First 5 | ForEach-Object { Write-Host $_.Line }
        throw "$Log returned $rc, expected $Expected"
    }
    $records.Add([ordered]@{step=$Log;exit=$rc})
    Write-Host "Windows Installer $Log passed ($rc)"
}
function Assert-PathMode([string]$Bin,[bool]$Custom) {
    if ((Get-SearchPath Machine) -cne $machinePath) { throw 'Machine PATH changed' }
    $now = Get-SearchPath User
    if ($Custom) {
        # Compare the exact user value immediately before this installation.
        # A prior default uninstall can normalize the final list separator.
        if ($now -cne $beforeCustom) { throw 'Personal bin mode modified PATH' }
        $command = Get-Command eva.exe -CommandType Application -ErrorAction Stop
        if ($command.Source -ne (Join-Path $Bin 'eva.exe')) { throw 'Existing PATH resolved another compiler' }
    } else {
        $matches = @($now.Split(';') | Where-Object { $_.TrimEnd('\') -eq $default })
        if ($matches.Count -ne 1) { throw 'Default CLI missing or duplicated in PATH' }
        if (($now.Split(';') | Where-Object { $_ -and $_.TrimEnd('\') -ne $default }) -join ';' -cne
            (($userPath.Split(';') | Where-Object { $_ }) -join ';')) { throw 'Other PATH entries changed' }
    }
}
function Assert-Version([string]$Bin,[string]$Version) {
    $exe = Join-Path $Bin 'eva.exe'
    $text = & $exe --version
    if ($LASTEXITCODE -or !$text.StartsWith("EvaScript $Version ")) { throw "Wrong installed compiler $Version" }
    $location = (Get-ItemProperty -LiteralPath $registry -Name INSTALLDIR).INSTALLDIR.TrimEnd('\')
    if ($location -ne $Bin) { throw 'Saved executable directory changed' }
}
function Assert-Release([string]$Bin,[bool]$Custom) {
    if ((Test-Product $oldId) -or !(Test-Product $newId)) { throw 'Upgrade registration incomplete' }
    Assert-Version $Bin '5.0.0'
    Assert-PathMode $Bin $Custom
    foreach ($n in @('eva.exe','EvaView.exe','LICENSE') + $android) {
        $base = if ($n -eq 'LICENSE') { $default } else { $Bin }
        if ((Get-Digest (Join-Path $base $n)) -ne $files[$n]) { throw "Installed payload mismatch $n" }
    }
}
function Invoke-Project([string]$Bin,[string[]]$Arguments) {
    & (Join-Path $Bin 'eva.exe') @Arguments
    if ($LASTEXITCODE) { throw "Application command failed $Arguments" }
}
function Assert-Removed([string]$Bin) {
    if ((Test-Product $oldId) -or (Test-Product $newId) -or
        (Test-Path -LiteralPath (Join-Path $Bin 'eva.exe')) -or
        (Test-Path -LiteralPath (Join-Path $Bin 'EvaView.exe')) -or
        (Test-Path -LiteralPath (Join-Path $Bin 'android/Pack-Project.ps1')) -or
        (Test-Path -LiteralPath (Join-Path $default 'README.md')) -or
        (Test-Path -LiteralPath $registry)) { throw 'Installation remains after removal' }
    if ((Get-SearchPath Machine) -cne $machinePath -or (Get-SearchPath User).TrimEnd(';') -cne $userPath.TrimEnd(';')) {
        throw 'PATH not restored'
    }
}
# Put a different, unowned file at exactly one package destination. Require
# the collision search itself to fire, not just an arbitrary installer error.
function Assert-InstallConflict([string]$Label,[string]$Relative,[bool]$Custom) {
    $root = if ($Custom) { Join-Path $work $Label } else { $default }
    if (Test-Path -LiteralPath $root) { throw 'Conflict fixture exists' }
    $options = @()
    if ($Custom) { $options = @("INSTALLDIR=$root",'EVAONPATH=1') }
    $collision = Join-Path $root $Relative
    $marker = "fixture-$Label-$([guid]::NewGuid())"
    $before = Get-SearchPath User
    $dir = [IO.Directory]::CreateDirectory((Split-Path -Parent $collision))
    try {
        $stream = [IO.File]::Open($collision,'CreateNew','Write','None')
        try { $stream.Write([Text.Encoding]::UTF8.GetBytes($marker)) } finally { $stream.Dispose() }
        Invoke-Transaction '/i' $new $Label @($options) 1603
        $log = Join-Path $work "$Label.log"
        if (!(Select-String -LiteralPath $log -Pattern 'EVAPAYLOADFOUND' -Quiet) -or
            [IO.File]::ReadAllText($collision) -cne $marker -or (Test-Product $newId) -or
            (Test-Path -LiteralPath $registry) -or (Get-SearchPath User) -cne $before -or
            (Get-SearchPath Machine) -cne $machinePath) { throw "Pre-existing file was not protected in $Label" }
    } finally {
        if (!$Custom) {
            # Only the flat, empty-before-use default location lies outside $work.
            $item = Get-Item -LiteralPath $collision -Force
            if ($dir.FullName -cne $default -or $dir.LinkType -or $item.LinkType -or
                $item.DirectoryName -cne $default -or [IO.File]::ReadAllText($collision) -cne $marker) {
                throw 'Unexpected conflict fixture. Refusing cleanup.'
            }
            Remove-Item -LiteralPath $item.FullName
            [IO.Directory]::Delete($dir.FullName,$false)
        }
    }
}
Push-Location -LiteralPath $work
try {
    Assert-InstallConflict 'conflict-default' 'eva.exe' $false
    Assert-InstallConflict 'conflict-docs' 'README.md' $false
    Assert-InstallConflict 'conflict-personal' 'EvaView.exe' $true
    Assert-InstallConflict 'conflict-android' 'android/tools/Build-Tools.ps1' $true
    foreach ($mode in 'default','existing') {
        $custom = $mode -eq 'existing'
        $bin = $default
        $options = @()
        $env:Path = $processPath
        if ($custom) {
            $bin = [IO.Directory]::CreateDirectory((Join-Path $work 'existing')).FullName
            $options = @("INSTALLDIR=$bin",'EVAONPATH=1')
            # The personal directory is already reachable from this shell.
            $env:Path = "$bin;$processPath"
            $beforeCustom = Get-SearchPath User
            if ($beforeCustom.TrimEnd(';') -cne $userPath.TrimEnd(';')) { throw 'Unexpected initial user PATH' }
            Write-Host "Default uninstall normalized trailing separators: $($beforeCustom -cne $userPath)"
            [IO.File]::WriteAllText((Join-Path $bin 'keep.txt'),'not part of the installer')
        }
        $legacy = "Previous-$mode"
        $demo = "Orders-$mode"
        Invoke-Transaction '/i' $old "$mode-4" $options
        Assert-Version $bin '4.0.0'
        Assert-PathMode $bin $custom
        if (!(Test-Product $oldId) -or (Get-Digest (Join-Path $bin 'eva.exe')) -cne $previousCli) {
            throw '4.0 installation incomplete'
        }
        Invoke-Project $bin @('new',$legacy,'--template','console')
        Invoke-Project $bin @('test',$legacy)
        Invoke-Project $bin @('pack',$legacy)
        $source = Join-Path $work "$legacy/src/main.eva"
        $before = Get-Digest $source
        Invoke-Transaction '/i' $new "$mode-upgrade"
        Assert-Release $bin $custom
        Invoke-Project $bin @('test',$legacy)
        Invoke-Project $bin @('pack',$legacy)
        Invoke-Project $bin @('new',$demo,'--template','goal')
        Invoke-Project $bin @('test',$demo)
        Invoke-Project $bin @('pack',$demo)
        $decision = Join-Path $work "$demo/build/goal/decision.eva"
        $saved = Get-Digest $decision
        # 4.0 must refuse to downgrade the installation. Test repair by
        # taking away exactly one packaged file from this VM's installation.
        Invoke-Transaction '/i' $old "$mode-downgrade" @() 1603
        Assert-Release $bin $custom
        $viewer = Get-Item -LiteralPath (Join-Path $bin 'EvaView.exe')
        if ($viewer.DirectoryName -ne $bin -or $viewer.LinkType -or
            (Get-Digest $viewer.FullName) -ne $files['EvaView.exe']) { throw 'Unexpected viewer path' }
        Remove-Item -LiteralPath $viewer.FullName
        Invoke-Transaction '/i' $new "$mode-repair" @('REINSTALL=ALL','REINSTALLMODE=amus')
        Assert-Release $bin $custom
        Invoke-Transaction '/x' $newId "$mode-remove"
        Assert-Removed $bin
        if ($custom -and (Get-SearchPath User) -cne $beforeCustom) { throw 'Custom uninstall modified PATH' }
        if ($custom -and [IO.File]::ReadAllText((Join-Path $bin 'keep.txt')) -cne 'not part of the installer') {
            throw 'Other bin contents changed'
        }
        if ((Get-Digest $source) -cne $before -or (Get-Digest $decision) -cne $saved) {
            throw 'User projects changed during the upgrade cycle'
        }
    }
    Invoke-Transaction '/i' $new 'clean-install'
    Assert-Release $default $false
    Invoke-Transaction '/x' $newId 'clean-remove'
    Assert-Removed $default
    if ($records.Count -ne 16) { throw 'Missing transactions' }
    $result = [ordered]@{
        schema='evascript.installer-test/v1';from='4.0.0';to='5.0.0'
        previous=$previousHash;installer=$newHash;sdk=$sdkHash;compiler=$files['eva.exe']
        verifiedFiles=(3+$android.Count);preservedUserFiles=$true;conflictsBlocked=4
        pathRestored=$true;pathTextIdentical=((Get-SearchPath User) -ceq $userPath);transactions=$records
    }
    [IO.File]::WriteAllText($report, ($result|ConvertTo-Json -Depth 6)+[char]10)
    Write-Host 'Clean installation, both upgrade paths, downgrade rejection, repair and removal passed.'
} finally {
    $env:Path = $processPath
    Pop-Location
    try {
        if (Test-Product $newId) { Invoke-Transaction '/x' $newId 'cleanup-new' }
        if (Test-Product $oldId) { Invoke-Transaction '/x' $oldId 'cleanup-old' }
    } finally {
        $item = Get-Item -LiteralPath $work -Force
        if ($item.Parent.FullName -ne [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -or
            !$item.Name.StartsWith('eva-upgrade-') -or $item.LinkType -or
            (Resolve-Path -LiteralPath $item.FullName).Path -cne $work -or
            (Get-ChildItem -LiteralPath $work -Force -Recurse -Attributes ReparsePoint)) {
            throw 'Unexpected fixture path. Refusing recursive cleanup.'
        }
        [IO.Directory]::Delete($item.FullName,$true)
    }
}
