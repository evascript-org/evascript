# Rebuilding a module from behavior

[简体中文](synthesis.zh-CN.md) · [Handoff and checkpoints](evolution.md) · [Inventory service](../examples/continuity/reservations.eva) · [Five observations](../examples/continuity/reservations.json)

EvaScript `5.0.0-preview.4` can derive a replacement for a running module from its observable transitions. A `rebuild` clause links the local learner. Verification finds a counterexample, feeds one more observation to the learner and tests the next proposal from the original cut. A successful switch returns a new session. Both compilation and learning run offline.

When the public projection loses information, or when several recovered
programs need to work together, use [active discovery and composition](discovery.md).
The inventory example below uses plain `rebuild` with a sufficient public projection.

## Try the inventory service

From a writable directory use the Windows or Linux x64 preview compiler. Replace `eva` with its full path if needed.

```text
eva new Depot --template evolution
cd Depot
eva build
eva test
eva run src/rebuild.eva
eva synth assets/reservations.json -o build/recovered.eva
eva check build/recovered.eva
```

The service starts with ten units and reserves two. At the cut there are eight units left and the most recent receipt is 41. The original module stores a map. Its projection is a pair of integers. The live contract starts with an empty training set. It does not read the JSON file.

| Round | Orders that expose a problem | Observation |
| --- | --- | --- |
| 1 | `[3]` | Five units should remain. The first proposal predicts seven. |
| 2 | `[1 1]` | The second receipt reuses ID 42. |
| 3 | `[3 1]` | The second receipt should be 43. The proposal issues 45. |
| 4 | `[5 5]` | Only three units remain for the second order. The proposal promises five. |
| 5 | All pass | The same program passes 39 nonempty histories at each of three starting states. |

The learned program bounds stock at zero, replies with the smaller of the order and available stock, and increments the serial. This run uses five observed transitions and 142 comparisons across rounds, including 117 in the final round. The switch emits nothing. Two live orders for five then reserve five and three with receipt IDs 42 and 43.

The separate `eva synth` command infers a standalone module using just a file of observations. In this example it produces exactly the same source as the live learner. Pick a fresh `.eva` output path each time.

When a contract fails, `eva synth` reports conflicting row indices or the failing output without echoing the state, input or branch value into build logs. In-process diagnostics can include these values. Keep full review receipts and generated modules in trusted storage.

## Declare a live contract

```eva
(fn move [s x]
  (let [v (+ (get s :balance) (* 2 x))]
    {:state {:balance v} :reply v :effects []}))
(fn balance [s] (get s :balance))

(evolution ledger
  (initial {:balance 8})
  (current :v1 move balance)
  (rebuild :v2 :numeric [] 50000)
  (scenarios [{:balance 0} {:balance 35}])
  (inputs [1 2]) (depth 3) (budget 500)
  (preserve :amount [before after] (= before after))
  (handoff :accounts [s] (= (type s) :map)))

(let [live (evolve-start ledger) result (evolve-rebuild live)]
  (if (= (get result :status) :committed)
    (print (get (evolve-step (get result :session) 2) :reply))
    (print (get (get result :decision) :witness))))
```

- Use one `(rebuild :version :mode rows search-budget)` in place of all `candidate` clauses. Supply a distinct version label. With empty rows the checker asks the current implementation for the first edge. For each failed proposal only the final edge of the failing history becomes a new observation. The learner never receives the original callbacks.
- Optional `(scenarios [old-state ...])` adds up to 16 independent starts. Each uses a separate empty delivery ledger and the same input set, depth and preservation rules. Index 0 denotes the real session. Only its data is migrated. Additional `evolve-observe` requirements apply at that real cut.
- Generated candidates must preserve the exact projection at the cut and after every transition. All `preserve` predicates must also pass. Replies and ordered effects, including field order, must agree. If a hidden field affects future behavior, two transitions can disagree on the same projected state and input. Include enough information in the projection to remove that conflict.
- `evolve-rebuild` checks and revalidates the same immutable live session. On `:committed` use the returned `:session`. The `:program` field contains exportable data. The switch emits no effects. Failure leaves the original session in place. For an explicit approval boundary use `evolve-check` and `evolve-commit`. Combine requirements with `evolve-observe`, `evolve-merge` and `evolve-accept`. Edited, stale or foreign receipts cannot authorize the switch.
- Read `:decision` for the number of fits (`:rounds`), observation count (`:examples`), expression trials (`:searched`), history comparisons (`:examined`), additional starts (`:scenarios`) and ordered `:refinements`. Each independent recheck repeats its own budget. On failure inspect `:witness` for `:kind`, `:history` and, where applicable, `:scenario`.

## What the learner can express

One row is `[view input next-view reply effects]`. The [JSON contract](schemas/synthesis-v1.json) has four keys, `schema`, `mode`, `budget` and `cases`. Strings are data. A file can contain 1 to 128 rows and at most 1 MiB. Numbers must represent exact integers in decimal, even when written with an exponent. For example, `20e-1` is accepted and `1e-324` is refused. Repeated identical rows are allowed. A conflict reports both zero-based row indices.

| Mode | Construction | Domain |
| --- | --- | --- |
| `:numeric` | Infer expressions over state and input together | Each is an integer or a fixed-width integer vector. At most 16 features combined. |
| `:actions` | Dispatch on the exact input and infer expressions from state in each branch | Numeric state, discrete inputs. An unseen action yields `nil`. |
| `:machine` | Guard every observed state and input pair and return constant outputs | Finite transitions only. An uncovered pair yields `nil`. |

Integers and intermediate results must fit −536870912 through 536870911. Vectors contain 1 to 16 integers. Discrete values can also be Booleans, text without ASCII control bytes below 32, or simple keywords in Eva. Text fits 128 UTF-8 bytes. Replies and effect values may also be `nil`. Return at most eight effects per step, each of the form `{:id "receipt-41" :value 2}`. A branch has a fixed effect count and field order at each position. An ID may be constant or a fixed prefix plus a learned unsigned decimal without leading zeros. An empty or duplicate ID, overflow or wrong input shape cannot result in an accepted transition.

The search tries variables, literals, addition, subtraction, multiplication, min and max, including sparse affine proposals. It never evaluates candidate text. All output fields, branches and rounds share the expression budget. Rounds and starts share the history comparison budget. Each budget is an integer from 0 to 1,000,000. A review allows at most 32 fits and 128 observations including counterexamples. `:unknown` means the available search or verification could not finish. A contradiction or failed requirement yields `:conflict`. Bad inputs or invalid current behavior can produce `:invalid`.

## Move into a new process

Import `std/synthesis` as `sy`. Use `sy/fit` to propose a program and `sy/step` to run it on a bare projection. `sy/wrap`, `sy/advance`, `sy/view` and `sy/accepts?` work with stamped state. For repeated calls, `(sy/bind p)` validates the closed program once and returns these five runtime functions. `(sy/source p)` emits ordinary Eva code implementing the arithmetic and guards directly. A separate receiver needs only the generated module.

```text
(import "./recovered.eva" :as g)
(evolution receiver
  (current :stock-v2 g/advance g/view)
  (handoff :depot [state] (g/accepts? state)))
```

Use `evolve-save` after commit and `evolve-resume` in the receiver. Migrated state carries the full canonical program data and the projection. Different programs with the same version label reject each other's state. EVS1 size and type restrictions still apply. Use trusted storage, one writer, an up-to-date checkpoint, an application input policy and idempotent delivery. See the [process test](../tests/aot/synthesis.cjs) and [Android native test](../tests/aot/synthesis-android/README.md).

**Verification covers only the declared starts and finite histories.** Several formulas can fit the same rows. A `ready` result from `fit` or `eva synth` establishes sample replay only. Even a committed formula can be wrong outside the checked range. Reserve independent trajectories for evaluation and choose additional starts that distinguish plausible rules before deploying a returned session.
