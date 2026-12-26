# Independent review trial

**No participant results are claimed.** The [study runner](../tools/study/session.eva)
has a practice mode for automated tests. Practice always reports
`metTargets=null`. The five-person first round and an external team's own
project integration remain open release checks.

## Design

Recruit five people who have not developed the project. Obtain their agreement
before recording any response. Assign only the anonymous numbers 1 to 5. Each
person sees four independently shuffled folders in EvaView. Do not show them
the key, the generator, the earlier walkthrough or another participant's
answers. A facilitator should prepare a private study directory and present
only the current window. The runner writes a local `.gitignore` before creating
cards or collecting answers. Keep the entire directory private. Git exclusions
can be overridden and do not control who can read the files.

The runner uses a separate shuffle for each anonymous number. It seeds the
draws from local timers, converts a hash digit to a number and rejects the
extra value when three choices remain. Two people can receive the same order.
Blinding depends on the facilitator keeping the answer key private.

The request is to raise the limit from two devices to three for trained borrowers
with no overdue equipment. Keep the limit at one for untrained borrowers.
Any overdue item still blocks new loans. The required comparison covers zero
through five devices, both training states and both overdue states.

The [card generator](../tools/study/cards.eva) executes each proposal over its
observed cases. It compares the responses with the independently checked
[baseline](../examples/loans/checks/baseline.eva) and
[specification](../examples/loans/checks/spec.eva). A complete correct change,
an omission, an unrelated change and a run covering only 16 of 24 inputs
are each shown once per person. Incomplete evidence requires another check
even if all visible results agree with the rule.

## Run privately

From the SDK or checkout root on Windows, first rehearse the process. The
observer helper only presents the native window and accepts a short response.
EvaScript generates the cards, measures time and scores the results.

```powershell
$dir = 'bin/study-practice'
$tool = 'tools/study/session.eva'
$batch = .\eva.exe run --tools $tool -- prepare $dir practice | ConvertFrom-Json
$batch.pin
.\tools\study\present.ps1 -Study $dir -Pin $batch.pin -Person 1 -Rehearse
```

For a real round, prepare a **new** folder using `observed`. Preserve the
printed SHA-256 pin separately before showing any cards. The key contains
the expected answers in order. Limit access to the facilitator. The display
uses only `P1/T1` and similar folders with the selected proposal and its saved
report. Each view is read-only and grants no release authority.

```powershell
$dir = 'bin/first-observed'
$batch = .\eva.exe run --tools $tool -- prepare $dir observed | ConvertFrom-Json
$batch.pin
.\tools\study\present.ps1 -Study $dir -Pin $batch.pin -Person 1
```

Run the last command separately with numbers 2 through 5. Give everyone the
same instructions, ask for their first judgment and provide no feedback
between tasks. Enter one letter and append `+` if source was opened. The
facilitator records that fact by observation. No screen recording, keystroke
logging or account information is needed.

| Letter | First judgment |
| --- | --- |
| A | Approve the change |
| M | A required change is missing |
| U | An unrelated behavior changed |
| I | Evidence is incomplete |

Record `m+` for an omission recognized after looking at source. The timer
starts before launching the selected window and ends when the answer command
reads the elapsed time. Thus it includes launch and observer entry time.
Use one machine in one session without rebooting. The runner rejects times
above one day. An interrupted or contaminated trial must be reported as such.
Never replace a first answer. Keep the printed receipt digests in order outside
the study directory.

```powershell
.\eva.exe run --tools $tool -- score $dir $batch.pin
```

Scoring requires all 20 first decisions and rechecks the key, displayed files,
start records and answer envelopes. Compare the returned `receipts` with the
retained digests. Local files can be rewritten by their owner. The tool does
not authenticate the facilitator, establish participant independence or
guarantee that source access was reported correctly.

A passing observed round requires zero approvals of the other three conditions,
at least 18 correct first decisions without opening source, and a median of at
most 120,000 ms over all 20 times. For an even count take the mean of the two
middle values. Keep a separate count of source openings and disclose any
protocol deviations. Publish aggregate results only with authorization. Never
commit study folders, identifying information or participant answers.
