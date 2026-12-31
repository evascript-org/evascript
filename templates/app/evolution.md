# @NAME@

This console project uses the evolution support built into EvaScript 5.0 preview.
Run these commands from the project directory. Run `eva run src/capacity.eva`
to see a goal recover an allocation that satisfies all hard constraints
but loses a tie on the second objective.

```text
eva build
eva test
eva pack
eva run src/main.eva
eva run src/decisions.eva
eva run src/rollout.eva
eva run src/rebuild.eva
eva run src/discover.eva
eva run src/connect.eva
eva synth assets/school.json -o build/connected.eva
eva check build/connected.eva
eva synth assets/reservations.json -o build/recovered.eva
eva check build/recovered.eva
```

Start with `src/discover.eva`. A packing line exposes only a shipped count
and a clock. When the rack and its display agree, two equally small
explanations survive. Allow a simulated display to be off by one and
EvaScript can test which field predicts the shipment. It also discovers
the sealing queue needed to predict the next rack. Six writers read the
same old state. Verify 156 histories before switching, then watch three
shipments leave in the original order. Edit `permitted` in `src/line.eva`
to restrict the experiments or disable them with `(live false)`.

Run `src/connect.eva` to recover a training service and a register
independently. They arrive in reverse order. The first trial with zero
students leaves several orders possible. EvaScript skips a trial with
one student because the rival programs agree. It tries two students,
infers the order and state columns, and checks all 39 histories before
connecting the first program's reply to the second program's input.
The offline contract in `assets/school.json` produces the same standalone
module from recorded examples. It cannot approve a live switch.

In `src/reservations.eva` the stock service starts with no replacement and
no training examples. The compiler supplies a learner. On each failed
comparison it receives just the observed transition and tries again.
Verification covers three starting states and orders of sizes 1, 3 and 5
through depth three. The switch is silent. Two orders for five units then
reserve five and three, with consecutive receipts.

The separate `synth` command uses the five recorded transitions in
`assets/reservations.json` to produce a standalone module. Use a fresh file
under `build/` each time. A fit alone cannot authorize a switch. Verification
is finite and the host must enforce the intended input domain.

Edit the contract and candidates in `src/dispatch.eva`. The checker compares
surviving candidates with the running queue through four inputs. It drops
the first candidate as soon as it calls ticket 3 before ticket 2.
The independent proposals in `src/decisions.eva` show how to resolve a tie
and why merging two valid observations can leave no valid implementation.
`src/rollout.eva` verifies a finite policy for the cutover, including the
case where a new input invalidates the original approval. The two attempts
use separate histories starting at the same snapshot. Only the queue session
changes. The host owns deployment and durable reservation of external resources.

After building, try a handoff across two processes. Choose a new checkpoint
path in a directory you control. The sender replaces the specified file.

```text
eva run --tools src/send.eva -- dist/service.evs
eva run --tools src/receive.eva -- dist/service.evs
```

The receiver imports only `src/fifo.eva`. It verifies the channel, version,
state and projection, then serves ticket 2. A checkpoint carries data and
delivered IDs. Trust its storage and use a single writer. It is possible to
load one twice. A checksum cannot authenticate the sender or prevent replay.

Keep tests in `tests/`, resources in `assets/`, and generated output under
`build/` and `dist/`. The portable application ZIP is in `dist/packages/`.
