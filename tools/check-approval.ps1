# Only the approved checkout supplies executable tools, policy pins and scopes.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Project)
$ErrorActionPreference = 'Stop'
$approved = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$candidate = (Resolve-Path -LiteralPath $Project).Path
$matrices = @(
    @{Name='Appointments'; Root='examples/appointments'; Path='examples/appointments/acceptance/approved.lock'; Count=2882
      Pin='4d3801100f2eaa54d3e01d68d2c3a4e8ce9e09c3f41b481bb89ff774e50a3df6'}
    @{Name='Equipment'; Root='examples/loans'; Path='examples/loans/checks/criteria.lock'; Count=24
      Pin='085e1da3731b85c291cd36e1286abc7abfdaac769649f2b7584374cadfb496d2'}
)
$projects = @(
    @{Name='Shipping'; Path='examples/shipping-guard/shipping.lock'; Count=404
      Pin='88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'}
    @{Name='Checkout and returns'; Path='examples/returns/returns.lock'; Count=680
      Pin='089b28f2d678271f2b1033c3e93c097094f3e9cc971682e5d9e7f967f0f6aebf'}
)
function Assert-EvaPolicy {
    param([string]$Root, [hashtable]$Plan)
    $current = $Root
    foreach ($part in $Plan.Path.Split('/')) {
        $current = Join-Path $current $part
        $node = Get-Item -LiteralPath $current -ErrorAction Stop
        if ($node.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Unsafe path for $($Plan.Name) approval."
        }
    }
    if (!(Test-Path -LiteralPath $current -PathType Leaf) -or
        (Get-FileHash -Algorithm SHA256 -LiteralPath $current).Hash -ne $Plan.Pin) {
        throw "Unexpected $($Plan.Name) approval. A separate approval is required."
    }
}
Push-Location -LiteralPath $approved
try {
    $seed = '.\bootstrap\eva-1.0-windows-x64.exe'
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $seed).Hash -ne
        '0E6E985761E63465FEAFDF31B05064E825ED2D836447D83AF8C6746A788E19B2') {
        throw 'Unexpected bootstrap compiler.'
    }
    foreach ($plan in ($projects + $matrices)) {
        Assert-EvaPolicy $approved $plan
        Assert-EvaPolicy $candidate $plan
    }
    $compiler = '.\bin\trusted\eva.exe'
    [IO.Directory]::CreateDirectory((Join-Path $approved 'bin/trusted')) | Out-Null
    & $seed self --sdk . -o $compiler
    if ($LASTEXITCODE) { throw 'Failed to bootstrap the trusted verifier.' }
    $summary = @('### Protected acceptance', '', '| Project | Checked | Changed as planned | Preserved | Violations |',
                 '| --- | ---: | ---: | ---: | ---: |')
    foreach ($plan in $projects) {
        $report = & $compiler review --approved $plan.Path --pin $plan.Pin --root $candidate --json
        $exitCode = $LASTEXITCODE
        $result = $report | ConvertFrom-Json
        $n = $plan.Count
        if ($exitCode -ne 0 -or $result.schema -cne 'evascript.guard/v1' -or
            $result.operation -cne 'review' -or $result.status -cne 'pass' -or
            $result.accepted -isnot [bool] -or !$result.accepted -or
            $result.candidateStarted -ne $true -or $result.pin -cne $plan.Pin -or
            $result.scopeSize -ne $n -or $result.planned -ne $n -or
            $result.completed -ne $n -or $result.checked -ne $n -or
            $result.violations -ne 0 -or $result.unreviewed -ne 0 -or
            $result.counts.intended + $result.counts.unchanged -ne $n) {
            throw "$($plan.Name) rejected. Status $($result.status), reason $($result.error.code), violations $($result.violations)."
        }
        Write-Host "Protected $($plan.Name) acceptance passed. All $n responses matched."
        $summary += "| $($plan.Name) | $n | $($result.counts.intended) | $($result.counts.unchanged) | 0 |"
    }
    foreach ($plan in $matrices) {
        $folder = Join-Path $candidate $plan.Root
        $path = Join-Path $folder 'audit.json'
        $node = Get-Item -LiteralPath $path
        if ($node.Length -gt 1048576 -or $node.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Invalid $($plan.Name) report"
        }
        $check = & $compiler audit verify $plan.Path --pin $plan.Pin --root $folder --report $path
        if ($LASTEXITCODE -ne 0) { throw "Protected $($plan.Name) verification failed" }
        $result = $check | ConvertFrom-Json
        $saved = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
        $n = $plan.Count
        if ($result.status -cne 'pass' -or $result.checked -ne $n -or
            $result.accepted -isnot [bool] -or !$result.accepted -or
            $result.verified -isnot [bool] -or !$result.verified -or
            $result.authority -isnot [bool] -or $result.authority -or
            $saved.schema -cne 'evascript.audit/v1' -or $saved.pin -cne $plan.Pin -or
            $saved.violations -ne 0 -or $saved.checked -ne $n -or $saved.scope -ne $n -or
            $saved.counts.intended + $saved.counts.unchanged -ne $n) {
            throw "Protected $($plan.Name) report disagrees with the approved scope"
        }
        Write-Host "Protected $($plan.Name) matrix passed. All $n results reproduced."
        $summary += "| $($plan.Name) | $n | $($saved.counts.intended) | $($saved.counts.unchanged) | 0 |"
    }
    if ($env:GITHUB_STEP_SUMMARY -and $env:GITHUB_ACTIONS -eq 'true') {
        $summary += @('', 'These finite checks grant no deployment authority.')
        Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $summary -Encoding UTF8
    }
}
finally {
    Pop-Location
}
