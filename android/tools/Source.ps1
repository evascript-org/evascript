# Only a local .eva dependency closure enters a fresh compiler workspace.
function Invoke-EvaTool([string]$Directory,[string[]]$Arguments) {
    $si=[Diagnostics.ProcessStartInfo]::new($isolated)
    $si.WorkingDirectory=$Directory
    $si.UseShellExecute=$false
    $si.CreateNoWindow=$true
    $si.RedirectStandardOutput=$si.RedirectStandardError=$true
    $si.StandardOutputEncoding=$si.StandardErrorEncoding=[Text.UTF8Encoding]::new($false,$true)
    $si.Environment['TEMP']=$si.Environment['TMP']="$stage/tmp"
    foreach($item in $Arguments){$si.ArgumentList.Add($item)}
    $p=[Diagnostics.Process]::Start($si)
    try {
        $outTask=$p.StandardOutput.ReadToEndAsync()
        $errTask=$p.StandardError.ReadToEndAsync()
        $p.WaitForExit()
        $stdout=$outTask.GetAwaiter().GetResult()
        $stderr=$errTask.GetAwaiter().GetResult()
        if($p.ExitCode -ne 0){
            if($Arguments[0] -ceq 'inspect' -and $stdout.TrimStart().StartsWith('{')){
                [IO.File]::WriteAllText("$stage/logs/inspect-failed.json",$stdout)
                $scan=ConvertFrom-Json -InputObject $stdout -AsHashtable -Depth 96
                $messages=@(foreach($diag in $scan.diagnostics){
                    $ref=@($scan.imports|Where-Object {$_.from -ceq $diag.file -and $_.line -eq $diag.line -and $_.column -eq $diag.column})
                    "$($diag.file)($($diag.line),$($diag.column)) $($diag.code) $($ref.path -join ', ')"
                })
                if($messages.Count){throw "eva inspect $($Arguments[1]) failed. $($messages -join ' | ')"}
            }
            throw "eva $($Arguments -join ' ') exited $($p.ExitCode) $stderr $stdout"
        }
        if($stderr.Trim()){[IO.File]::AppendAllText("$stage/logs/compiler.txt",$stderr)}
        return $stdout
    } finally {$p.Dispose()}
}
function Resolve-EvaModule([string]$Base,[string]$Path,[string]$Origin) {
    $full=[IO.Path]::GetFullPath($Path,$Base)
    $rel=[IO.Path]::GetRelativePath($project,$full).Replace('\','/')
    if([IO.Path]::IsPathRooted($rel) -or $rel -match '(^|/)\.\.(/|$)|:' -or !$rel.EndsWith('.eva')){
        throw "Import outside project or unsupported module in $Origin -> $Path (project root: $project)"
    }
    $here=$project
    foreach($part in $rel.Split('/')){
        $here=Join-Path $here $part
        if(!(Test-Path -LiteralPath $here)){throw "Missing EvaScript dependency $rel referenced by $Origin"}
        if(([IO.File]::GetAttributes($here) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw "Linked input not allowed $rel referenced by $Origin"}
    }
    if(!(Test-Path -LiteralPath $full -PathType Leaf)){throw "Not a file $rel referenced by $Origin"}
    return $rel
}
function Copy-EvaClosure([string]$Entry) {
    $pending=[Collections.Generic.Queue[string]]::new()
    $pending.Enqueue($Entry)
    $index=[ordered]@{}
    while($pending.Count){
        $file=$pending.Dequeue()
        if($index.Contains($file)){continue}
        $baseDir=[IO.Path]::GetDirectoryName([IO.Path]::Combine($project,$file))
        $raw=Invoke-EvaTool $project @('inspect',$file,'--json')
        $scan=ConvertFrom-Json -InputObject $raw -AsHashtable -Depth 96
        if($scan.schema -cne 'evascript.project/v1' -or $scan.scope -cne 'entry' -or $scan.truncated -or $scan.skipped -or !$scan.files.Count){
            throw "eva inspect could not enumerate $file completely. Inspect this entry with the supplied compiler."
        }
        foreach($item in $scan.files){
            $rel=Resolve-EvaModule $baseDir $item.path $file
            if($index.Contains($rel)){
                if($index[$rel] -cne $item.sha256){throw "Input changed during inspection $rel"}
                continue
            }
            $dst=Join-Path "$stage/source" $rel
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dst))
            [IO.File]::Copy("$project/$rel",$dst,$false)
            if((FileDigest $dst) -cne $item.sha256){throw "Source hash mismatch $rel"}
            $index[$rel]=$item.sha256
        }
        if(!$index.Contains($file)){throw "Entry missing from eva inspect output $file"}
        foreach($edge in $scan.imports){
            if($edge.kind -ceq 'local'){continue}
            # std/ui is embedded in the self-hosted compiler. No external
            # source or package lookup is necessary for this import.
            if($edge.kind -ceq 'standard' -and $edge.path -ceq 'std/ui'){continue}
            $sourceFile=Resolve-EvaModule $baseDir $edge.from $file
            $loc=$sourceFile+'('+$edge.line+','+$edge.column+')'
            if($edge.kind -cne 'external' -or [IO.Path]::IsPathRooted($edge.path) -or $edge.path -notmatch '^\.{1,2}[/\\]'){
                throw "Only project-relative .eva modules are supported. Check $loc -> $($edge.path) ($($edge.kind))"
            }
            # inspect has already resolved the import against the declaring
            # module. Both path and from are relative to this scan's entry.
            $pending.Enqueue((Resolve-EvaModule $baseDir $edge.path $loc))
        }
        if(!$scan.complete){throw "Incomplete dependency scan for $file. Verify every import with eva inspect $file --json"}
    }
    return $index
}
