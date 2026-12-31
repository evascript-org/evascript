# Program a decision from a goal

[简体中文](goals.zh-CN.md) · [Project commands](projects.md) · [Learning from behavior](synthesis.md) · [State handoff](evolution.md)

EvaScript 5.0.0-preview.4 can derive a standalone decision function from finite integer domains, constraints and ordered preferences. It works locally with the compiler alone. You supply the meaning of a correct decision. The compiler needs no training cases, prior implementation, network access or API key. English and Chinese rules use a defined grammar.

## Try one order

The [dispatch specification](../examples/continuity/dispatch.goal) gives the allowed inputs and outputs in tuple order. The endpoints of each range are included.

```text
goal dispatch
input stock 0..8
input demand 0..8
output sent 0..8
output left 0..8
require supply: sent <= stock
require request: sent <= demand
require balance: sent + left = stock
maximize sent
budget 500000
```

Use the new compiler in a writable directory. If it is outside PATH, replace `eva` with its absolute path.

```text
eva new Orders --template goal
cd Orders
eva test
eva build
eva goal assets/dispatch.goal --run "[5,3]"
eva goal assets/dispatch.goal --check build/goal/decision.eva
eva pack
```

With stock 5 and demand 3, the result is `[3,2]`. The solver inferred the smaller of stock and demand for the shipment and the larger of zero and stock minus demand for the remainder. This example takes three rounds and five automatically selected examples. The independent judge checks 81 inputs with 81 possible answers each, a total of 6,561 pairs.

Change `maximize sent` to `minimize sent` in the asset and run `eva build` again. The prior decision is feasible but sends one unit too many at `[1,1]`. The project command repairs it. The same order `[5,3]` now ships zero units and leaves five. Restore the original preference to switch back.

A project can specify one `goal` path under `assets/` in `app.json`. Use `assets/dispatch.zh-CN.goal` for the [equivalent Chinese specification](../examples/continuity/dispatch.zh-CN.goal). The generated console app imports `../build/goal/decision.eva` from `src/` and calls its `decide` function. The shipped executable runs without the solver.

Each of `build`, `test` and `pack` checks the current goal first. A correct decision needs no search. For an update the host creates a new file and replaces the generated module only after successful full verification. An invalid, infeasible, ambiguous or over-budget goal stops the build before replacement. Editing the generated source also stops the build. Separate application tests run after the goal step and can still fail. Keep the rules, sources and tests in version control. Exclude `build/`. Changing the number of inputs or outputs requires a corresponding change to the caller and tests and a clean generated module.

## Check a live proposal

Two queues share four slots. Minimize the sum of squared backlogs first. In a tie, favor interactive requests. A running service proposes `[1,3]` for `[2,3]`. It respects capacity and attains the minimum primary cost of one. The answer `[2,2]` has the same cost and handles one more interactive request.

```eva
(import "std/goal" :as g)

(goal capacity
  (inputs [interactive 0 4] [batch 0 4])
  (outputs [online 0 4] [offline 0 4])
  (require :pool (<= (+ online offline) 4))
  (require :live (<= online interactive))
  (require :batch (<= offline batch))
  (minimize (+ (* (- interactive online) (- interactive online))
               (* (- batch offline) (- batch offline))))
  (maximize online))

(let [r (g/observe capacity [2 3] [1 3])]
  (print (get r :detected))
  (if (= (get r :status) :ready)
    (print (g/decide (get r :program) [4 1]))
    (print (get r :witness))))
```

Run `eva run examples/continuity/capacity.eva` for the [complete example](../examples/continuity/capacity.eva). The judge identifies objective 2, seeds the search with that discrepancy, checks 25 inputs and 625 pairs, and releases a replacement. The next request `[4,1]` gets `[4,0]`. An input outside the declared domain returns `nil`.

Observe the proposal **before** updating inventory, saving progress or sending a message. The caller applies an approved decision once. A correct proposal returns `:observed`, which covers this input alone. An incorrect or missing proposal triggers reconstruction. Only a full pass returns `:ready`, a replacement `:program` and a `:decision`. On refusal the caller keeps its old value and withholds the disputed action. The monitor consumes data. It never runs the proposing application or rolls back side effects.

## Standalone commands

Start in the project with its original English rules. Output must be a new `.eva` file in an existing directory.

```text
eva goal assets/dispatch.goal --explain
eva goal assets/dispatch.goal -o build/first.eva
eva goal assets/dispatch.goal --observe "[3,2]" "[1,2]" -o build/fixed.eva
eva goal assets/dispatch.goal --check build/fixed.eva
eva goal assets/dispatch.goal --repair build/fixed.eva -o build/rechecked.eva
```

| Invocation | Effect |
|---|---|
| `eva goal file.goal` | Solve and print a JSON receipt without writing a file. |
| `-o new.eva` | Emit a self-contained module with a single exported function, `decide`. |
| `--run "[5,3]"` | Solve, verify the domain and return a decision. Use a JSON array of decimal integers. |
| `--check old.eva` | Check the generated module and report the first discrepancy without searching. |
| `--repair old.eva -o fixed.eva` | Reuse correct columns and learn replacements for failing ones. The old file stays intact. |
| `--observe "[3,2]" "[1,2]" [-o fixed.eva]` | Inspect a proposed answer from any implementation. Use `null` for a missing answer. A correct observation writes nothing. A full repair can emit a new file. |
| Append `--explain` | Include refinements and program data. Receipts and witnesses can reveal inputs. Review them before sharing. |

The receipt schema is `evascript.goal-result/v1`. The exit code is 0 on success or a correct observation, 3 on contract, verification or file errors. Check and repair accept only canonical generated modules. The reader decodes a restricted expression header, regenerates the entire file and compares it byte for byte, including line endings. It never runs the submitted source. Matching the format gives no authority to run a decision until the current contract is checked.

## Rule reference

| Rule file | EvaScript | Meaning |
|---|---|---|
| `goal plan` | `(goal plan ...)` | Optional title. Named declarations are module-level. An anonymous goal is an expression. |
| `input a -2..8` | `(inputs [a -2 8] ...)` | Inputs in declaration order. |
| `output x 0..8` | `(outputs [x 0 8] ...)` | The solver chooses these outputs in declaration order. |
| `assume valid: a >= 0` | `(assume :valid (>= a 0))` | Input-only precondition. Excludes inputs outside the contract. |
| `require cap: x <= a` | `(require :cap (<= x a))` | Every admitted input needs a feasible output. |
| `minimize a - x` | `(minimize (- a x))` | Compare preferences in declaration order, moving to the next only on a tie. |
| `maximize x` | `(maximize x)` | With no preferences, constraints alone must select a unique answer. |
| `budget 500000` | `(budget 500000)` | One candidate search allowance across all learning rounds. |
| `limit 10000` | `(limit 10000)` | Maximum input/output pairs admitted for verification. |

A UTF-8 rule file uses one declaration per line. A `#` starts a comment. Identifiers use ASCII letters, digits, underscores and common Chinese characters. The first character cannot be a digit. Use distinct names and unique rule labels. Separate logical words from identifiers with spaces.

* Use integer `+`, `-`, `*`, `min(a,b)`, `max(a,b)` and `if(p,a,b)`. Signed literals are written directly.
* Use `=`, `!=`, `<`, `<=`, `>`, `>=`, `and`, `or` and `not`. Infix rules also accept `==`, `≤`, `≥` and `≠`. Precedence is multiplication, addition and subtraction, comparisons, negation, conjunction and disjunction. Use parentheses for complex conditions. Logical and conditional expressions short-circuit.
* In `.eva`, write prefix expressions with English operators and two operands per binary operation. Rule terms cannot call arbitrary functions, perform I/O or expand user macros. A malformed declaration can raise `E_GOAL`. A rule file syntax error supplies a line number, with 0 for a file-level problem.

## Limits and interpretation

Each domain has 1 to 8 columns and up to 4,096 tuples. The full product is at most 1,000,000 pairs before preconditions. Values and evaluated intermediate results must stay in −536,870,912 through 536,870,911. Up to 32 preconditions and constraints combined and 8 objectives are supported. Expressions allow 127 nodes and 16 levels below the root. Each budget defaults to 1,000,000 and accepts 0 through 1,000,000. Text is limited to 32,768 bytes and 128 lines, each with up to 1,024 characters and 256 tokens.

The judge enumerates the outputs and requires one optimum for every admitted input. The learner receives selected disagreements and searches integer expressions, bounds, floor division and guarded branches. Search permits two conditions per output, up to 64 rounds and 128 examples. Generated programs contain no decision table. Correctness covers the declared domain. It cannot tell you if an important constraint is absent. The bounded search can fail even when a solution exists.

| Status | Interpretation |
|---|---|
| `ready` | Full verification succeeded. `examined` counts inputs, `evaluated` counts pairs, `searched` measures search work. `rounds` and `examples` describe learning. |
| `observed` | One decision passed. No replacement. |
| `ambiguous` | Compare `first` with `second`. Add a meaningful tie-breaker. |
| `conflict` | An `infeasible` witness names an input. `blockedBy` counts outputs by their first failing rule. A prior decision can instead fail a constraint, objective, output bound or domain check. |
| `unknown` | Check the pair limit, search budget and available expressions. Withhold replacement. |
| `invalid` or `incomplete` | Check syntax, arithmetic, domain, candidate format and paths. An empty admitted domain is invalid. |

See the [standard library](library.md#stdgoal) for API signatures. Use `maintain` to recheck the full domain before an update and `decide` to reuse the verified program.
