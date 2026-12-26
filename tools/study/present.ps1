# Optional facilitator console. EvaScript owns the cards, key, timer and scoring.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Study,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Pin,
    [Parameter(Mandatory)][ValidateRange(1,5)][int]$Person,
    [string]$Compiler = '.\eva.exe',
    [string]$Viewer = '.\EvaView.exe',
    [switch]$Rehearse
)
$ErrorActionPreference = 'Stop'
$session = (Resolve-Path -LiteralPath $Study).Path
$eva = (Resolve-Path -LiteralPath $Compiler).Path
$window = (Resolve-Path -LiteralPath $Viewer).Path
$keyFile = Join-Path $session 'key.json'
if ((Get-FileHash -LiteralPath $keyFile).Hash -ne $Pin) { throw 'Unexpected key' }
$mode = (Get-Content -Raw -Encoding UTF8 -LiteralPath $keyFile | ConvertFrom-Json).mode
if ($Rehearse -and $mode -ne 'practice') { throw 'Rehearsal requires a practice cohort' }
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$answers = @{a='approve'; m='missed'; u='unexpected'; i='incomplete'}
function Invoke-StudyStep([string]$Operation, [int]$Round, [string[]]$Extra) {
    $raw = & $eva run --tools tools/study/session.eva -- $Operation $session $Pin $Person $Round @Extra
    if ($LASTEXITCODE) { throw ($raw -join ' ') }
    return ($raw | ConvertFrom-Json)
}
Push-Location -LiteralPath $root
try {
    Write-Output "Anonymous session P$Person ($mode)"
    Write-Output 'Enter A for approval, M for an omission, U for an unrelated change or I for incomplete evidence.'
    Write-Output 'Add + to the choice if the participant opened source. Keep each printed receipt separately.'
    foreach ($round in 1..4) {
        if (!$Rehearse) { [void](Read-Host "Press Enter when ready for round $round") }
        $card = Invoke-StudyStep 'begin' $round @()
        $view = $null
        try {
            if ($Rehearse) {
                $panel = & $window --folder $card.folder --graph data --dump | ConvertFrom-Json
                if ($LASTEXITCODE -or $panel.state -ne 1) { throw 'Invalid practice view' }
                $code = 'a'
            } else {
                $view = Start-Process -FilePath $window -PassThru -WindowStyle Normal -WorkingDirectory $root -ArgumentList @('--folder',('"' + $card.folder + '"'),'--graph','data')
                if (!$view.WaitForInputIdle(10000) -or $view.HasExited) { throw 'Could not display the review' }
                do { $code = (Read-Host "First decision for round $round").Trim().ToLowerInvariant() }
                until ($code -match '^[amui]\+?$')
            }
            $decision = $answers[$code.Substring(0,1)]
            $evidence = if ($code.EndsWith('+')) { 'source' } else { 'visual' }
            Invoke-StudyStep 'answer' $round @($decision,$evidence) | ConvertTo-Json -Compress
        } finally {
            if ($view -and !$view.HasExited) {
                [void]$view.CloseMainWindow()
                if (!$view.WaitForExit(6000)) { throw 'Close the prior review before continuing' }
            }
        }
    }
} finally { Pop-Location }
