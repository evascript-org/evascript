# Records, optional values and checked results

[预约取消演示与中文操作指南](../examples/booking/README.md) · [Language tour](tour.md) · [Project index](project-index.md)

Since 2.2 you can put a contract around one input boundary and keep the rest of a program dynamic. The [booking example](../examples/booking/policy.eva) computes cancellation fees from an appointment. At 719 minutes a member pays. At 720 the same member can cancel for free. A request carrying the string `"720"` reaches neither decision.

## Try a complete program

Save this as `example.eva` and run `.\eva.exe run example.eva`. It needs no host, file privileges or network connection.

```eva
(import "std/json" :as json)

(record Request {:minutes Int :note (Option String)})

(fn describe [[r Request]] :returns (Result String Map)
  (let [{:minutes m :note note} r]
    (if (< m 0)
      (Err {:field :minutes :code :in-past})
      (Ok (match note
            (Some text) (str m " / " text)
            (None) (str m))))))

(fn preview [raw] :returns (Result String Map)
  (let-ok [r (decode-record Request raw)]
    (describe r)))

(print (json/encode (preview {"minutes" 720})))
(print (json/encode (preview {"minutes" "720"})))
```

The first output has `ok=true` and `value="720"`. The second has `ok=false`, `field="minutes"`, `code="type"`, `expected="Int"` and `actual="string"` inside its error. Changing the first match to handle only `Some` gives an incomplete match diagnostic on the match line, even with no calls to `describe`.

## Declaring and constructing a record

```eva
(record Ticket {:id String
                :state (Enum "open" "closed")
                :note (Option String)})
(def ticket (Ticket {:id "T1" :state "open"}))
(print (get ticket :note))
(export Ticket)
```

- A record is a top-level declaration. Export its name like a function. With `(import "./types.eva" :as t)`, use `t/Ticket` for the type, constructor and decoder. Two declarations with identical field names are distinct types.
- The constructor takes one literal map with keyword keys. It checks field names, required fields and known value types. A present optional argument must already be a tagged value, such as `:note (Some "Window")`. Omitting it creates `(None)`. Initializers run once in written order. Fields are stored and serialized in declaration order.
- Use `get` with a literal keyword or destructure in `let`. The right-hand expression is evaluated once. Destructuring needs a known record type. A read with a default evaluates the default eagerly, just like an ordinary `get`. Record values are immutable. Construct a new value to change a field.
- Equality includes the declaration and field values. `count` includes absent optional fields. `type` reports `:record`, `:option` or `:result` for these values. The runtime preserves their tags in closures, collections and native worker results.

The type vocabulary includes `String`, `Keyword`, `Bool`, `Int`, `Number`, `Vector`, `Map`, `Nil`, `Any`, record names, `(Enum "a" "b")`, `(Option T)` and `(Result T E)`. `Int` covers the native tagged range −536,870,912 through 536,870,911. Integral values such as `1.0` fit. Use `Number` for wider or fractional values. `Vector` and `Map` check only the container kind. Declarations allow up to 128 fields, 128 distinct enum strings and 32 levels of type nesting. Recursive record declarations are rejected.

## Function boundaries and branching

`(fn f [[a Int] b] :returns (Result Int String) ...)` annotates `a` and the result. Parameter annotations and the return annotation are independent. Direct calls check known arguments, including across module imports. The compiler tracks record types in local bindings, field reads and earlier functions with a single known shape on all paths. Annotate exported signatures for forward, recursive and higher-order use. Unknown facts remain dynamic. A runtime mismatch at a declared function boundary halts with an expected-type diagnostic. For recoverable user input use `decode-record`.

| Expression | Meaning |
| --- | --- |
| `(Some v)`, `(None)` | Presence or absence. `(Some false)`, `(Some 0)` and `(None)` are distinct. |
| `(Ok v)`, `(Err e)` | Success or failure with an arbitrary payload. |
| `(match r (Ok x) x (Err problem) problem)` | Evaluate the subject once. The binding is local to the selected arm. |
| `(match opt (None) 0 (Some n) n)` | Either order is allowed. Use `_` for an unused payload or a final wildcard arm. |
| `(let-ok [a first-result b (next a)] (Ok b))` | Evaluate left to right. The first `Err` skips later initializers and the body. A successful body must also produce a result. |

A closed match must cover both variants or all members of its declared enum, unless a final wildcard covers the rest. Duplicate, mixed-family, malformed and unreachable alternatives fail the check. Legacy literal `match` and `cond` remain available. A constructor pattern binds one payload. Use a nested `match` or field destructuring for deeper patterns. A program can still ignore a result entirely. The checker does not prove that every error in a program is handled.

## Turning external data into records

After importing `std/json` as `json`, use `(json/parse text)` for untrusted JSON syntax. It returns a map with `:ok` and either `:value` or an error and byte offset. Pass its successful value to `(decode-record Ticket raw)` to check the structure. The latter returns `(Result Ticket Map)`. A domain rule can use the same `Err` path for a different code, as the [cancellation policy](../examples/booking/policy.eva) does.

| Input at the record boundary | Result |
| --- | --- |
| Missing required key | `:missing` |
| Omitted optional key | `(None)` |
| Present optional value of the right type | `(Some value)` |
| JSON null | `:null` unless the payload admits `Nil` or `Any` |
| Incompatible value, including a numeric string | `:type` |
| Unknown enum value | `:enum` |
| Both `:id` and `"id"` in one map | `:duplicate` |
| Extra key | `:unknown-field` |

The decoder accepts either string or keyword field names, checks declared fields in order, then checks extras. It returns the first problem with `:record`, `:field`, `:code`, `:expected` and `:actual`. For a non-map input the field is `nil`. JSON string values stay strings. In particular they do not turn into keywords by guessing.

JSON omits absent optional record fields and unwraps present ones. Outside that field position, options encode as `{"some":false}` or `{"some":true,"value":...}` and results as `{"ok":true,"value":...}` or `{"ok":false,"error":...}`. Nested record and tagged payloads are reconstructed where the declared type requests them. Ordinary maps are kept as maps. Stringifying a value with `json` does not carry the record's nominal identity.

## Following a field in EvaView

```powershell
.\eva.exe run examples/booking/main.eva
.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free
.\EvaView.exe --folder examples/booking --graph fields --page failures --case 7
.\EvaView.exe --folder examples/booking --graph fields --case 5 --dump | Out-String
```

1. Select `Quote.free` in case 2. Its declaration is in `types.eva`. The trace shows the reads of `Booking.minutes` and `Booking.member` and the decision in `policy.eva`. Choose case 1 for 719 instead of 720.
2. Compare missing, null and string inputs in cases 5–7 with the checked-in customer in case 10. The first three stop at the boundary. Case 10 passes validation, reads the fields and exits through a business rule. An em dash means that no value was observed for that field.
3. Click a line badge to open the corresponding source. Ctrl+5 returns to the selection. Up and Down select cases. Page Up and Page Down select fields. F5 rebuilds the project index and loads the report again.

`--case` uses the original one-based case number even when filtered. `--field` accepts `Record.name` or the first matching bare field name. `--dump` produces `evascript.field-view/v1`, including the current record, value, presence, result, events and evidence status. `--project-json` is a separate, static export.

### What was observed

`(explain expr)` evaluates its argument once and returns `{:value ... :events [...] :truncated ...}`. A nested call gets its own observations. Each scope retains at most 512 events. A trace is local to that execution. It is neither continuous tracing nor a proof about all possible inputs.

| Origin | Included information |
| --- | --- |
| Declared | The static [project index](project-index.md) supplies the owner, name, type and field location, even without a run. |
| Inferred | A read through a statically known record carries the field type inferred by the compiler. A dynamic map lookup offers no such fact. |
| Observed | Decode, present or absent input, reads, construction, variant creation, selected result or option arm and rejection events record what happened for one input. |
| Supplied by the author | `(observe-field booking [:minutes :member] :free (>= minutes threshold))` evaluates the expression once, returns its value and records the named links. A single source can be written as `:member`. Descriptive labels, focus and explanatory text also come from the project. |

With `(trace expr)`, the compiler tracks observed reads through local bindings, calls, captures and record construction. For example, the booking policy derives `Quote.free` from `Booking.minutes` and the `Booking.member` read made by `window`. No `observe-field` appears in the policy. The existing `explain` and `observe-field` forms still accept author-specified links. Neither kind of link proves that every possible influence was captured. The compact timeline shows up to two related inputs. For a clear report, use unique record names and one top-level input object per case. See [automatic tracing](debug.md) for supported events and limits.

### Recording a trusted project

Copy the approach in [report.eva](../examples/booking/report.eva). Invoke it explicitly from the checkout root with `.\eva.exe run --tools examples/booking/report.eva`. This executes code with file privileges. Opening a folder in EvaView never runs this command.

The file `fields.json` at the folder root has schema `evascript.fields/v1`. It contains `title`, a field-name-to-label map, `sources` with a relative `path` and a SHA-256 digest of the original bytes for every indexed project source, and `cases`. Each case supplies `label`, `outcome`, `input`, the serialized `run` from `trace` or `explain`, and optionally `focus` and `detail`. A success contains an object payload. An error contains an object with string `code` and `field`. An event is `[operation, record, field, value, detail, [relativeFile, line]]`. Event lines are one-based. A `trace` result also supplies `steps` for the debugger. Older recordings without steps still support the field view.

EvaView checks the project source list, digests and in-scope navigation locations. Missing, stale, oversized, malformed and truncated reports fall back to static declarations. The report format accepts up to 64 KiB, 32 cases and 128 events per case. The viewer sizes its source list and declaration rows from the project index and available working memory. Locations retain the file and full source line independently. A partial index or external project import also prevents attaching observations. Source checks detect stale inputs. They do not authenticate the author, prove that a run occurred, or pin an external toolchain. Only share traces made with non-sensitive data. They include actual inputs and field values.

## Verification

The [language suite](../tests/aot/shapes.eva) compares typed and untyped decisions for both membership states at every minute from 0 through 1,440. There are 2,882 comparisons, including 722 free cancellations. [Compiler tests](../tests/aot/shapes.cjs) exercise native and WebAssembly execution, ill-typed programs, indirect calls and worker copies. The [viewer test](../tests/aot/booking.cjs) independently checks the generated file and native selections. From a built checkout, run the following in PowerShell.

```powershell
node tests/aot/shapes.cjs .\eva.exe
node tests/aot/booking.cjs .\eva.exe .\EvaView.exe
```
