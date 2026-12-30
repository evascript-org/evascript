# Module handoff in the 5.0 preview

[简体中文](evolution.zh-CN.md) · [Projects](projects.md) · [Queue contract](../examples/continuity/dispatch.eva) · [Receiver](../examples/continuity/receive.eva)

A queue has already served ticket 1. The old implementation holds one vector.
The new one stores incoming and outgoing tickets separately. Both queues look
empty at the switch. Which one will call ticket 2 next? Declare the operations and
the invariants. EvaScript searches for an input sequence that exposes a mistake.

To build a candidate automatically from observations, use the [rebuilding guide](synthesis.md).
The queue below exercises the explicit candidate path.

## Run the example

Check that `eva --version` shows `5.0.0-preview.3`. The compiler embeds the
template and runtime. You can create and build this project offline.

```text
eva new Relay --template evolution
cd Relay
eva build
eva test
eva pack
eva run src/main.eva
eva run src/decisions.eva
eva run src/rollout.eva
```

- `main.eva` finds the shortest failure `[:join :join :serve]`. The faulty candidate
  calls 3 instead of 2. The other candidate passes through depth four. Only the real
  service step emits a notification for ticket 2.
- `decisions.eva` checks two proposals that work separately. Their joint
  requirements eliminate both candidates. Revising one requirement gives one solution.
- `rollout.eva` uses a finite policy to decide whether to switch. New input makes
  an earlier approval stale. The two runs start from the same snapshot with separate histories.
  A failed attempt consumes the right to try in its own history.

## Declare a module

Save the following as `meter.eva` and run `eva run meter.eva`. The new representation
is a map. Change the candidate's addition to `(+ n x 1)` to expose the first reply difference.

```eva
(fn old-step [n x] {:state (+ n x) :reply (+ n x) :effects []})
(fn old-view [n] n)
(fn migrate [n] {:count n})
(fn new-view [s] (get s :count))
(fn new-step [s x]
  (let [n (new-view s) next (+ n x)]
    {:state {:count next} :reply next :effects []}))
(evolution meter
  (initial 5)
  (current :v1 old-step old-view)
  (candidate :v2 migrate new-step new-view)
  (inputs [1 2])
  (depth 3)
  (budget 14)
  (preserve :count [before after] (= before after))
  (handoff :meter [state] (= :number (type state))))
(let [live (evolve-start meter) receipt (evolve-check live)]
  (if (= :ready (get receipt :status))
    (let [transfer (evolve-commit live receipt)]
      (print (get transfer :status)
             (get (evolve-step (get transfer :session) 2) :reply)))
    (print (get receipt :status) (get receipt :witness))))
```

A named `evolution` is an exportable declaration. An anonymous expression can
capture locals. Plans, sessions and proposals are opaque `:evolution` values.
The compiler checks structure, unique tags, limits, statically known arities and
some forbidden operations through the direct call graph. Use `eva check --json meter.eva`
for `E_EVOLUTION` diagnostics with locations. On Windows, `eva inspect meter.eva --json`
indexes the declaration and its rules.

| Clause | Meaning |
| --- | --- |
| `initial`, `current` | Starting state, current version, a two-argument step and a one-argument projection. |
| `candidate` | Each of 1 to 32 alternatives supplies a version, a migration from the current state, a step and a projection. |
| `rebuild` | Replace all explicit candidates with one new label, a mode, observations and an expression budget. Use `evolve-rebuild` for automatic approval and commit. |
| `discover` | [Probe missing fields](discovery.md) before learning a replacement. Only a full check can approve it. |
| `intervene` | Permit guarded one-field edits to simulated states during discovery. |
| `compose` | Learn separate writers or infer the order and state columns of a supplied bank of programs. |
| `scenarios` | With `rebuild`, check up to 16 additional starting states with independent ledgers. |
| `inputs`, `depth`, `budget` | Declare 1 to 16 distinct inputs. Depth and budget are integer literals in 1 to 16 and 0 to 1,000,000 respectively. |
| `preserve` | Supply 1 to 64 Boolean rules over `[before after]` or `[history before after]`. The two views are checked at the empty history and after each prefix. |
| `handoff` | An optional channel and a predicate validating incoming state for this version. |

A step takes a state and one input. It returns exactly `:state`, `:reply` and
`:effects`. Effects form a vector. Each entry has exactly two fields, as in
`{:id "served-2" :value 2}`. IDs must be nonempty strings. Replies
and ordered effects must match even if all custom rules pass. Inputs, replies,
effects, observations and checkpoint views compare by representation, including
the order of map keys. Ordinary `=` keeps its map equality semantics.

## Read a decision

`(evolve-start plan)` creates a session. A successful `(evolve-step live input)`
returns the next `:session`, `:reply` and `:effects`. It has no success status field.
A malformed result, duplicate ID within a batch or previously issued ID invalidates
the step. The old session remains usable and the entire effect batch is discarded.
The application controls real inputs and delivers the returned effects.
The declared input set bounds the search.

`(evolve-check live)` first checks the switch point, then histories in order of
length and declared input order. Each nonempty history checked against a surviving
candidate costs one unit. Replaying prefixes adds no charge. Two inputs through
depth three cost 14 units for one candidate that passes. This budget does not
limit elapsed time.

| Status | Interpretation |
| --- | --- |
| `:ready` | One candidate passed. `:chosen` names it. `:migrated` is the state at the switch, before future inputs. |
| `:ambiguous` | Several passed. `:witness` reports the shortest projection difference between survivors. A nil history with false `:distinguishable` means no such difference was found. An empty history means the views already differ. |
| `:conflict` | No candidate passed. Read each first failure in `:candidates`. |
| `:unknown` | The budget ran out. `:witness` names the first unchecked pair. `:examined` counts completed pairs. |
| `:invalid` | Check the witness for invalid state, callbacks, rule results or arguments. |

`(evolve-commit live receipt)` checks provenance and repeats the decision.
Only a matching, unique result returns `:committed`. Use the original receipt.
A copied number or serialized report cannot authorize a switch. The caller
must replace its active reference with `:session`. Commit emits no effects.
The new session can continue and be saved. To upgrade again, load the checkpoint
with a plan declaring that version as current.

## Combine requirements

`(evolve-observe live :rule history expected)` binds a required projection after
one exact history to that session. `(evolve-merge a b)` combines proposals from
the same point and deduplicates identical requirements. A conflicting name, a
different origin, more than 64 requirements or an out-of-scope history is refused.
Run `(evolve-check merged)`, then `(evolve-accept live merged receipt)` for
revalidation and commit. Declare persistent requirements in `preserve`.
For a contract with explicit candidates, the solver chooses among supplied implementations. A new candidate can resolve
a conflict if it satisfies the merged requirements. See [the two-author example](../examples/continuity/decisions.eva).

## Transfer to another process

In a built Relay project on Windows, choose a fresh path. The sender replaces an existing file.

```powershell
eva run --tools src/send.eva -- dist/service.evs
eva run --tools src/receive.eva -- dist/service.evs
```

`(evolve-save live)` returns `:saved` and `:bytes` on success. A missing
`handoff` gives `:invalid` with reason `:handoff`. A receiver needs only
`current` and `handoff`. `(evolve-resume plan bytes)` matches the channel
and current version, checks the revision and effect ledger, validates incoming
state and recomputes the view. It returns `:resumed` with a new session on
success. Functions, approval authority and pending actions stay in the original
process. Wasm and Android hosts can transfer the bytes directly.

EVS1 carries nil, Booleans, finite numbers, UTF-8 strings, keywords, bytes,
vectors, lists, maps, Option and Result. Convert records and symbols first.
Limits are a 4 MiB payload, 131,072 values, 64 levels and 4,096 entries per
map, including the ledger. The outer vector counts as one level. State and
projection each count toward the total. CRC detects damage. Use trusted storage and prevent
concurrent writes and replay of old snapshots.

An empty ledger may be valid for a different history. If the application requires
a past event to have been recorded, check that condition before continuing.
You can try a step against the immutable session and discard the trial and its
effects. Only deliver effects from an accepted, real step.

## Plan a switch

`(import "std/policy" :as p)` accepts a finite model with string keys.
Provide `"schema" "evascript.policy/v1"`, `states`, `initial`, `mustReach` and
`actions`. The fields `rules`, `used` and `budget` are optional. Enumerate every possible
result of each action. All branches must reach an allowed terminal state in
finite time. A retry loop that could run forever fails this test.

- `(p/solve model)` returns `:ready` with `:proof` only after independent
  verification. Other outcomes include `:conflict`, `:ambiguous`, `:unknown` and `:invalid`.
- `(p/verify model proof)` rechecks rules, selection, outcomes and termination ranks.
  `(p/next model proof history)` takes completed `[[action outcome] ...]` pairs
  and returns an `:action` or `:terminal` decision. The host must persist any
  shared `:once` token before acting, even if the action will fail.
- [The rollout program](../examples/continuity/rollout.eva) switches only its declared
  queue session. The host controls deployment and external side effects.

## Migrating from 4.0

- Rename functions, parameters and locals called `evolution`. This form is reserved.
  The keyword `:evolution` remains valid. Locals can shadow functions such as `evolve-step`.
- `intent` checks records, Option and Result recursively. Replace nested function
  values with data in submitted answers.
- Programs containing an `evolution` declaration or expression distinguish a
  SQLite connection handle from the integer it displays. Pass the original handle
  to database functions within the current callback. Only transfer data.

## Scope and verification

This is a bounded, synchronous, single-writer protocol. Old immutable references
can still be used to fork a history. The application owns locking, durable delivery
and recovery. A passing check only covers the declared histories. This protocol
does not hot-patch arbitrary native code. Keep callbacks pure. Forbidden dynamic
operations, live resource handles and runtime faults can stop the process or
host call. Isolate failures in a separate process with a trusted last checkpoint.

For independent checks with Node, run `node tests/aot/evolution.cjs ./eva.exe`,
`node tests/aot/evolution-models.cjs ./eva.exe` and
`node tests/aot/policy-models.cjs ./eva.exe`. The [Android handoff test](../tests/aot/evolution-android/README.md)
separates source generation from optional device execution.
