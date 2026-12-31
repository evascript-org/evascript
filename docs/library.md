# Standard library 5.0 preview

[Current inventory](library-v5.json) · [4.0 inventory](library-v4.json) · [Language](language.md) · [Local packages](packages.md) · [Portability](targets.md)

Import a module with `(import "std/collections" :as seq)` and call
`(seq/find even? [1 2 3])` to obtain `(Some 2)`. Each function below shows
parameters after its unqualified name. Function arguments are positional.

The [catalog tool](../tools/library.eva) reads the SDK declarations. Regenerate
its inventory into a fresh file with `eva run --tools tools/library.eva -- catalog.json`.
The [catalog test](../tests/aot/catalog.cjs) checks the committed signatures,
the compiler's module list, and imports on Windows, Linux and WASM. An available
module can still require an entry profile, privileges or a host.

## Module handoff

The compiler provides the [session API](evolution.md) without an import.
Use `evolve-start`, `evolve-step`, `evolve-check` and `evolve-commit` for a single
owner. Use `evolve-observe`, `evolve-merge` and `evolve-accept` for joint requirements.
`evolve-save` and `evolve-resume` transfer state between processes.

Use `evolve-rebuild` to infer and verify a replacement for a contract with a
`rebuild` clause. The [synthesis guide](synthesis.md) describes its bounds.
Call `evolve-probe` to examine [state and wiring evidence](discovery.md)
without requesting a switch.

## std/goal

[Goal programming](goals.md) · [Source](../stdlib/goal.eva)

A compiled `(goal ...)` and the plan returned by `parse` are data.
Only a full `:ready` result carries a verified decision program.
Check the status before installing it.

| Function | Contract |
|---|---|
| `(parse text)` | Translate a UTF-8 rule string into a result with `:plan` or a syntax witness. |
| `(valid? plan)` | Validate the domain and typed terms. Feasibility is checked separately. |
| `(solve plan)` | Infer without examples from the caller, then check every admitted input. |
| `(check plan p)` | Independently enumerate legal answers and compare the program. No search. |
| `(repair plan p)` | Reuse a compatible program or refit its failing columns. No mutation. |
| `(maintain plan prior xs)` | With `nil`, solve. Otherwise recheck or repair. Return a verified program and decision together. |
| `(observe plan xs ys)` | Check one proposed answer or a missing answer (`nil`). A single pass returns `:observed`. A failure triggers a full replacement attempt. |
| `(program? p)` | Check the guarded expression format. |
| `(decide p xs)` | Run the program on an integer tuple. Invalid or inadmissible inputs return `nil`. |
| `(source p)` | Emit a standalone module for a structurally valid program. |
| `(checked-source plan p)` | Verify the plan before emitting. Failure returns `nil`. |
| `(restore text)` | Read an exact canonical module as data or return `nil`. Recheck it before use. |

The rules and learned models are portable. The native host supplies the
`eva goal` file command. The on-device library needs no file access.

## std/synthesis

[Source](../stdlib/synthesis.eva)

`fit mode rows budget` produces a proposal. Use
`assemble mode rows budget visible hidden` to learn separate writers or
`link programs rows budget visible hidden` to infer a serial ordering and
state columns. For composite programs, `describe program` returns the
wiring and `program? program` checks the data format. `bind program` validates it once
and returns the five executable methods below, already bound to the program.
`source program` emits an independent module implementing those same methods.

| Function | Result |
| --- | --- |
| `step program state input` | Transition on the raw state (a full vector for composites) or `nil` |
| `wrap program state` | State stamped with its program or `nil` |
| `accepts? program wrapped` | Whether the stamp and complete state are valid |
| `view wrapped` | Bare projection. Validate incoming data before using it. |
| `advance program wrapped input` | Transition carrying stamped successor state or `nil` |

## std/policy

Choose an action that works for every declared outcome in a finite model.
Review the independently verified proof before applying a [policy](evolution.md#plan-a-switch).

`(solve spec)`, `(verify spec proof)`, `(next spec proof history)`

[Source](../stdlib/policy.eva)

## std/date

Use Gregorian dates in years 1 through 9999. Day zero is 1970-01-01. Values round-trip through `to-days` and `from-days`.

`(leap? year)`, `(month-days y m)`, `(valid? y m d)`, `(to-days y m d)`, `(from-days days)`, `(weekday days)`, `(iso days)`

[Source](../stdlib/date.eva)

## std/time

Compute in UTC seconds, with 86,400 seconds per day. Pass the current time to a rule so a test can choose its own clock.

`(floor-div x base)`, `(seconds hours minutes secs)`, `(minutes count)`, `(hours count)`, `(days count)`, `(split-utc epoch)`, `(pad n)`, `(clock epoch)`, `(expired? now start duration)`, `(remaining now start duration)`

[Source](../stdlib/time.eva)

## std/path

Normalize portable relative paths and join components. The result of `normalize` or `join` is a `Result`. These operations manipulate text without opening files.

`(normalize path)`, `(join dir leaf)`, `(name s)`, `(parent s)`, `(extension s)`

[Source](../stdlib/path.eva)

## std/test

`expect` records an observation. `results` returns counts and failed rows. `run` fails on a failed or empty suite. See [language tests](../tests/aot/language.eva).

`(expect label got wanted)`, `(check ok label)`, `(equal actual expected label)`, `(cases function rows)`, `(results checks)`, `(run checks)`

[Source](../stdlib/test.eva)

## std/ui

Compose immutable views and map input to state changes. Use the Windows host or the WASM browser adapter to mount the returned application. See [EvaUI](evaui.md).

`(grid cols rows gap children)`, `(row tracks gap children)`, `(column tracks gap children)`, `(panel color radius padding child)`, `(label id text size color align)`, `(button id caption action)`, `(metric id source)`, `(input id hint size)`, `(document id size)`, `(part scope name)`, `(component scope render)`, `(limit child min-width min-height max-width max-height)`, `(keyboard window order)`, `(application schema initial view update bind)`

[Source](../evaui/ui.eva)

## std/ui/preview

Create reproducible scenes on Windows with `--tools` in an isolated console harness. See [component capture](evaui.md) for state schema checks and disabled effects.

`(fixture app state)`, `(replay app events)`, `(compatible? old next)`, `(reload old current next)`, `(signature app)`, `(enabled? node)`, `(explore app paths cap)`

[Source](../stdlib/preview.eva)

## std/insight

Create read-only project reports for EvaView. `document` takes a hashing function. `grants` lists target capabilities. A report author cannot approve or deploy through this interface. See [report contracts](contracts.md).

`(metric label value tone)`, `(fact label value detail)`, `(item key title badge tone summary values source)`, `(board kind title note metrics records sources)`, `(document body hash)`, `grants`, `(runs? runs artifacts)`, `(target-view path target expect decision chain product runs stamp)`

[Source](../stdlib/insight.eva)

## std/cli

Available on Windows and Linux. `arguments` returns the program argument vector without the executable name. `options` drops the prefix through the first literal `--` if present. EvaUI replay uses that prefix for host keys. This module grants no file operations.

`(arguments)`, `(options)`

[Source](../stdlib/cli.eva)

## std/store

Represent a test store as an immutable snapshot. A successful change returns `(Ok [next-value response])`. An error keeps the previous state. See [storage](storage.md).

`(memory value)`, `(value store)`, `(transaction state change)`, `(compare-and-set state revision change)`, `(migrate state migrations)`

[Source](../stdlib/store.eva)

## std/memory

Report allocation, compaction and reclaimed bytes for the current execution. The counters describe the Eva arena. See [lifetime and measurement](runtime.md).

`(used)`, `(collections)`, `(reclaimed-kib)`, `(stats)`

[Source](../stdlib/memory.eva)

## std/buffer

Construct bytes in a lexical scope. Borrowers can read them. Freezing as the final result produces ordinary immutable bytes without copying. See [ownership and lifetimes](ownership.md).

`(with name size body & more)`, `(borrow name source body & more)`, `(size name)`, `(read name index)`, `(write! name index value)`, `(freeze name)` are macros.

[Source](../stdlib/buffer.eva)

## std/compute

Extract byte columns, measure them or combine two immutable byte strings. See [SIMD and independent maps](compute.md).

`(column-u8 data stride offset)`, `(sum-u8 data)`, `(count-u8 data byte)`, `(add-u8 left right)`, `(xor-u8 left right)`

[Source](../stdlib/compute.eva)

## std/extension

Call an operation supplied by the embedding host. Requires [library ABI 1](extensions.md).

`(call method payload)` accepts a UTF-8 method and either text or bytes. The result has the same kind as the payload. A declined operation returns `nil`.

[Source](../stdlib/extension.eva)

## std/sqlite

Open scoped database handles on Windows with `--storage`. Statements use bound parameters. Return a `Result` from a transaction callback to select commit or rollback. See [transactions and migrations](storage.md).

`(with-db path body)`, `(read-only path body)`, `(memory body)`, `(transaction db body)`, `(exec db sql params)`, `(query db sql params)`, `(one db sql params)`, `(scalar db sql params)`, `(version db)`, `(migrate db migrations)`

[Source](../stdlib/sqlite.eva)

## std/collections

Eager sequence operations run callbacks in order. `find` returns an `Option`. `zip` stops at the shorter length. `unique` keeps the first occurrence.

`(indices length)`, `(reverse xs)`, `(concat items)`, `(append xs x)`, `(map-indexed f xs)`, `(flat-map f xs)`, `(zip a b)`, `(find predicate xs)`, `(every? f xs)`, `(any? f xs)`, `(contains? xs v)`, `(unique xs)`, `(group-by key xs)`, `(index-by key xs)`

[Source](../stdlib/collections.eva)

## std/review

Compare prior, observed and expected behavior. Keep an unanswered question separate from a failed expectation. See [review](review.md) and [the larger batch protocol](audit.md).

`(expect rule value)`, `(question rule text)`, `(check definition)`, `(summary out all)`, `(export-report out all)`, `(classify before actual expected)`

[Source](../stdlib/review.eva)

## std/json

`parse` returns a map with `:ok` and either `:value` or error details. `decode` fails on malformed input. `encode` emits portable JSON. [Wire rules](http.md) include numeric and input limits.

`(parse input)`, `(decode input)`, `(encode value)`, `(value? v)`

`value?` tests that the value has a JSON representation, including string keys on nested objects.

[Source](../stdlib/json.eva)

## std/router

Build a route handler from method, pattern and handler triples. Response helpers specify the status and body. Routing can run without a socket. See [HTTP](http.md).

`(routes specs)`, `(parse-target target)`, `(encode-component value)`, `(reply status body)`, `(text status body)`, `(binary status body)`, `(with-headers response headers)`, `(content-type? request expected)`

[Source](../stdlib/router.eva)

## std/task

Run a group of jobs with dynamic scheduling and scoped FIFO channels on Windows or Linux x64. `spawn` is a macro. `await-all` starts a group and joins it. See [tasks and channels](tasks.md) for capacity, timeouts and error handling.

`(spawn expression)`, `(run workers f items options)`, `(await-all workers jobs options)`, `(checked group)`, `(map-ordered workers f items)`, `(send id value)`, `(try-send id value)`, `(receive id)`, `(try-receive id)`, `(close id)`, `(id)`, `(worker)`, `(width)`, `(thread-id)`, `(cancel)`, `(checkpoint)`

[Source](../stdlib/task.eva)

## std/parallel

Run independent work in a Windows or Linux x64 console program. `run` preserves input order with individual status and accounting. Cancellation is cooperative. See [tasks](runtime.md) and [isolation](parallel.md).

`(auto-stats)` reports automatically batched maps. `(schedule workers f items options)`, `(job-id)`, `(transmit id value wait)`, `(take-message id wait)` and `(close-channel id)` implement the lower-level operations used by `std/task`.

`(clock-ms)`, `(elapsed-ms start)`, `(sleep-ms ms)`, `(map workers f items)`, `(try-map workers f items)`, `(all workers tasks)`, `(try-all workers tasks)`, `(cpu-count)`, `(worker-id)`, `(worker-count)`, `(thread-id)`, `(run workers f items options)`, `(checkpoint)`, `(cancel)`, `(micros)`, `(elapsed-us start)`

[Source](../stdlib/parallel.eva)

## std/http

Serve a callback in a Windows or Linux console program. `options` reads port, request cap, idle seconds and worker count. Use port zero to let the OS allocate a loopback port. See [the HTTP contract](http.md).

`(options default-port)`, `(serve config handler)`

[Source](../stdlib/http.eva)

## std/http/client

Use the Windows HTTP client in a console or a standard desktop application. The [live desktop](../examples/appointments/desktop.eva) checks its endpoint and the reply before updating state.

`(request options)`, `(get url)`, `(post-json url value)`

[Source](../stdlib/http/client.eva)

## Intent operations

An `intent` declaration enables the following unqualified operations. The
[example](../examples/intent.eva) supplies its own finite choices and examples.

`(solve plan)`, `(ask plan)`, `(observe plan xs answer)`, `(verify plan option)`, `(counterexample plan option)`, `(predict plan option xs)`, `(diff plan before after)`

## Built-in functions

The number after a name gives its accepted argument count. A plus allows more
arguments. The JSON inventory stores each row as `[name, minimum, maximum]`,
with `-1` denoting an open upper bound. Argument counts alone do not validate
value types or map key/value pairs.

### Core

`+` 0+, `-` 1+, `*` 0+, `/` 1+, `%` 2, `sum` 1, `even?` 1, `odd?` 1, `<` 2+, `<=` 2+, `>` 2+, `>=` 2+, `=` 2+, `not` 1, `type` 1, `str` 0+, `print` 0+, `fail` 1, `list` 0+, `vector` 0+, `cons` 2, `first` 1, `rest` 1, `count` 1, `empty?` 1, `get` 2–3, `assoc` 3+, `slice` 2–3, `map` 2, `filter` 2, `reduce` 3, `apply` 2, `path-join` 1+, `path-dir` 1, `path-name` 1, `starts?` 2, `ends?` 2, `split` 2, `replace` 3, `json` 1

### Binary operations

`bytes` 0+, `utf8` 1, `decode-utf8` 1, `base64` 1, `u16le` 1, `u32le` 1, `f64le` 1, `read-u16le` 2, `read-u32le` 2, `read-f64le` 2, `crc32` 1, `gzip` 1

Little-endian operations work on byte sequences. See [byte-level examples](../tests/aot/binary.eva).

### Trusted Windows tools

`args` 0, `sdk-dir` 0, `read-bytes` 1, `read-text` 1, `write-bytes` 2, `write-text` 2, `file-size` 1, `file?` 1, `dir?` 1, `exists?` 1, `absolute` 1, `mkdir` 1, `list-dir` 1, `compile-file` 3–4, `compiler-step` 1, `review-file` 2, `sha256` 1, `compiler-digest` 0, `tool-env` 1, `create-text` 2, `create-directory` 1, `plain-path?` 1, `read-limited` 2

`--tools` grants file access and build operations. Only run trusted scripts.
`compiler-step` takes a vector of compiler arguments and returns the exit code
of a child command from the same compiler. It supports `self`, `package`,
`check`, `build`, `run --tools`, `trace`, `timeline run`, `timeline verify`
and `audit check ... -o new-file`. [Timeline execution](timeline.md) runs trusted project code.
Each argument is passed directly without a shell. The audit command suppresses
the duplicate console report. Check both its exit status and the new file.
Tracing starts the specified program. Only use trusted sources.
See [SDK construction](../tools/make-sdk.eva) and [the independent replay](../tools/recheck-appointments.eva).
`compile-file` accepts direct targets and an optional trusted Windows desktop
host. Prefer `package build` when the source tree has an approved lock.

`write-text` and `write-bytes` may replace files. Use `create-text` and
`create-directory` when the destination must be new. A process with these
capabilities runs with the user's privileges. An ordinary project index or a
saved EvaView report is inert.
