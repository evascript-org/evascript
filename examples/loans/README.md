# Equipment loans

A trained borrower may now hold three devices instead of two. Other borrowers
are still limited to one. An overdue item blocks all additional borrowing.
The account is synthetic and the store lives in memory.

## Follow one decision

```powershell
.\EvaView.exe --folder examples/loans
.\eva.exe run examples/loans/main.eva
.\eva.exe run examples/loans/checks/behavior.eva
```

Select **无逾期** to follow a third camera from a two-item account to a
three-item account. **有逾期** leaves the same two items in place. The bottom
cards open the execution, ledger and acceptance row. The call graph opens
`limits.eva::eligible?`. The first card has no arrow because there is no
recorded component or UI. The data view also contains the successful return.

| Request | Trace position | Ledger revision | Acceptance row |
| --- | ---: | ---: | ---: |
| Trained, two held, current | 43 | 0 → 1 | 9 |
| Trained, two held, overdue | 113 | 0 → 0 | 11 |

The [matrix](checks/scope.json) covers six initial counts, two training states
and two overdue states, in batches of seven. Exactly one outcome changes.
The independent specification uses its own expression for eligibility.
The [integration test](../../tests/aot/loans.cjs) removes the overdue guard
in a disposable copy. Four inputs fail, including replay of row 11. Open
reports become stale after the source edit.

## Reproduce the evidence

Run from the repository or portable SDK root. Use a new output directory.

```powershell
$d = 'examples/loans'
$pin = '085e1da3731b85c291cd36e1286abc7abfdaac769649f2b7584374cadfb496d2'
.\eva.exe package check "$d/eva.lock" --root $d
.\eva.exe audit verify "$d/checks/criteria.lock" --pin $pin --root $d --report "$d/audit.json"
New-Item -ItemType Directory -Path bin/loan-check
.\eva.exe trace --root $d "$d/main.eva" -o bin/loan-check/trace.json
.\eva.exe run --tools "$d/review/generate.eva" -- $d bin/loan-check
Get-FileHash "$d/trace.json", bin/loan-check/trace.json
Get-FileHash "$d/journey.json", bin/loan-check/journey.json
```

The adapter reads the checked-in trace and audit. Generate new captures in a
separate copy when changing source. A project can write its own captions.
Keep the approval and verifier outside the candidate's control for a real
review.

## Scope of the exercise

This is an internal portability check. The 3.0 Windows compiler and EvaView
were built and held fixed before authoring these project files. The integration
used the same report contracts as appointments, with no new built-in project
name or registration. The original local tool digests were

```text
e21bd602957f08ce12cd724857d588c33b8a1056145c19198ca1019521d1acd4  eva.exe
580288dd13cfa8a919cf15994c6eb8f07aac9387aee650e1e3ce8ecebdf892bc  EvaView.exe
```

An independent team still needs to choose and integrate its own project.
The automated window test contributes no participant decisions.
