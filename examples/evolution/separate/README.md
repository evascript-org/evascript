# Distinguishing finite input histories

[search.eva](search.eva) enumerates nonempty input histories in increasing length, then lexicographic order. The EvaScript kernel owns the traversal, budget, stopping condition and witness. The host supplies the two implementations and the observation contract.

From the repository root, run the self-cleaning check with the compiler and an existing temporary parent directory.

```powershell
node examples/evolution/separate/check.cjs .\eva.exe $env:TEMP
```

The check uses only built-in Node modules. It compiles twice, compares the Wasm bytes and prints one JSON object with `ok: true` on success. To build just the module, choose an unused output path and run `eva build --kernel --wasm examples/evolution/separate/search.eva -o search.wasm`.

## Host contract

The only import is `host.probe(code, length) -> i32`. Decode exactly `length` base-`alphabet` digits, most significant first. Keep leading zeroes. With alphabet 1 every digit is zero. For **each** probe, restore both candidates from the same initial snapshot, replay the whole input independently and compare a fixed ordered list of observations. Return 0 for agreement, the first differing metric's positive one-based index, or a negative value if this comparison is invalid or unavailable. Isolate any external effects.

All arguments and results are signed i32. Validate host values before crossing the Wasm boundary. In JavaScript, convert exceptions, non-integers and out-of-range results to a negative sentinel inside the callback. Uncaught host exceptions escape Wasm. Use one active search per instance, without reentry or writes to kernel memory.

Call `search(alphabet, horizon, budget)` with an alphabet of 1–16 symbols, a maximum length of 1–16, and a budget of 0–1,000,000 probes.

| Result | Meaning |
| --- | --- |
| 1 | First difference. All shorter histories and earlier codes of this length agreed. |
| 0 | Every history through the horizon agreed, including the final probe. |
| -1 | The budget ran out with histories still unexamined. |
| -2 | Invalid arguments or a negative probe. Search stops immediately. |

`examined()` counts actual probes, including a failing or distinguishing probe. The zero-argument exports `witness-code`, `witness-length` and `witness-metric` return -1 unless the latest search found a difference. Each call to `search` resets all four results. Other kernel exports are implementation details.

The synthetic queue comparison first disagrees on `[0, 0, 1]` at probe 14 with alphabet 3. Its witness is code 1, length 3, metric 2. A budget of 13 gives unknown. Agreement within a bound says nothing about longer histories, unobserved behavior or other initial snapshots.
