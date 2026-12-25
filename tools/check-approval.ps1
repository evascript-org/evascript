# Run from a reviewer-controlled checkout. Only the measurement input comes
# from the proposed tree. Do not rebuild or refresh the approval from it.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Project)

$ErrorActionPreference = 'Stop'
$approved = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$candidate = (Resolve-Path -LiteralPath $Project).Path
$pin = '88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'
$policy = 'examples/shipping-guard/shipping.lock'
Push-Location -LiteralPath $approved
try {
    $seed = '.\bootstrap\eva-1.0-windows-x64.exe'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $seed).Hash -ne
        '0E6E985761E63465FEAFDF31B05064E825ED2D836447D83AF8C6746A788E19B2') {
        throw 'Unexpected bootstrap compiler.'
    }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $policy).Hash -ne $pin) {
        throw 'Unexpected trusted shipping approval.'
    }
    # Refuse a replacement in the proposed tree before compiling its code.
    $proposedLock = Join-Path $candidate $policy
    if (!(Test-Path -LiteralPath $proposedLock -PathType Leaf) -or
        (Get-FileHash -Algorithm SHA256 -LiteralPath $proposedLock).Hash -ne $pin) {
        throw 'Candidate changed the shipping approval. A separate approval is required.'
    }
    $compiler = '.\bin\trusted\eva.exe'
    [IO.Directory]::CreateDirectory((Join-Path $approved 'bin/trusted')) | Out-Null
    & $seed self --sdk . -o $compiler
    if ($LASTEXITCODE) { throw 'Failed to bootstrap the trusted verifier.' }
    $report = & $compiler review --approved $policy --pin $pin --root $candidate --json
    $exitCode = $LASTEXITCODE
    $result = $report | ConvertFrom-Json
    if ($exitCode -ne 0 -or $result.schema -cne 'evascript.guard/v1' -or
        $result.operation -cne 'review' -or $result.status -cne 'pass' -or
        $result.accepted -isnot [bool] -or !$result.accepted -or
        $result.candidateStarted -ne $true -or $result.pin -cne $pin -or
        $result.scopeSize -ne 404 -or $result.planned -ne 404 -or
        $result.completed -ne 404 -or $result.checked -ne 404 -or
        $result.violations -ne 0 -or $result.unreviewed -ne 0) {
        throw "Shipping acceptance rejected. Status $($result.status), reason $($result.error.code), violations $($result.violations)."
    }
    Write-Host "Protected shipping acceptance passed. All $($result.checked) responses matched."
}
finally {
    Pop-Location
}
