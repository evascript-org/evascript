# State and transactions

Use `std/store` for deterministic tests. A store has a value, revision and schema version.
`transaction state change` passes the old value to the callback. Return `(Ok [next response])`
to advance the revision, or `(Err reason)` to keep the old snapshot. The result is a pair of
store and Result. `compare-and-set` also checks the expected revision. `migrate` applies the
remaining vector of transformations in order. A failure returns Err, leaving the input intact.
In-memory snapshots do not synchronize across HTTP requests.

## Windows SQLite adapter

The optional `--storage` flag links the Windows x64 system driver `winsqlite3.dll`.
The compiler, ordinary executables and the pure preview have no database dependency.
Declare storage on the package which imports `std/sqlite`. Use a writable directory for
the database and its journal. Do not expose a SQL string or a file path from a request.

```eva
(import "std/sqlite" :as sql)

(fn book [db]
  (let-ok [changed (sql/exec db "UPDATE seats SET left_n=left_n-1 WHERE id=? AND left_n>0" ["A"])]
    (if (= changed 1) (Ok "reserved") (Err :full))))

(fn start [db]
  (let-ok [v (sql/migrate db
               [[["CREATE TABLE seats(id TEXT PRIMARY KEY,left_n INTEGER NOT NULL)" []]
                 ["INSERT INTO seats VALUES(?,?)" ["A" 1]]]])]
    (sql/transaction db book)))

(print (sql/memory start))
```

* `memory callback`, `with-db file callback` and `read-only file callback` create one
  scope per invocation. Always return a Result. By default, the physical connection
  closes at scope exit. Statements are finalized and the scope's handle expires
  on success, rejection or caught callback failure. Use the handle only in that
  scope on the same worker. Nested sessions and nested transactions are errors.
* `transaction db callback` uses [BEGIN IMMEDIATE](https://www.sqlite.org/lang_transaction.html),
  a 3 second busy timeout and foreign key enforcement. Ok commits. Err, a callback failure
  or a failed commit triggers rollback when the transaction is still active. Handle busy
  errors in the caller. Keep the transaction short. Each server worker opens its own connection.
* Use authored, single statements. `exec db sql params` accepts uppercase INSERT, UPDATE,
  DELETE, REPLACE, CREATE, DROP or ALTER followed by a space. It returns the change count.
  `query` accepts SELECT or WITH and checks read-only status. It returns a vector of rows,
  each a vector in column order. `one` returns an optional row inside a Result. `scalar`
  requires exactly one row and one column.
* [Bind parameters](https://www.sqlite.org/c3ref/bind_blob.html) with positional `?`.
  Pass a vector of nil, booleans (read back as 0/1), integers in -536870912 through
  536870911, UTF-8 strings without embedded NUL or byte sequences. Unsupported values,
  including floating point columns, return errors. The adapter limits SQL length to 65536
  bytes, bindings to 256, columns to 128, values/encoded rows to 1 MiB and results to 2048
  rows with a 4 MiB scratch check between rows. Page large queries.
* `version db` reads user_version. `migrate db migrations` takes a vector of versions,
  each containing a vector of `[statement bindings]` pairs. It advances all missing versions
  in one transaction and rejects a newer schema. Returning to an older service is a separate
  operation. Keep compatible fields for its read path. Rolling back an executable does
  not undo business events.

See the [booking service](../examples/appointments/README.md). Run
`node tests/aot/appointments.cjs eva.exe EvaView.exe` with the test compiler selected as in
[the check script](https://github.com/evascript-org/evascript/blob/main/tools/check.ps1). The test uses disposable synthetic records.
`tools/appointment-log.eva` writes the before, uncommitted and after snapshots for EvaView
to a new exercise directory. The UI reads the recorded evidence without opening the database.

### Worker connections

A Windows HTTP service can opt in for **one existing, trusted local file**.
Initialize and migrate it before listening. Compile with `--storage`, import
`std/sqlite` and `std/http` and pass `:sqlite-file` to `http/serve`. For
example, the [appointment service](../examples/appointments/service.eva)
includes `(assoc (assoc (http/options 8794) :max-clients 128) :sqlite-file path)`.
Neither setting is required for other HTTP services.

- Matching uses the exact string passed to `with-db` or `read-only`. A different
  spelling, another database or `memory` uses the normal short-lived scope.
  Keep the file and its directory stable while serving. Aliases can bypass the
  local gate. Stop and drain the service before replacing or moving the file.
- Each worker lazily holds at most one read-only and one read-write connection
  for this file. Eight workers can therefore retain 16 handles. Sockets and
  SQLite handles have different lifetimes. Each invocation gets a new scope ID
  even on the same connection. A worker returns `:limit` after 536,870,911
  sessions. Scope IDs are local to that worker.
- `transaction` waits up to three seconds for the service's local writer mutex,
  then uses `BEGIN IMMEDIATE`. SQLite can separately wait up to three seconds
  on a busy file. Other processes still coordinate through file locks.
  Plain `exec` outside a transaction does not acquire this local mutex.
  With `:sqlite-file` present, `:sqlite-reuse false` keeps writer coordination
  but closes every connection at the end of its scope.
- A failed callback, abandoned transaction, failed commit or cleanup error
  retires the connection. A normal business rejection can return a clean
  connection after rollback. Schema-changing statements, including temporary
  table creation, and mutable pragmas conservatively retire it. This check
  also retires a connection after `DELETE`. No prepared statement or query
  result is cached by the adapter.
- SQLite connection-local state such as `changes()` or `last_insert_rowid()`
  can survive reuse. Use a fresh scope without pooling if such state matters.
  Never build SQL or choose a database file from untrusted input.

A graceful stop prints `SQLITE opened=… reused=… closed=… busy=…` for the
configured file. Check `opened == closed` after draining. `reused` counts
borrows of physical connections. A request may use zero or multiple scopes.
An abrupt process termination cannot supply a final counter snapshot.

Run `node tests/aot/worker-storage.cjs eva.exe` to exercise these lifetimes.
The [worker fixture](../tests/aot/storage-worker.eva) creates a deferred
foreign key so the statement succeeds and the commit fails. Two such
requests and a forced engine rollback must discard three writers. The
next two reads share a clean reader and observe no new rows. The check
also covers 15 receives queued behind a long callback, two genuine read
timeouts, a normal stop with a pending read, invalid options and the
transition from small payloads to a 64 KiB response.

### Moving an existing booking to schema 2

The [upgrade fixture](../tests/aot/appointment-upgrade.eva) writes one reservation
and one receipt using schema 1. Its JSON fields have a different order from
the current writer. The [integration test](../tests/aot/appointments.cjs)
injects three failed upgrades on disk. Each attempt changes the schema and
booking inside the transaction before a statement fails. A fresh process
checks the original version, seats, booking and database bytes every time.

Two current services start concurrently on the same schema 1 file. Both must
read the original reservation after the upgrade. A separate reader checks
for one receipt, no new journal events and a single schema transition.
Retrying the old request returns its original result without taking a second seat.
The service compares decoded values. A changed slot with the same key still
returns 409. Once the reservation moves, replaying its original receipt must
leave the new slot intact. The older service can still read it.

The desktop's operation count comes from committed receipts in both versions.
The separate event journal begins at schema 2. An upgraded database can
therefore have two receipts and one journal entry. No old event is invented.

### Concurrent request ordering

Two processes compete for the last seat over 16 rounds. Each round has one
successful booking, one refusal, and two copies each of the retry, move and
cancellation. Both processes then read the free seats. After these 160
requests the database must contain 48 events and 48 receipts.

In a separate lock check, a [test writer](../tests/aot/interrupted.eva) reserves
A and pauses inside its transaction. A running HTTP service must still show
A as free and the pending booking as absent. A competing write must return
HTTP 503 with `busy`. The test terminates the paused writer, restarts the
service, checks the complete state and retries the failed request. After one
more restart the same key must replay the receipt. Exactly one additional
event and one additional receipt may exist.

An [independent client model](../tests/aot/appointment-order.cjs) calculates
availability from the bookings that hold each slot. For each pair of
concurrent requests it tries both possible serial orders and requires one
to explain the entire pair of responses. It also reads both services after
every pair. The generator mixes new requests, repeated keys, conflicting
payloads and cancellation boundaries. A fixed seed controls the generator.
The winning requests depend on the scheduler.

The test runs 256 pairs in four blocks. Each block ends with both writers
closed, a new process reading every booking, revision and counter, and the
read-only fallback looking up every record. This checks the sampled histories.
It cannot establish that every possible interleaving is correct.

### Sustained service check

The [HTTP stability test](../tests/aot/appointment-stability.cjs) starts a real
four-worker service on a private loopback port. It creates one booking and
reschedules it. Each batch repeats both requests, tries an early cancellation
and a conflicting key, then checks the desktop snapshot and seats. The six
requests run concurrently. The database file must remain byte-identical while
these batches run. A new service must read the original state and accept a
720-minute cancellation. A second restart must see the committed cancellation.

The [3.1 observation](measurements/appointments-stability-v3.1.json)
records the matching compiler, service and connection counts. The
[service comparison](performance-v3.1.md) separates this paced check from
sustained load. In a matching **3.1 checkout** or SDK, run
`node tests/aot/measurements-31.cjs eva.exe EvaView.exe --reproduce` to
compare a new build of the service with both saved reports.

The [Windows x64 recording](measurements/appointments-v3.0.jsonl) contains
60 progress samples and the stop counters for the 3.0.0 service. It ran for
3,600,067 ms. All 86,403 responses matched, including the expected conflicts.
The database stayed byte-identical during the retry batches. Both restarts
and all four follow-up responses passed. The final state held three events.

All four workers handled requests. The server reported zero expired
connections, zero handler errors and zero net growth in the request arena.
It reclaimed 1,242,866 KiB cumulatively. The arena counter excludes the OS
working set. The driver paces each batch to measure stability. Use the
[latency samples](runtime.md) for timing comparisons.

In the matching **3.0 checkout**, run `node tests/aot/measurements.cjs eva.exe EvaView.exe --reproduce` on
Windows to check the recorded counts, elapsed intervals and the hash of
the rebuilt service. This verifies the saved data without repeating the hour.

The standard suite uses 16 batches. For an independent hour-long observation,
run the following from the project root on Windows. Node drives the test only.
The long run paces 14,400 batches over at least 3,600 seconds and checks
86,403 responses on the first service plus four across two restarts.
The final line includes the compiler and service digests, expired connections,
handler errors and changes to the request arena. A short run cannot verify
an hour of service. This exercise uses synthetic data and no external endpoint.

```powershell
node tests/aot/appointment-stability.cjs .\eva.exe --hour
```
