# Discover missing state and connect rebuilt modules

[简体中文](discovery.zh-CN.md) · [Synthesis](synthesis.md) · [Handoff](evolution.md) · [Android checks](../tests/aot/discovery-android/README.md)

Two machines show the same numbers and receive the same input. How can they ship different orders tomorrow? EvaScript 5.0.0-preview.3 can ask the current implementation about simulated transitions, identify the state that explains those differences, and reconstruct the next version. Given independent learned programs, it can also infer which program runs first and which state columns each one owns.

## Try it offline

Run in a writable directory with the preview compiler on Windows x64 or Linux x64. The compiler embeds the example, libraries and template.

```text
eva new Relay --template evolution
eva test Relay
eva run Relay/src/discover.eva
eva run Relay/src/connect.eva
eva build Relay
eva synth Relay/assets/school.json -o Relay/build/connected.eva
eva check Relay/build/connected.eva
```

The [packing line](../examples/continuity/line.eva) shows only the shipped count and a clock. In normal operation the rack and its display always match. Let the display be off by one in a simulated state. The planner places the same order twice under those different conditions and rules out the display. It also finds a field that has no immediate effect on shipments. Without the sealing queue it cannot predict the next rack.

| Receipt | What to check |
| --- | --- |
| `:reachable :ambiguous` | Without edits, both `[:display :sealing]` and `[:rack :sealing]` explain the observations |
| `:hidden [:rack :sealing]` | Removing the rack loses a visible result. Removing the sealing queue loses a hidden successor, the next rack |
| Six writers | Two visible coordinates, two private ones, a reply and an ordered outbox. The rack reads the old queue and the queue reads the input |
| 48 probes and 156 comparisons | The live cut and three other starts each contribute 3 + 9 + 27 nonempty histories |
| `:committed :line-v2 :effects []` | The switch sends nothing. The next shipments contain 4, 3 and 5 units. The last receipt is `load-34` |

The [school](../examples/continuity/school.eva) independently rebuilds a training service and a register with no initial samples. It offers the register first to `(compose parts)`. Neither the order nor the state columns are specified. A first trial with zero students leaves several possibilities. The planner compares rival programs and skips one student because they agree. It asks about two instead. Look for `:reason :wire` and `:order [1 0]`. Training runs first and its reply feeds the register. After two probes, the verifier still checks all 39 histories.

## A complete contract

```eva
(fn counter [s x]
  (let [n (+ (get s :total) (get s :increment))]
    {:state (assoc s :total n :increment x :paint (+ 1 (get s :paint)))
     :reply n :effects []}))
(fn display [s] (get s :total))

(evolution meter
  (initial {:total 9 :increment 1 :paint 22})
  (current :old counter display)
  (rebuild :new :numeric [] 50000)
  (inputs [1 2 3]) (depth 3) (budget 1000)
  (discover 32)
  (preserve :total [before after] (= before after)))

(let [s (evolve-start meter) probe (evolve-probe s)
      r (evolve-rebuild s) d (get r :decision)]
  (print (get probe :status) (get probe :hidden))
  (print (get r :status) (get d :examined) (get r :effects)))
```

After either input 1 or 2, the display reads 10. Give both executions the same next input and they show 11 and 12. The program prints `:observed [:increment]` and `:committed 39 []`. The new state leaves out the paint counter.

## Discovery and experiments

* Use a `:numeric` or `:actions` rebuild with empty examples. Add `(discover 32)` to learn the missing coordinates and assemble the writers. Restrict the eligible fields with `(discover 32 [:a :b])`. An empty allowlist permits only the public view. Use `(compose)` alone when the projection is already known.
* The old state must be a map. Automatic enumeration inspects up to 128 keys. At most 16 eligible top-level integer fields are considered. Their keyword names contain 1 to 63 ASCII letters, digits, underscores or hyphens after the colon. The planner sorts the names. A field must remain present and integral across the sample. Public values are integers or fixed-length integer vectors. Integers range from −536870912 through 536870911.
* Both active probes and the verifier check every visited successor, including the last step. A non-map state or a changed public shape yields `:invalid` with a `:state-shape` witness. Its `:scenario` and `:history` locate the failing edge, even if the planner already found a unique route.
* The planner normally chooses among reachable inputs. Only `(intervene [s] predicate)` permits it to change one eligible field by one unit in either direction at the live cut. It tests the declared invariant first and requires the entire public view to stay unchanged. Only opt in when such experiments make sense. The predicate must return a Boolean. Probe, verification and migration callbacks cannot perform external I/O.
* The solver finds sets H with the fewest fields such that equal current view, H and input imply equal next view, next H, reply and ordered events on the observed edges. For each violated pair it branches on fields that distinguish the two predecessors. Each solve can inspect up to a million constraints across the search and its evidence checks. A shortage in either phase returns `:unknown`. Multiple minima give `:ambiguous`. No solution gives `:conflict`.
* `evolve-probe` returns evidence only. The status `:observed` means there is a unique minimum on that sample. Inspect the scenario, history, comparison and optional intervention in `:probes`. A `:separate` experiment targets two field sets. A `:wire` experiment tests two routes. Each entry in `:evidence` identifies a pair that the remaining fields cannot explain after dropping one field. Zero-based `:left` and `:right` index the probes followed by verification `:refinements`. A `:successor` witness names the affected fields in `:predicts`.

## Two ways to compose

* `(compose)` learns a writer for each state coordinate, the reply and the outbox. In `:modules`, `:reads` names old state columns and `:inputs` names numeric input columns. Writers share the same prior state. One invalid output rejects the entire transition.
* `(compose programs)` takes two to six independently learned numeric programs. The solver searches for a serial order and an assignment of disjoint state columns. Each program runs once with one integer input. Each intermediate integer reply feeds the next stage. The last stage supplies the public reply. Events concatenate in execution order. A duplicate ID rejects the whole batch. Inspect each stage's `:state` indices and its `:from` input or previous stage. The `:order` vector gives zero-based indices into the supplied bank. A tie blocks the switch.
* Import `std/synthesis` for `(assemble mode rows budget visible hidden)`, `(link programs rows budget visible hidden)` and `(describe program)`. Each row is `[state input next reply effects]`. State vectors contain the visible fields followed by the fields in `hidden` order. Set `visible` to zero for a public scalar or to the public vector length. State plus numeric input may have up to 16 coordinates. Linking accepts ordinary numeric programs and numeric writer assemblies.
* For either composite form, `step` and `wrap` take full vectors. The `view` of a stamped state returns the original public projection. Use `source` for a standalone receiver with `advance`, `view` and `accepts?`. Store programs and checkpoints with the same care as business data.

The full `evolve-check` receipt and the `:decision` of `evolve-rebuild` include a `:snapshot`. They can retain the original state, input domain and delivery ledger even on failure. Keep full receipts out of public logs. Share only necessary fields such as the status or counts. Review histories for sensitive inputs before sharing them.

## Bounds and refusal

Read `:constraints` for the cumulative comparisons of field constraints across all solves, including refinements. `:peak-constraints` is the highest cost of any single solve. The latter cannot exceed 1,000,000. Constructing the pair table and running the old module have separate bounds.

The literal `discover` limit, 0 through 128, counts only active transition requests to the old module. Paired experiments that separate competing projections take priority. With a bank, discovery can stop early on a unique route. Each planning pass can compare up to 64 unasked edges using rival programs. Up to 16 extra scenarios have independent, initially empty delivery ledgers.

The `rebuild` allowance bounds expression or wiring search. The decision's `:searched` includes the `:planning` cost of exploratory links and predictions. A stage tested on one row costs one unit, including repeated rows. A prediction pair charges both complete chains. A final sample replay runs separately. The `budget` clause limits verification histories. The decision's `:examined` sums comparisons over fitting rounds. The verifier reuses a failing edge to reconsider fields and rebuild, up to 128 rows and 32 rounds. Commit checks the original session again. Calling `evolve-probe` separately spends a separate probe allowance.

Use the returned `:session` after a committed `evolve-rebuild`. Failure, exhausted budgets, tampering and stale approvals leave the live session and ledger unchanged. Retained fields must match the old module at every verified prefix. A finite check may miss longer paths, undeclared inputs or unseen worlds. The host remains responsible for the input domain, persistence and external delivery.

## Reproduce a delayed error

The [three-stage regression](../tests/aot/discovery-chain.cjs) hides two delayed values behind one public total. One incorrect chain passes the first six probes. After `[8 1]`, even its total, reply and notifications still agree. A difference in the next private state yields a `:successor` counterexample and blocks the switch. Run `node tests/aot/discovery-chain.cjs ./eva.exe` at the SDK root with Node.

## Data-only input

The [school observations](../examples/continuity/school.json) follow the [composition schema](schemas/composition-v1.json). Whole-system transitions go in `cases`. Each group in `components` trains a separate program. Omit the groups for independent writers. The CLI sees only these data. A `ready` receipt confirms a fit. A live switch requires a separate contract check. Use a new filename in an existing writable directory. An unavailable path gives `output_unavailable` and an existing destination gives `new_file_required`.
