# Behavior review and acceptance in EvaScript

The `review` command below covers the original shipping change. For independent verification across arbitrary project modules, see [batched acceptance](audit.md).

`eva review` runs a candidate and a baseline on the same ordered inputs. An independent specification says what each result should be. This catches a missed change even when the two implementations agree.

[Run the shipping demo](../examples/shipping-review/README.md) · [Read the library](../stdlib/review.eva) · [See the test cases](../tests/aot/review.eva)

This page covers `eva review file.eva`, which reads its inputs from the local project. For independently approved inputs and single-case replay, see [protected acceptance in EvaScript 1.7](guard.md).

## A minimal review

Save this as `fee.eva`. The last expression is a suite. The CLI supplies the verifier and determines the exit code.

```eva
(import "std/review" :as review)

(fn before [x] (if (>= (first x) 50) 0 8))
(fn proposed [x] (if (> (first x) 40) 0 8))
(fn rule [x]
  (review/expect "member-free-from-40" (if (>= (first x) 40) 0 8)))

{:name "Member shipping"
 :domain "Member orders at 39, 40 and 41 CNY"
 :inputs [[39] [40] [41]]
 :baseline before :proposal proposed :spec rule}
```

```powershell
.\eva.exe review fee.eva
.\eva.exe review fee.eva --json
.\eva.exe review fee.eva --json --all
```

The first run reports `MISSED #1` at `[40]`, where both implementations charge 8 and the specification requires 0. At 41 the change is intended. At 39 the old fee is still correct. Replacing `>` with `>=` in `proposed` makes all three cases pass.

## Contract for `std/review`

A suite uses keyword fields. Unknown options, malformed specifications and empty domains make the review incomplete.

| Field | Contract |
| --- | --- |
| `:name` and `:domain` | Nonempty strings of at most 256 characters naming the review and describing its scope. The actual scope comes from `:inputs`. |
| `:inputs` | An ordered vector or list of 1 to 4096 distinct input vectors. The index starts at zero. |
| `:baseline` | A pure, deterministic function of one input vector, returning the previous result. |
| `:proposal` | A function with the same signature, returning the proposed result. |
| `:spec` | A separate function of the input. Return `(review/expect "rule-id" value)` or `(review/question "rule-id" "Which rule applies?")`. Rule IDs and question text have the same length limits as the name. |
| `:budget` | Optional integer from 1 to 1000000, default 100000. Each callback gets a fresh budget of instrumented EvaScript execution steps. This is separate from the process time limit. |

The verifier evaluates the specification, baseline and proposal in that order. The specification never receives the other two results. A question still records both behaviors and does not assert an expected value.

Inputs and results may contain `nil`, booleans, numbers, strings, vectors and maps with string or keyword keys. The data check starts at depth zero for each input vector and callback result, including the specification wrapper. It rejects values deeper than 32 levels. Lists inside data, functions, bytes and keyword values are unsupported. Use a string for an enum value.

Comparison uses numeric equality for numbers, exact text for strings, ordered vector elements and unordered map fields. A keyword field `:fee` and a string field `"fee"` have the same JSON name. A map containing both is rejected. The same comparison detects duplicate inputs. Callbacks still receive the original EvaScript data. Choose a consistent map key style when accessing fields. Ordinary EvaScript `=` keeps its existing behavior.

## Reading a row

| Kind | Meaning |
| --- | --- |
| `unchanged` | The old, proposed and expected results agree. |
| `intended` | The result changed as required. |
| `unexpected` | The old result was correct and the proposal changed it. |
| `missed` | The proposal kept an old result that should have changed. |
| `wrong` | A change was required and the proposal produced a third value. |
| `needs_decision` | The specification raised a question for this input. |

The unit is one input vector. For the HTTP example a row compares the entire response map, including status, currency, shipping and total. A failure in two fields of a single response counts once. GET and POST are separate inputs.

## Status and exit codes

| Exit | Status | Condition |
| ---: | --- | --- |
| 0 | `pass` | Every planned input was checked, with zero violations and zero questions. |
| 1 | `fail` | The run completed with at least one violation. There may also be questions. |
| 2 | `needs_decision` | The run completed with open questions and no known violations. |
| 3 | `incomplete` | Invalid suite, interrupted evaluation, compilation error or process failure. |

When several conditions apply, `incomplete` takes priority over `fail`, which takes priority over `needs_decision`. In CI, accept only exit 0. An agent consuming JSON should also validate the schema, status, expected scope and counts. Reject missing, partial or unreadable output.

## Report format

The human summary shows counts and the first example for each nontrivial category. `--all` lists every completed row. `--json` emits one `evascript.review/v1` document, omitting unchanged rows by default. `--json --all` includes them. The counts always cover the full completed prefix.

| JSON fields | Meaning |
| --- | --- |
| `schema`, `name`, `domain`, `status` | Format version, suite labels and final decision. |
| `planned`, `completed`, `remaining` | Input count, number of completed rows including questions, and count still unprocessed. |
| `checked`, `changed` | Completed rows with an expectation, and completed rows where baseline and proposal differ. The latter can include questions. |
| `counts`, `violations` | Six row counts and the sum of `unexpected`, `missed` and `wrong`. |
| `selection`, `rows` | The export uses `changes_and_issues` or `all`. Each row has `index`, `input`, `rule`, `kind`, `before`, `actual` and either `expected` or `question`. |
| `error` | Normally `null`. An interruption records `stage` and `code`, plus the index and valid input when available. |

On a recoverable callback error or exhausted step budget, the native verifier preserves earlier rows and counts the offending input among the remaining ones. If the compiler, suite initialization or child process fails before a report is available, the fallback document contains only `schema`, `status` and `error`. Never interpret absent counts as zero.

To use the same engine inside an application, call `(review/check suite)`. It returns a map with keyword keys, a keyword status and all completed rows. `(review/summary report false)` produces the short text. `(json (review/export-report report true))` exports the full JSON document. The library returns data and leaves the host's exit policy to the application.

## Scope and trust

- The Windows CLI runs a freshly compiled child with a 15-second execution limit. Printing and other guarded effects are disabled while evaluating the suite. The CLI accepts no file-tool or custom host flags.
- Windows and Linux binaries can recover ordinary callback errors. WebAssembly uses the same classification for completed callbacks. A runtime trap or fatal callback error can stop the WebAssembly instance. The host must treat that as incomplete.
- A finite run says only what happened on the declared inputs. The execution budget is a guard against runaway computation. Large results, excessive memory use and native crashes can still interrupt a run.
- Use trusted source and synthetic data. The suite, domain and specification are compiled together with the proposal. Review changes to these inputs independently. Version 1.6 does not enforce ownership of the rules, sandbox hostile source, repair code or grant release approval.
- The report includes supplied names, inputs and responses. Keep private data out of published examples and logs.
