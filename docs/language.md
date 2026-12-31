# EvaScript language contract

The original 3.6 contract below remains a reference for ordinary programs.
See [4.0 additions](v4.md) and the [5.0 handoff guide](evolution.md) for the
`evolution` declaration, the eleven session operations, [automatic rebuilding](synthesis.md),
[active discovery and composition](discovery.md) and the finite policy solver.
The compiler also reserves the `evolution` form and reports `E_EVOLUTION` for malformed contracts.

A [goal declaration](goals.md) lowers to typed data. `(goal name (inputs ...) (outputs ...) ...)`
binds a module value. Omit the name to construct an inline goal. The compiler
recognizes this form by its clauses, so ordinary functions called `goal`
can still be used. Constraints have a closed expression grammar. Invalid
goal terms report `E_GOAL`. Import `std/goal` to solve and check them.

This document covers ordinary `.eva` programs. The compiler, EvaView and trusted
platform adapters also use a restricted systems dialect with integer addresses,
native symbols and explicit memory operations. That dialect, the native ABI
and the layout of generated code are implementation details.

Run the [executable specification](../tests/aot/language.eva) with
`eva run tests/aot/language.eva`. The program must print the [expected lines](../tests/aot/language.expected)
in order. The [test host](../tests/aot/language.cjs) compares Windows and WASM.
The [Linux job](../tests/aot/linux-host.sh) builds the same source with its own host.

## Reading a program

A file contains UTF-8 text with an optional initial BOM and no literal NUL byte.
LF, CRLF and CR each advance one line. Commas and whitespace separate forms.
An ASCII semicolon begins a comment that ends at the next line break or EOF.
Names are case sensitive. A string preserves its scalar sequence. There is no
implicit Unicode normalization.

```text
program   = { form }
form      = atom | string | "'" form | "`" form | "~" form | "~@" form | "(" { form } ")"
          | "[" { form } "]" | "{" { form form } "}"
number    = [ "+" | "-" ] digits [ "." digits ] [ ("e" | "E") [ "+" | "-" ] digits ]
digits    = digit { digit }
```

An atom runs up to a separator, delimiter, double quote, apostrophe or comment.
Backtick, tilde and tilde-at introduce [macro templates](macros.md) and
their substitutions. They remain illegal inside atoms. The reader recognizes `nil`, `true`, `false`,
numbers, keywords beginning with `:` and symbols. The slash in a qualified name
separates an import alias and an exported member. Strings use double quotes.
Escapes include `\"`, `\\`, `\n`, `\r`, `\t`, `\b`, `\f` and `\uHHHH`. Surrogate
escapes are invalid in source. Write non-BMP characters directly in UTF-8.
`\u0000` is legal in a string. Host paths must be NUL-free.

Parentheses form a call, special form or empty list. Square brackets create a
vector. A literal map has distinct string or keyword keys. A quoted form is
data. `'(+ 6 7)` and `(quote (+ 6 7))` produce a list with a symbol followed by
two numbers. Use `(apply + [6 7])` to invoke a function on a sequence.

## Modules and scope

```eva
(import "std/collections" :as seq)
(def offset 2)
(fn shifted [x] (+ x offset))
(fn choose [xs] (seq/find (lambda [x] (> x 0)) (map shifted xs)))
(export choose)
```

Imports precede other declarations. A module reference is a relative `.eva`
path resolved at the importing file or a supported `std/` name. Each canonical
module has its own definitions and initializes once. Cycles, duplicate aliases
and undeclared exports are errors. Functions may call later declarations.
Define initialized values before reading them. Top-level expressions and
initializers execute in source order after dependencies.

`defmacro` introduces a module-level [expression macro](macros.md).
The compiler expands direct calls before checking ordinary expressions.
Introduced names retain the defining module and inserted arguments retain
the caller's lexical context. Runtime quote protects the enclosed syntax.

`fn` defines a fixed-arity function. A `lambda` captures its lexical environment.
Parameter names, sequential `let` bindings and pattern variables are local.
A nested binding can shadow an outer one. An earlier closure retains the value
visible at creation. Functions are values and can be passed or returned.
Neither global slots nor local bindings provide a language-level assignment
operator. Modules share data through exports and function results.

## Evaluation

| Expression | Observable behavior |
| --- | --- |
| `(f a b)` | Evaluate the callee, then arguments once, left to right. Check arity before executing the body. |
| `(let [a x b y] body ...)` | Evaluate `x`, bind `a`, evaluate `y` with `a` visible, then evaluate the body. |
| `(do x y)` | Run both forms in order and return the last value. An empty `do` yields `nil`. |
| `(-> x (f a) (g b))` | Compute `x` once and append each intermediate value as the **last** argument. The result is `(g b (f a x))`. |
| `(if p x y)` | Evaluate only the selected branch. Missing else yields `nil` on a false test. |
| `(and a b)` and `(or a b)` | Short-circuit and return the deciding operand or the last operand. Empty forms return `true` and `false` respectively. |
| `(cond p x q y :else z)` | Evaluate conditions in order until the first truthy one. The default must be last. No selected arm yields `nil`. |
| `(match x 1 a 2 b _ c)` | Evaluate `x` once. Select a matching literal or the final default. An unmatched scalar without a default yields `nil`. |
| `(get xs k fallback)` | All three arguments evaluate even on a hit. Use the fallback only for absence. |
| `(fail message)` | Terminate this evaluation with a runtime failure. A worker or request boundary may contain the failure. |

Only `nil` and `false` are falsey. Zero, empty text, empty collections and
`(None)` are truthy. Vector elements, map values and record constructor values
evaluate in written order. A direct named self-call in tail position can reuse
the frame. See [runtime limits](runtime.md) before relying on bounded space.

## Values and numbers

- Numeric operations use finite binary64 semantics. The signed integer fast
  range is −536,870,912 through 536,870,911. Arithmetic that outgrows it promotes
  to floating point. There are no unbounded integers. For example `(+ 0.1 0.2)`
  differs from `0.3`. `%` keeps the dividend's sign. Zero divisors and non-finite
  results fail at runtime.
- Numeric equality compares value. `1` equals `1.0`. Boolean `true` differs
  from `1`. Keywords, symbols and strings have distinct kinds. Collections use
  recursive value equality within a kind. Map entry order is immaterial.
  A list differs from a vector. Functions compare by identity.
- `assoc` returns an updated collection. A map entry containing `nil` is present.
  Indexed access is zero-based. Missing keys and out-of-range indices yield the
  supplied fallback or `nil`. String indices count Unicode scalars. Use `utf8` to
  work with bytes. Slices are half-open, clamp a high bound to length and reject
  negative bounds. `map` and `filter` eagerly produce vectors.
- Plain JSON loses some language distinctions. Object keys decode to strings.
  Use `std/json` `parse` to distinguish malformed text from JSON null. Use a
  declared decoder at input boundaries.

## Records and failure

```eva
(record Request {:minutes Int :member Bool :note (Option String)})
(fn eligible [input]
  (let-ok [r (decode-record Request input)]
    (let [{:member is-member :minutes minutes} r]
      (if (< minutes 0) (Err :past)
        (Ok (>= minutes (if is-member 720 1440)))))))
(print (eligible {:minutes 719 :member true}))
```

A record has named fields in declaration order. The atomic type names are
`Int`, `Number`, `String`, `Bool`, `Keyword`, `Map`, `Vector`, `Nil` and `Any`.
`Int` requires an exact integer in the signed fast range. Types may refer
to records, a closed `Enum` of strings, `(Option T)` or `(Result T E)`.
Use `[parameter Type]` inside a parameter vector and `:returns Type` before a
function body to declare a contract. Dynamic programs can omit annotations.

Missing optional fields become `(None)`. Explicit null, absence of a required
field and an invalid value are distinct decoding failures. `(Some false)` is
present. `(Ok nil)` and `(Err nil)` are distinct. Match both constructors of a
known sum or cover the closed enum. A constructor pattern binds its payload in
one arm. `let-ok` unwraps successful bindings sequentially and returns the first
`Err` immediately. Its body must return a result. See the [record and wire
specification](records.md) for nested options, tags, validation and diagnostics.

## Entry points and host effects

The default entry runs the module as a console program. A UI entry returns an
[EvaUI application](evaui.md). Protected review and intent expressions are
specified in the [language tour](tour.md), [review contract](review.md) and
[protected acceptance guide](guard.md). A finite check only describes the cases
it exercised. `trace` and `explain` return the original value and bounded
observations. See [recording limits](debug.md#recording-contract-and-limits).

The [library contract](library.md) defines profile-specific effects.
`check` resolves and compiles without running the application. `run` builds a
temporary native application and passes its exit status back to the caller.
An ordinary deployed program needs its target operating system or WASM host.
It has no dependency on a language interpreter, a model service or the compiler.
