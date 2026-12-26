# A short tour of EvaScript

[Language contract](language.md) · [Standard library](library.md) · [Program diagnostics](contracts.md) · [Upgrade guide](migration.md)

Build `eva.exe` using the [quick start](../README.md#build-on-windows-x64). Every linked example is a plain UTF-8 file. Run it with `.\eva.exe run <file.eva>` from the checkout.

The [record and result guide](records.md) adds an optional typed boundary to these forms. Run the [booking example](../examples/booking/README.md) to follow a failed request into EvaView.

Run `.\eva.exe debug examples/booking/main.eva` to step through the native program, or evaluate `(trace (your-function input))` to get the value and steps as data. The [debugger guide](debug.md) explains both options.

## Read from the first word

In `(* 6 7)` the first word names the operation and the rest are its arguments. Square brackets form vectors, braces form maps, and a leading colon denotes a keyword. Strings and keyword keys are distinct.

```eva
(def order {:amount 42 :member true})
(fn threshold [member] (if member 40 50))
(let [amount (get order :amount)
      minimum (threshold (get order :member))]
  (print (if (>= amount minimum) 0 8)))
```

This program prints `0`. Change `true` to `false` to see `8`. A semicolon starts a comment. `let` evaluates bindings in order, so later bindings can use earlier ones. A function returns its last expression.

## Pass a function

[Closures](../examples/closures.eva) capture the environment in which they were created. [Callbacks](../examples/callbacks.eva) use functions to select rules at run time. [Quoted expressions](../examples/quote.eva) let you manipulate a list as data.

```eva
(fn add [n] (lambda [x] (+ x n)))
(print (map (add 10) [1 2 3]))
```

Use `cond` for ordered conditions. Use `match` for cases selected by a value. The HTTP example [matches customer groups](../examples/server/routes.eva) and returns a 404 for an unknown group.

## Import a module

[The module example](../examples/modules/main.eva) imports two functions named `total`. Each is addressed through an explicit alias, `cart/total` or `express/total`. A module exposes its public names with `export`. Paths beginning with `./` or `../` resolve relative to the importing file.

```eva
(import "std/json" :as json)
(def text (json/encode {:amount 42 :member true}))
(print (get (json/decode text) "amount"))
```

JSON object keys decode to strings. [The router](../stdlib/router.eva) handles method and path matching. [The offline API check](../examples/server/check.eva) calls this same route table without opening a socket.

## Describe a rule with an intent

The [shipping example](../examples/shipping-rule.eva) declares a finite set of inputs and candidate plans. `predict` describes what a plan does. `example` adds a known answer. `preserve` specifies behavior that must remain unchanged. `constraint` can express an additional requirement on the predicted result.

| Operation | Use it to |
| --- | --- |
| `solve` | Find all candidate plans that meet the stated conditions |
| `verify` | Check one candidate against the declared domain |
| `counterexample` | Find a failure with an input and the violated condition |
| `ask` | Select an input that distinguishes remaining candidates |
| `observe` | Add an answer and return the refined intent |

Try changing `answer` in [examples/intent.eva](../examples/intent.eva) from 0 to 8. Look for a new question. Expanding the declared domain or adding a missing constraint can change the result.

## Build a target

```powershell
.\eva.exe check --stats examples/callbacks.eva
.\eva.exe build --windows examples/hello.eva -o bin/hello.exe
.\eva.exe build --wasm examples/hello.eva -o bin/hello.wasm
.\eva.exe build --linux examples/hello.eva -o bin/hello.elf
.\eva.exe build --web examples/ui/counter.eva -o bin/counter.html
```

The Windows executable runs directly. The WebAssembly module needs host imports. The HTML output includes its browser host. The Linux executable needs a Linux x86-64 environment and execute permission. For a working container see the [Docker example](../examples/server/docker/README.md).

The optional `--tools` flag enables file and build operations. `--host` links a trusted native host. Programs that use these features should be reviewed before execution.
