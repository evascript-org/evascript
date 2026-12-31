#requires -Version 7.4
# Build the per-user Windows installer from one locally verified stable SDK.
# Only Windows Installer tables and a type 51 property assignment are used.
# No SDK code, executable custom action or script runs during installation.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Sha256,
    [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Use x64 PowerShell on Windows.' }
$archive = (Resolve-Path -LiteralPath $Sdk).Path
$destination = [IO.Path]::GetFullPath($OutputDirectory, $PWD.Path)
$inputFile = [IO.File]::OpenRead($archive)
try {
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($inputFile)) -ne $Sha256) {
        throw 'Unexpected SDK SHA-256.'
    }
    $inputFile.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($inputFile, [IO.Compression.ZipArchiveMode]::Read)
    $entries = @{}
    foreach ($file in $zip.Entries) { $entries.Add($file.FullName, $file) }
    function Read-PackageFile([string]$Name) {
        $entry = $entries[$Name]
        if (!$entry -or $entry.FullName -cne $Name -or $entry.Length -gt 16MB) {
            throw "Missing or oversized SDK file $Name"
        }
        $bytes = [byte[]]::new($entry.Length)
        $stream = $entry.Open()
        try { $stream.ReadExactly($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        if ($Name -cne 'MANIFEST.json') {
            $row = $inventory[$Name]
            $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
            if (!$row -or $row[0] -cne $Name -or $row[1] -ne $bytes.Length -or $row[2] -ne $hash) {
                throw "SDK inventory mismatch for $Name"
            }
        }
        return ,$bytes
    }
    $manifest = [Text.Encoding]::UTF8.GetString((Read-PackageFile 'MANIFEST.json')) | ConvertFrom-Json
    $version = $manifest.release
    if ($manifest.schema -cne 'evascript.sdk/v1' -or $version -cnotmatch '^\d{1,3}\.\d{1,3}\.\d{1,5}$' -or
        ([version]$version).Major -gt 255 -or ([version]$version).Minor -gt 255 -or ([version]$version).Build -gt 65535) {
        throw 'A stable EvaScript SDK is required. Do not replace the stable command with a preview.'
    }
    $inventory = @{}
    foreach ($row in $manifest.files) { $inventory.Add($row[0], $row) }
    $payload = [ordered]@{}
    foreach ($name in 'eva.exe','EvaView.exe','LICENSE') { $payload.Add($name, (Read-PackageFile $name)) }
    $android = [Text.Encoding]::UTF8.GetString((Read-PackageFile 'compiler/sdk.txt')).Split("`n") |
        Where-Object { $_.StartsWith('android/') }
    if ('android/Pack-Project.ps1' -cnotin $android) { throw 'Missing Android host.' }
    foreach ($name in $android) {
        if ($name -cnotmatch '^android/([a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+(\.[a-zA-Z0-9]+)?$') {
            throw "Invalid SDK path $name"
        }
        $payload.Add($name, (Read-PackageFile $name))
    }
} finally {
    if ($zip) { $zip.Dispose() }
    $inputFile.Dispose()
}

$guide = @"
# EvaScript $version · Windows x64

在新终端中输入 ``eva --version`` 查看版本，输入 ``eva --help`` 查看命令。
如果已有终端找不到 eva，请退出终端程序后重新打开。

    eva new Counter
    cd Counter
    eva build
    eva test
    eva pack

在自己的工作目录创建工程。网页在 dist/web，发布包在 dist/packages。
用下列命令根据中文目标生成并检查程序。项目正式构建使用 app.json 中指定的规则文件。

    eva new Orders --template goal
    eva test Orders
    eva goal Orders/assets/dispatch.zh-CN.goal --run "[5,3]"

Use the goal template above to generate a decision from constraints.
The example returns [3,2] after checking all 81 inputs.
使用 eva --view 打开随附的 EvaView。生成 Android APK 另需 PowerShell 7.4+、
JDK 17、Android SDK 与 NDK。卸载时在 Windows 设置的“已安装的应用”中搜索 EvaScript。
仅运行可信工程的测试与打包脚本。许可见 LICENSE。

Open a new terminal and run eva --version or eva --help. Create projects in your
own workspace. The Windows Settings app can remove EvaScript for this user.
"@
$payload.Add('README.md', [Text.Encoding]::UTF8.GetBytes($guide))
[void][IO.Directory]::CreateDirectory($destination)
$output = Join-Path $destination "EvaScript-$version-windows-x64.msi"
if (Test-Path -LiteralPath $output) { throw 'Choose a fresh output directory.' }
$stage = [IO.Directory]::CreateTempSubdirectory('eva-msi-').FullName
$msiFile = Join-Path $stage 'package.msi'
$upgrade = '{2162968A-273A-4A28-A03C-6E252672DC78}'
function Get-PackageId([string]$Name) {
    $id = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("$upgrade/$Name"))
    $id[7] = ($id[7] -band 15) -bor 128
    $id[8] = ($id[8] -band 63) -bor 128
    return [guid]::new([byte[]]$id[0..15]).ToString('B').ToUpperInvariant()
}
$productId = Get-PackageId "product/$version"
$installer = New-Object -ComObject WindowsInstaller.Installer
function Invoke-MsiMember($Target, [string]$Name, [object[]]$Parameters = @(), [string]$Mode = 'InvokeMethod') {
    for ($i = 0; $i -lt $Parameters.Length; $i++) {
        $Parameters[$i] = $Parameters[$i].PSObject.BaseObject
    }
    $Target.GetType().InvokeMember($Name, $Mode, $null, $Target, $Parameters)
}
function Close-MsiObject($Object) {
    if ($null -ne $Object) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($Object) }
}
# Import IDT records. All filenames on disk during packaging are ASCII identifiers.
$encoding = [Text.Encoding]::GetEncoding(936, [Text.EncoderFallback]::ExceptionFallback, [Text.DecoderFallback]::ExceptionFallback)
function Import-MsiTable([string]$Table, [string]$Columns, [string]$Types, [string]$Keys, [string[]]$Rows) {
    $headers = @($Columns, $Types, "$Table $Keys") -replace ' ', "`t"
    $count = $Columns.Split(' ').Count
    foreach ($row in $Rows) {
        if ($row -match "[`t`r`n]" -or $row.Split('|').Count -ne $count) { throw "Invalid $Table row $row" }
    }
    $text = ($headers + ($Rows -replace '\|', "`t")) -join "`r`n"
    [IO.File]::WriteAllText((Join-Path $stage "$Table.idt"), "$text`r`n", $encoding)
    try { Invoke-MsiMember $db Import @($stage, "$Table.idt") }
    catch { throw "Could not import $Table. $($_.Exception.Message)" }
}
try {
    $db = Invoke-MsiMember $installer OpenDatabase @($msiFile, 3)
    [IO.File]::WriteAllText((Join-Path $stage 'codepage.idt'), "`r`n`r`n936`t_ForceCodepage`r`n", [Text.Encoding]::ASCII)
    Invoke-MsiMember $db Import @($stage, 'codepage.idt')
    $info = Invoke-MsiMember $db SummaryInformation @(20) GetProperty
    # Compressed, long names, per-user, no elevation. Package code is unique per build.
    $properties = @{1=936; 2='Installation Database'; 3="EvaScript $version"; 4='EvaScript contributors'
        7='x64;2052'; 9=[guid]::NewGuid().ToString('B').ToUpperInvariant(); 14=500; 15=10; 18='EvaScript'}
    foreach ($key in $properties.Keys) {
        Invoke-MsiMember $info Property @([int]$key, $properties[$key]) SetProperty
    }
    Invoke-MsiMember $info Persist
    Import-MsiTable Property 'Property Value' 's72 l0' Property @(
        "ProductCode|$productId", "UpgradeCode|$upgrade", "ProductVersion|$version",
        'ProductName|EvaScript (x64)', 'ProductLanguage|2052', 'Manufacturer|EvaScript contributors',
        'INSTALLLEVEL|1', 'ARPNOMODIFY|1', 'DefaultUIFont|Body', 'EVAONPATH|0',
        'SecureCustomProperties|OLDPRODUCTS;NEWERPRODUCTS;INSTALLDIR;EVAONPATH'
    )
    Import-MsiTable Upgrade 'UpgradeCode VersionMin VersionMax Language Attributes Remove ActionProperty' 's38 S20 S20 S255 i4 S255 s72' 'UpgradeCode VersionMin VersionMax Language Attributes' @(
        "$upgrade||$version||0||OLDPRODUCTS", "$upgrade|$version|||258||NEWERPRODUCTS"
    )
    Import-MsiTable LaunchCondition 'Condition Description' 's255 l255' Condition @(
        'Installed OR (VersionNT64 AND NOT ALLUSERS)|请在 Windows x64 上为当前用户安装。',
        'Installed OR NOT NEWERPRODUCTS|已安装相同或更新的 EvaScript。',
        'Installed OR OLDPRODUCTS OR NOT EVAPAYLOADFOUND|目标位置已有同名文件。请检查安装目录或改用便携版，安装程序未覆盖现有文件。'
    )
    Import-MsiTable Feature 'Feature Feature_Parent Title Description Display Level Directory_ Attributes' 's38 S38 L64 L255 I2 i2 S72 i2' Feature @(
        'Core||EvaScript||1|1|INSTALLDIR|0'
    )
    # Resolve the default before AppSearch so an empty path never starts a
    # drive-wide search. A supplied personal bin or a saved upgrade path wins.
    Import-MsiTable CustomAction 'Action Type Source Target' 's72 i2 S72 L0' Action @(
        'DefaultCliDirectory|51|INSTALLDIR|[LocalAppDataFolder]Programs\EvaScript'
    )
    $search = @('INSTALLDIR|SavedDirectory','EVAONPATH|SavedMode')
    $signatures = @()
    $locations = @()
    foreach ($name in $payload.Keys) {
        $id = 'Existing' + $signatures.Count
        $dir = if ($name -in 'README.md','LICENSE') { '[LocalAppDataFolder]Programs\EvaScript' } else { '[INSTALLDIR]' }
        $parent = [IO.Path]::GetDirectoryName($name)
        if ($parent) { $dir = [IO.Path]::Combine($dir, $parent) }
        $search += "EVAPAYLOADFOUND|$id"
        $signatures += "$id|$([IO.Path]::GetFileName($name))|||||||"
        $locations += "$id||$dir|0"
    }
    Import-MsiTable AppSearch 'Property Signature_' 's72 s72' 'Property Signature_' $search
    Import-MsiTable Signature 'Signature FileName MinVersion MaxVersion MinSize MaxSize MinDate MaxDate Languages' 's72 s255 S20 S20 I4 I4 I4 I4 S255' Signature $signatures
    Import-MsiTable DrLocator 'Signature_ Parent Path Depth' 's72 S72 L255 I2' 'Signature_ Parent Path' $locations
    Import-MsiTable RegLocator 'Signature_ Root Key Name Type' 's72 i2 s255 S255 I2' Signature_ @(
        'SavedDirectory|1|Software\EvaScript\WindowsCLI|INSTALLDIR|18',
        'SavedMode|1|Software\EvaScript\WindowsCLI|UseExistingBin|18'
    )
    $directories = @('TARGETDIR||SourceDir','LocalAppDataFolder|TARGETDIR|.','Programs|LocalAppDataFolder|Programs',
        'APPROOT|Programs|EvaScript','INSTALLDIR|APPROOT|.')
    $dirs = @{''='INSTALLDIR'}
    $fileRows = @()
    $cabinet = @('.OPTION EXPLICIT','.Set CabinetNameTemplate=payload.cab','.Set DiskDirectoryTemplate=.',
        '.Set MaxDiskSize=0','.Set CompressionType=MSZIP','.Set Cabinet=on','.Set Compress=on')
    foreach ($name in $payload.Keys) {
        $parts = $name.Split('/')
        $parent = ''
        foreach ($part in ($parts | Select-Object -SkipLast 1)) {
            $path = "$parent/$part"
            if (!$dirs.ContainsKey($path)) {
                $id = 'Dir' + $dirs.Count
                $directories += "$id|$($dirs[$parent])|$part"
                $dirs.Add($path, $id)
            }
            $parent = $path
        }
        $seq = $fileRows.Count + 1
        $key = "F$seq"
        [IO.File]::WriteAllBytes((Join-Path $stage $key), $payload[$name])
        $target = if ($name -in 'README.md','LICENSE') { 'APPROOT' } else { $dirs[$parent] }
        $fileRows += "$key|C$target|$($parts[-1])|$($payload[$name].Length)|||512|$seq"
        $cabinet += $key
    }
    $components = @("CAPPROOT|$(Get-PackageId 'documentation')|APPROOT|260||RAPPROOT",
        "CPath|$(Get-PackageId 'path')|APPROOT|260|EVAONPATH <> `"1`"|RPath")
    $features = @('Core|CAPPROOT','Core|CPath')
    $registry = @('RAPPROOT|1|Software\EvaScript\WindowsCLI|UseExistingBin|[EVAONPATH]|CAPPROOT',
        'RPath|1|Software\EvaScript\WindowsCLI|AddedPath|1|CPath')
    $remove = @('UAPPROOT|CAPPROOT||APPROOT|2')
    foreach ($dir in ($dirs.Keys | Sort-Object)) {
        $id = $dirs[$dir]
        $components += "C$id|$(Get-PackageId "directory$dir")|$id|260||R$id"
        $features += "Core|C$id"
        $registry += "R$id|1|Software\EvaScript\WindowsCLI|$id|[$id]|C$id"
        if ($id -ne 'INSTALLDIR') { $remove += "U$id|C$id||$id|2" }
    }
    Import-MsiTable Directory 'Directory Directory_Parent DefaultDir' 's72 S72 l255' Directory $directories
    Import-MsiTable Component 'Component ComponentId Directory_ Attributes Condition KeyPath' 's72 S38 s72 i2 S255 S72' Component $components
    Import-MsiTable Registry 'Registry Root Key Name Value Component_' 's72 i2 l255 L255 L0 s72' Registry $registry
    Import-MsiTable RemoveFile 'FileKey Component_ FileName DirProperty InstallMode' 's72 s72 L255 s72 i2' FileKey $remove
    Import-MsiTable FeatureComponents 'Feature_ Component_' 's38 s72' 'Feature_ Component_' $features
    Import-MsiTable File 'File Component_ FileName FileSize Version Language Attributes Sequence' 's72 s72 l255 i4 S72 S20 I2 i2' File $fileRows
    Import-MsiTable Media 'DiskId LastSequence DiskPrompt Cabinet VolumeLabel Source' 'i2 i2 L64 S255 S32 S72' DiskId @("1|$($fileRows.Count)||#payload.cab||")
    # The MSI list marker keeps the rest of the user's Path intact on install and removal.
    Import-MsiTable Environment 'Environment Name Value Component_' 's72 l255 L255 s72' Environment @('CliPath|=-Path|[~];%LOCALAPPDATA%\Programs\EvaScript|CPath')
    $cost = @('FindRelatedProducts||25','DefaultCliDirectory|NOT INSTALLDIR|35','AppSearch||50','LaunchConditions||100','CostInitialize||800','FileCost||900','CostFinalize||1000')
    Import-MsiTable InstallExecuteSequence 'Action Condition Sequence' 's72 S255 I2' Action ($cost + @(
        'InstallValidate||1400','InstallInitialize||1500','RemoveExistingProducts|OLDPRODUCTS|1510',
        'ProcessComponents||1600','UnpublishFeatures||1800','RemoveEnvironmentStrings||3300',
        'RemoveRegistryValues||3400','RemoveFiles||3500','RemoveFolders||3600','InstallFiles||4000',
        'WriteRegistryValues||5000','WriteEnvironmentStrings||5200','RegisterUser||6000','RegisterProduct||6100',
        'PublishFeatures||6300','PublishProduct||6400','InstallFinalize||6600'
    ))
    Import-MsiTable InstallUISequence 'Action Condition Sequence' 's72 S255 I2' Action ($cost + @(
        'Welcome|NOT Installed|1100','Maintain|Installed AND NOT REMOVE AND NOT REINSTALL|1150',
        'ExecuteAction||1300','Complete|NOT REMOVE|1400','Removed|REMOVE|1410','Cancelled||-2','Failed||-3'
    ))
    Import-MsiTable TextStyle 'TextStyle FaceName Size Color StyleBits' 's72 l32 i2 I4 I2' TextStyle @(
        'Body|Microsoft YaHei UI|9||0','Headline|Microsoft YaHei UI|14|5849135|1','Command|Consolas|12||1'
    )
    $dialogs = @()
    $controls = @()
    $events = @()
    $screens = @(
        @('Welcome', "安装 EvaScript $version", '为当前用户安装命令行工具、EvaView 和 Android 打包文件，并将安装目录加入用户 PATH。', '[INSTALLDIR]', '安装', 'Return'),
        @('Maintain', '已安装 EvaScript', '可以从 Windows 设置中卸载。要修复本次安装，请单击“修复”。', '[INSTALLDIR]', '修复', 'Return'),
        @('Complete', '安装完成', '请重新打开 PowerShell 或命令提示符，使用下面的命令查看版本。', '{\Command}eva --version', '完成', 'Exit'),
        @('Removed', '已卸载 EvaScript', '用户工程未被删除。请重新打开终端以更新命令搜索路径。', '', '关闭', 'Exit'),
        @('Cancelled', '已取消安装', '安装程序已停止。', '', '关闭', 'Exit'),
        @('Failed', '安装未完成', '请检查是否有正在使用的文件，并确认当前用户有权写入安装目录。', '', '关闭', 'Exit')
    )
    foreach ($screen in $screens) {
        $id, $title, $message, $infoLine, $button, $action = $screen
        $canCancel = $action -eq 'Return'
        $cancel = if ($canCancel) { 'Cancel' } else { 'Next' }
        $dialogs += "$id|50|50|340|170|3|EvaScript $version|Next|Next|$cancel"
        $controls += "$id|Title|Text|18|14|308|26|196611||{\Headline}$title||"
        $controls += "$id|Description|Text|19|50|302|36|3||$message||"
        if ($infoLine) { $controls += "$id|Detail|Text|19|90|302|32|3||$infoLine||" }
        $controls += "$id|Line|Line|0|128|340|1|1||||"
        $controls += "$id|Next|PushButton|250|138|72|22|3||$button|$cancel|"
        if ($id -eq 'Maintain') { $events += 'Maintain|Next|[REINSTALL]|ALL|1|1' }
        $events += "$id|Next|EndDialog|Return|1|2"
        if ($canCancel) {
            $controls += "$id|Cancel|PushButton|168|138|72|22|3||取消|Next|"
            $events += "$id|Cancel|EndDialog|Exit|1|1"
        }
    }
    Import-MsiTable Dialog 'Dialog HCentering VCentering Width Height Attributes Title Control_First Control_Default Control_Cancel' 's72 i2 i2 i2 i2 I4 L128 s50 S50 S50' Dialog $dialogs
    Import-MsiTable Control 'Dialog_ Control Type X Y Width Height Attributes Property Text Control_Next Help' 's72 s50 s20 i2 i2 i2 i2 I4 S50 L0 S50 L50' 'Dialog_ Control' $controls
    Import-MsiTable ControlEvent 'Dialog_ Control_ Event Argument Condition Ordering' 's72 s50 s50 l255 S255 I2' 'Dialog_ Control_ Event Argument Condition' $events

    [IO.File]::WriteAllLines((Join-Path $stage 'pack.ddf'), $cabinet, [Text.Encoding]::ASCII)
    Push-Location -LiteralPath $stage
    try {
        $out = & "$env:WINDIR\System32\makecab.exe" /F pack.ddf 2>&1
        if ($LASTEXITCODE) { throw "makecab failed. $out" }
    } finally { Pop-Location }
    $view = Invoke-MsiMember $db OpenView @('INSERT INTO `_Streams` (`Name`, `Data`) VALUES (?, ?)')
    $record = Invoke-MsiMember $installer CreateRecord @(2)
    Invoke-MsiMember $record StringData @(1, 'payload.cab') SetProperty
    Invoke-MsiMember $record SetStream @(2, (Join-Path $stage 'payload.cab'))
    Invoke-MsiMember $view Execute @($record)
    Invoke-MsiMember $view Close
    Invoke-MsiMember $db Commit
    Close-MsiObject $record
    Close-MsiObject $view
    Close-MsiObject $info
    Close-MsiObject $db
    $record = $view = $info = $db = $null
    [IO.File]::Copy($msiFile, $output, $false)
} finally {
    foreach ($object in $record, $view, $info, $db, $installer) { Close-MsiObject $object }
    $temp = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())
    if ([IO.Path]::GetDirectoryName($stage) -eq $temp -and [IO.Path]::GetFileName($stage).StartsWith('eva-msi-') -and
        !(Get-Item -LiteralPath $stage -Force).LinkType) {
        foreach ($item in [IO.Directory]::EnumerateFiles($stage)) {
            if ([IO.Path]::GetFileName($item) -match '^(F[0-9]+|[A-Za-z]+\.idt|package\.msi|payload\.cab|pack\.ddf|setup\.(inf|rpt))$') {
                [IO.File]::Delete($item)
            }
        }
        [IO.Directory]::Delete($stage, $false)
    }
}
Get-FileHash -LiteralPath $output -Algorithm SHA256
