# Expression macros

A function receives evaluated values. A macro receives the unevaluated forms at a direct call and returns **one expression**. The compiler expands calls before type checking, closure discovery and ordinary target lowering. Choose a function for ordinary computation. Choose a macro when the caller needs to control which expressions execute, in what order or how many times.

```eva
(defmacro twice [expression] (list '+ expression expression))
(defmacro 当 [test action & rest]
  `(if ~test (do ~action ~@rest) nil))

(当 true (print (twice 21)))
(当 false (fail "skipped"))
(print '(twice 21))
```

The output is `42` followed by `(twice 21)`. The first `twice` expands to `(+ 21 21)`. The second occurs inside a runtime quote and stays data. Replacing `21` with an effectful call would repeat the effect. Use a local binding for exactly-once evaluation.

```eva
(defmacro double-once [expression]
  `(let [value ~expression] (+ value value)))
(fn read-one [] (print "read") 7)
(print (double-once (read-one)))
```

This prints `read` once, then `14`. See the [inventory example](../examples/macros/README.md) for a complete project and a Chinese walkthrough.

## Declaration, scope and order

- Write `(defmacro name [a b & tail] body)` at module level. The single body is a compile-time syntax expression. Fixed parameters are positional. An optional final `& name` receives the remaining forms as list syntax, including the empty list. Parameters are distinct. Use `export` and `alias/name` for cross-module calls. The module import graph remains acyclic.
- Definitions are collected before expanding that module, so calls can appear before the declaration. A macro name cannot also be a top-level value, function, record or intent. A local variable with the same name takes precedence. Passing a macro as a runtime function is an error.
- Expansion proceeds from the outer call to its result. Unused arguments need valid reader syntax, but no runtime evaluation. Quoting stops expansion. A macro cannot introduce an import, export, definition or other module declaration. This feature applies to ordinary programs. The compiler's restricted systems dialect and kernel inputs have a separate front end.
- In `(-> value (stage extra))` the previous value is the last argument. A pipeline with a macro stage first stores each preceding result in a fresh slot. Even a macro that drops or duplicates that slot cannot change the number of evaluations of the previous stage. The displayed call can contain the implicit slot.
- Identifiers introduced by a template have the definition's module and a fresh scope for each invocation. Reusing a name in that template refers to the same introduced name, subject to the usual lexical rules. An inserted argument keeps its caller's scope. Free references can reach private helpers in the defining module. A caller can intentionally supply the binder and body together. `gensym` makes a distinct identifier even within the same invocation.

```eva
(defmacro bind-once [name init body]
  `(let [~name ~init] ~body))
(defmacro duplicate [form]
  (let [slot (gensym)]
    `(let [~slot ~form] (+ ~slot ~slot))))
(print (bind-once n 6 (duplicate n)))
```

## Template expressions

The body is checked when the declaration is read, including unselected branches. It uses the following closed set of operations. A quoted or generated expression can contain ordinary program calls. Those calls still undergo the normal target and capability checks.

| Form | Result during expansion |
| --- | --- |
| `'form` or `(quote form)` | Literal syntax from the definition. |
| Backtick or `(quasiquote form)` | A template. `~x` inserts a computed syntax object. `~@xs` splices list or vector children into an enclosing list or vector. The long forms are `unquote` and `unquote-splicing`. |
| Parameter, local, number, string, keyword, `true`, `false`, `nil` | A copy of the bound form or the literal syntax. |
| `(list ...)`, `(vector ...)`, `(hash-map key value ...)` | Construct syntax. Vector and map literals in the transformer evaluate their elements. Map keys in the expanded program follow ordinary literal rules. |
| `(first x)`, `(rest x)`, `(count x)`, `(empty? x)` | Inspect a list or vector. The first item of an empty form is `nil`. The rest is list syntax. |
| `(cons x xs)`, `(concat xs ys ...)` | Build a list from syntax elements or sequences. |
| `(let [k v ...] result)`, `(if test yes no)`, `(not x)` | Sequential syntax bindings and branches. Only `false` and `nil` are false. A runtime condition such as `(> n 0)` is a nonempty form. Put `if` inside the emitted template to test its runtime value. |
| `(= x y)` | Compare syntax by kind, spelling or decoded string bytes and ordered children. Ignore locations and scope marks. This is structural equality, so `1` and `1.0` differ. |
| `list?`, `vector?`, `map?`, `symbol?`, `string?` | Unary syntax predicates. `symbol?` excludes literals and keywords. |
| `(gensym)` | A fresh symbol. Bind the result once to reuse it. |

There is no compile-time file, network, process, clock or arbitrary user-function API. A macro can emit another direct macro call. Reading a module still requires reading its declared imports. Treat the generated program with the same care as other source, particularly before granting `--tools` or running it.

## Inspection

```text
eva expand examples/macros/main.eva
eva expand --json examples/macros/main.eva
eva check --json examples/macros/main.eva
eva inspect examples/macros --json
EvaView.exe --expansion examples/macros/expanded.json --step 3 --dump
```

`expand` prints the entry's normalized body and leading imports, omitting consumed macro declarations. It runs neither application initializers nor the application. The text is a reading aid. Copying it back into source would discard marks and module information. Use `check` to verify an entire program for the intended target.

The [JSON format](schemas/expand-v1.json) has schema `evascript.expand/v1`. See the [recorded example](../examples/macros/expanded.json).

- `expansions` contains every invocation in the compilation, including dependencies. IDs start at 1. A parent ID of 0 starts an independent call. `before` and `after` surround one transformation, before recursively expanding the result. Duplicated source arguments may therefore share a source span and have separate IDs.
- `call` and `definition` give the form's path, one-based line and UTF-8 byte column, and byte length. An inserted argument retains its original span. A generated operation points at the call. Out-of-tree locations can reduce to a file name. The report includes source text and literals. Review it before sharing.
- `origins` indexes introduced symbols in the UTF-8 bytes of the decoded `expanded` string. Offsets are zero-based. A `scope` from 1 through 4096 is an invocation ID. Higher values identify fresh compiler or `gensym` names. These are syntax marks, not unique runtime variable IDs.
- `inspect` and EvaView's project index read source. Direct macro uses appear under `references` with `role = "macro"`. This static inventory can include quoted-by-a-macro or discarded arguments. In the sample there are six direct source sites and seven expansion steps.
- EvaView reads saved JSON on Windows. Use `--step N` for one step plus the final body, or omit it for all steps. The viewer checks the record's shape, step order and marked byte ranges. It never follows a source path from that report. The record can be stale. Regenerate after editing. The viewer applies the standard JSON limits to input, including 1 MiB per report. Displayed text and line indexes must fit the document arena. For larger reports use the CLI.

## Limits and verification

The compiler accepts at most 64 fixed parameters and one rest parameter. Expansion has a maximum of 64 nested calls, 4096 invocations, 65,536 generated or copied nodes, 262,144 evaluator operations and 256 levels of form depth. Each generated identifier is limited to 1024 UTF-8 bytes. Introduced identifier storage is bounded at 8 MiB, cumulative copied token bytes at 16 MiB and the aggregate plain display strings at 8 MiB. The compiler's regular source and output limits also apply.

Errors use [structured compiler diagnostics](contracts.md). `E_MACRO` covers transformer and use errors. `E_MACRO_LIMIT` indicates a budget violation. Ordinary name, import, parsing and type failures retain their existing codes. `expand --json` emits a failed check object on a source error, never a successful partial report.

Run `node tests/aot/macros.cjs ./eva.exe ./EvaView.exe` in the Windows SDK with Node installed. The suite executes native and Wasm programs, compares equivalent manual and generated artifacts, checks byte locations and inspects a saved report without opening a window.
